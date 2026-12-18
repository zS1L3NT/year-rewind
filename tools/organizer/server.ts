// Local organizer UI for sorting src/<year>/media into src/<year>/frames.json.
// Usage: bun tools/organizer/server.ts [year] [--port 4180]
import { existsSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs"
import { extname, join, normalize, resolve } from "node:path"
import { parseArgs } from "node:util"
import { computeEditorFingerprint, formatExportFilename, formatLocalDateMeta, interpPreviewCacheRel, readLastExport } from "./export-state"
import {
	importSinglePhoto,
	readNearbyPhotos,
	readYearPhotos,
	removeLibraryItems,
	resolveFullPhotoImage,
	resolvePhotoImage,
	resolvePickerVideo,
	updateAlbumMembership
} from "./photos-library"
import {
	BURST_CLOSING_TARGET,
	BURST_MAIN_TARGET,
	burstCardAsFrame,
	normalizeBurst,
	resolveAllBurstPlacements
} from "./src/lib/burst"
import {
	DEFAULT_AVATAR_FOCUS,
	DEFAULT_AVATAR_ZOOM,
	formatObjectPosition,
	getAvatarConfig,
	getIntroCard,
	getIntroDefaults,
	HIGHLIGHT_GRID_INDICES,
	RECENT_DAY_GRID_INDICES,
	resolveIntroCardItem,
	resolveText,
	SECOND_ALBUM_GRID_INDEX
} from "./src/lib/intro"
import { layoutCapacity, resolveLayout } from "./src/lib/layouts"
import { analyzeFrameTiming, frameTimesIn, MAIN_BEATS } from "./src/lib/rewindTiming"
import type { BurstCard, Frame, IntroCardConfig, LibraryItem, Plan } from "./src/lib/types"

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: { port: { type: "string", default: "4180" } },
	allowPositionals: true
})
const year = positionals[0] ?? String(new Date().getFullYear())
const project = resolve(import.meta.dir, "../../src", year)
const outDir = resolve(import.meta.dir, "../../out", year)
const assetsDir = join(project, "assets")
const media = join(project, "media")
const planFile = join(project, "frames.json")
const dist = join(import.meta.dir, "dist")
const pub = existsSync(join(dist, "index.html")) ? dist : join(import.meta.dir, "public")

if (!existsSync(join(media, "library.json"))) {
	console.error(`No ${media}/library.json yet. Run: bun tools/organizer/import.ts ${year}`)
	process.exit(1)
}
if (!existsSync(planFile)) {
	const frames = Array.from({ length: MAIN_BEATS.length }, () => ({ title: "", notes: "", items: [] }))
	await Bun.write(planFile, JSON.stringify({ version: 1, target: MAIN_BEATS.length, frames, burst: { notes: "", items: [] }, excluded: [] }, null, "\t") + "\n")
}

// mtime acts as a version so the UI never overwrites edits an agent made to frames.json on disk.
const version = () => String(statSync(planFile).mtimeMs)

// Serves a file inside base, with Range support so videos can seek.
const serve = (base: string, rel: string, req: Request) => {
	const path = normalize(join(base, decodeURIComponent(rel)))
	if (!path.startsWith(base) || !existsSync(path) || statSync(path).isDirectory()) return new Response("Not found", { status: 404 })
	const file = Bun.file(path)
	const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/)
	if (!range) return new Response(file, { headers: { "accept-ranges": "bytes", "cache-control": "no-cache" } })
	const start = range[1] ? Number(range[1]) : file.size - Number(range[2])
	const end = range[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1
	return new Response(file.slice(start, end + 1), {
		status: 206,
		headers: {
			"content-type": file.type,
			"content-range": `bytes ${start}-${end}/${file.size}`,
			"accept-ranges": "bytes"
		}
	})
}

// Runs import.ts against the album and streams its log, so the page can show progress.
let syncing = false
const sync = async () => {
	const { album } = await Bun.file(join(media, "library.json")).json()
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "import.ts"), year, "--album", album], { stdout: "pipe", stderr: "pipe" })
	syncing = true
	return new ReadableStream({
		async start(controller) {
			for await (const chunk of proc.stdout) controller.enqueue(chunk)
			if (await proc.exited) {
				const error = (await new Response(proc.stderr).text()).match(/^error: .*$/m)?.[0] ?? "import.ts failed"
				controller.enqueue(new TextEncoder().encode(`Sync failed: ${error}\n`))
			}
			syncing = false
			controller.close()
		}
	})
}

// Background export job state so long ffmpeg / HyperFrames renders never hit HTTP idle timeouts.
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
const exportJob: {
	running: boolean
	quality: "preview" | "full"
	filename: string | null
	logs: string[]
	error: string | null
	proc: ReturnType<typeof Bun.spawn> | null
} = {
	running: false,
	quality: "preview",
	filename: null,
	logs: [],
	error: null,
	proc: null
}

const appendExportLogs = (text: string) => {
	const lines = stripAnsi(text)
		.replace(/\r/g, "\n")
		.split("\n")
		.map(l => l.trim())
		.filter(Boolean)
	if (!lines.length) return
	exportJob.logs.push(...lines)
	if (exportJob.logs.length > 120) exportJob.logs = exportJob.logs.slice(-120)
	const errLine = lines.find(l => l.startsWith("EXPORT_ERROR:"))
	if (errLine) exportJob.error = errLine.replace("EXPORT_ERROR:", "").trim()
}

const startExportJob = (quality: "preview" | "full") => {
	const filename = formatExportFilename(year)
	const outPath = join(outDir, filename)
	const args = [process.execPath, join(import.meta.dir, "export-video.ts"), year, "--quality", quality, "--output", outPath]
	const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" })
	exportJob.running = true
	exportJob.quality = quality
	exportJob.filename = filename
	exportJob.logs = []
	exportJob.error = null
	exportJob.proc = proc

	const pump = async (stream: ReadableStream<Uint8Array>) => {
		const dec = new TextDecoder()
		for await (const chunk of stream) appendExportLogs(dec.decode(chunk, { stream: true }))
	}
	void (async () => {
		await Promise.all([pump(proc.stdout), pump(proc.stderr)])
		const code = await proc.exited
		if (code !== 0 && !exportJob.error) {
			exportJob.error = `Export exited with code ${code}`
			appendExportLogs(`EXPORT_ERROR: ${exportJob.error}`)
		}
		exportJob.running = false
		exportJob.proc = null
	})()
}

// On-demand still-frame extraction from video/Live Photo proxies, cached in previews/<id>/stills/ (gitignored).
let libraryCache: { mtime: number; byId: Map<string, LibraryItem> } | null = null
const getLibraryById = async () => {
	const libPath = join(media, "library.json")
	const mtime = statSync(libPath).mtimeMs
	if (libraryCache && libraryCache.mtime === mtime) return libraryCache.byId
	const data = (await Bun.file(libPath).json()) as { items: LibraryItem[] }
	const byId = new Map(data.items.map(i => [i.id, i]))
	libraryCache = { mtime, byId }
	return byId
}

const inflightStills = new Map<string, Promise<string | null>>()

const extractStillFrame = async (id: string, rawTime: number): Promise<string | null> => {
	const byId = await getLibraryById()
	const item = byId.get(id)
	if (!item) return null
	const videoRel = item.proxy ?? item.motion
	if (!videoRel) return join(media, item.view)

	const maxT = item.duration ? Math.max(0, item.duration - 0.04) : Math.max(0, rawTime)
	const t = Math.max(0, Math.min(rawTime, maxT))
	const ms = Math.round(t * 1000)
	const stillsDir = join(media, "previews", id, "stills")
	const outPath = join(stillsDir, `t_${ms}.jpg`)
	if (existsSync(outPath)) return outPath

	const key = `${id}:${ms}`
	let job = inflightStills.get(key)
	if (!job) {
		job = (async () => {
			mkdirSync(stillsDir, { recursive: true })
			const inPath = join(media, videoRel)
			const tryExtract = async (seekSec: number) => {
				const proc = Bun.spawn(
					[
						"ffmpeg", "-y", "-v", "error",
						"-ss", seekSec.toFixed(3),
						"-i", inPath,
						"-frames:v", "1",
						"-vf", "scale='min(1600,iw)':-2",
						"-q:v", "2",
						outPath
					],
					{ stdout: "ignore", stderr: "ignore" }
				)
				await proc.exited
				return existsSync(outPath) && statSync(outPath).size > 0
			}
			if (await tryExtract(t)) return outPath
			if (t > 0.15 && (await tryExtract(Math.max(0, t - 0.15)))) return outPath
			return join(media, item.view)
		})().finally(() => inflightStills.delete(key))
		inflightStills.set(key, job)
	}
	return job
}

const serveStill = async (idRaw: string, req: Request) => {
	const id = decodeURIComponent(idRaw)
	if (!id || id.includes("/") || id.includes("..")) return new Response("Bad id", { status: 400 })
	const t = Number(new URL(req.url).searchParams.get("t")) || 0
	const outPath = await extractStillFrame(id, t)
	if (!outPath || !existsSync(outPath)) return new Response("Not found", { status: 404 })
	return new Response(Bun.file(outPath), {
		headers: {
			"content-type": "image/jpeg",
			"cache-control": "public, max-age=31536000, immutable"
		}
	})
}

// Interpolated previews are rendered from the proxy once per trim and beat, then served from previews/<id>/.
const interpolating = new Map<string, Promise<string>>()
const interpolatePreview = (item: LibraryItem, start: number, end: number, frames: number) => {
	const rel = interpPreviewCacheRel(item, media, start, end, frames)
	const out = join(media, rel)
	if (existsSync(out)) return Promise.resolve(rel)
	if (!interpolating.has(rel)) {
		const run = (async () => {
			const tmp = `${out}.${process.pid}.part.mp4`
			const times = JSON.stringify(frameTimesIn(item, start, end))
			const proc = Bun.spawn(["uv", "run", "-q", "--script", join(import.meta.dir, "interpolate.py"), join(media, item.proxy!), String(start), String(end), String(frames), times, tmp, "--max-width", "1280"], { stdout: "pipe", stderr: "pipe" })
			const [code, , stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
			if (code !== 0) throw new Error(stderr.trim().split("\n").pop() || "interpolation failed")
			renameSync(tmp, out)
			return rel
		})().finally(() => interpolating.delete(rel))
		interpolating.set(rel, run)
	}
	return interpolating.get(rel)!
}

// Generates live window.REWIND_DATA in-memory from current frames.json + library.json
// so /rewind-preview/ renders the EXACT src/<year>/index.html with your real edited frames.
const buildLiveManifestJs = async () => {
	const library = (await Bun.file(join(media, "library.json")).json()) as { items: LibraryItem[] }
	const plan = (await Bun.file(planFile).json()) as Plan
	const byId = new Map(library.items.map(i => [i.id, i]))
	const targetCount = plan.target ?? MAIN_BEATS.length
	const activeFrames = plan.frames.slice(0, targetCount)

	const formatDate = (iso?: string) => formatLocalDateMeta(iso, year)

	const mainFrames = await Promise.all(
		activeFrames.map(async (f: Frame, frameIdx: number) => {
			const { kind, bubbles } = resolveLayout(f, byId)
			const shown = f.items.filter(x => byId.has(x.id)).slice(0, layoutCapacity(kind))
			const timing = analyzeFrameTiming(f, byId, frameIdx)
			const firstLib = shown[0] ? byId.get(shown[0].id) : undefined
			const { date, capturedAt } = formatDate(f.date ?? firstLib?.date)

			const items = await Promise.all(
				shown.map(async (x, slotIdx) => {
					const m = byId.get(x.id)!
					const useVideo = Boolean(m.proxy && !x.still)
					const fx = Math.round((x.focus?.x ?? 0.5) * 100)
					const fy = Math.round((x.focus?.y ?? 0.5) * 100)
					const clipTiming = timing.clips.find(c => c.slotIdx === slotIdx)
					const effectiveSpeed = clipTiming ? Math.round(clipTiming.finalBeatSpeed * 100) / 100 : undefined
					let interpRel: string | undefined
					if (useVideo && clipTiming?.cadence?.interpolated) {
						try {
							interpRel = await interpolatePreview(m, x.trim?.start ?? 0, x.trim?.end ?? m.duration ?? 0, clipTiming.cadence.beatFrames)
						} catch {}
					}
					return {
						src: `media/${interpRel ?? (useVideo ? m.proxy : m.view)}`,
						poster: useVideo ? `media/${m.view}` : undefined,
						thumb: `media/${m.thumb}`,
						kind: useVideo ? "video" : "photo",
						position: `${fx}% ${fy}%`,
						zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined,
						exposure: x.exposure && Math.abs(x.exposure) > 0.005 ? x.exposure : undefined,
						speed: !interpRel && useVideo && effectiveSpeed && effectiveSpeed !== 1 ? effectiveSpeed : undefined,
						trimStart: !interpRel && useVideo ? (x.trim?.start ?? 0) : 0
					}
				})
			)

			return {
				type: kind,
				bubbles: bubbles.length ? bubbles : undefined,
				items: items.length ? items : [{ src: "assets/placeholders/p02.jpg", kind: "photo" }],
				loc: f.title?.trim() || "Singapore",
				date,
				capturedAt,
				thumb: firstLib ? `media/${firstLib.thumb}` : undefined
			}
		})
	)

	const burst = normalizeBurst(plan.burst)
	const mapStillCard = (card: BurstCard | undefined, fallbackSrc: string) => {
		if (!card || !card.items.length) {
			return { type: "full", bubbles: undefined, items: [{ src: fallbackSrc }] }
		}
		const asFrame = burstCardAsFrame(card)
		const { kind, bubbles } = resolveLayout(asFrame, byId)
		const shown = card.items.filter(x => byId.has(x.id)).slice(0, layoutCapacity(kind))
		const mapped = shown.map(x => {
			const m = byId.get(x.id)!
			const fx = Math.round((x.focus?.x ?? 0.5) * 100)
			const fy = Math.round((x.focus?.y ?? 0.5) * 100)
			const src =
				x.stillTime !== undefined && (m.proxy || m.motion)
					? `still/${encodeURIComponent(m.id)}?t=${x.stillTime.toFixed(3)}`
					: `media/${m.view}`
			return {
				src,
				position: `${fx}% ${fy}%`,
				zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined,
				exposure: x.exposure && Math.abs(x.exposure) > 0.005 ? x.exposure : undefined
			}
		})
		return {
			type: kind,
			bubbles: bubbles.length ? bubbles : undefined,
			items: mapped.length ? mapped : [{ src: fallbackSrc }]
		}
	}

	const validBurstCards = burst.frames.filter(c => c.items.some(x => byId.has(x.id)))
	const resolvedPlacements = resolveAllBurstPlacements({ ...burst, frames: validBurstCards })
	const burstFrames = Array.from({ length: BURST_MAIN_TARGET }, (_, i) => {
		const card = validBurstCards.length ? validBurstCards[Math.min(i, validBurstCards.length - 1)] : undefined
		const fallbackLib = library.items[i % Math.max(1, library.items.length)]
		const fallbackSrc = fallbackLib ? `media/${fallbackLib.view}` : "assets/placeholders/p02.jpg"
		return {
			...mapStillCard(card, fallbackSrc),
			placement: resolvedPlacements[i]
		}
	})

	const validClosingCards = burst.closing.filter(c => c.items.some(x => byId.has(x.id)))
	const closingFrames = Array.from({ length: BURST_CLOSING_TARGET }, (_, i) => {
		const card = validClosingCards.length
			? validClosingCards[i % validClosingCards.length]
			: validBurstCards.length
				? validBurstCards[(validBurstCards.length - BURST_CLOSING_TARGET + i + validBurstCards.length) % validBurstCards.length]
				: undefined
		const fallbackLib = library.items[i % Math.max(1, library.items.length)]
		const fallbackSrc = fallbackLib ? `media/${fallbackLib.view}` : "assets/placeholders/p15.jpg"
		return mapStillCard(card, fallbackSrc)
	})

	const gridItems = library.items.slice(0, 90)
	const libraryGrid = Array.from({ length: 90 }, (_, i) => {
		const m = gridItems[i % Math.max(1, gridItems.length)]
		return m ? `media/${m.thumb}` : "assets/placeholders/p02.jpg"
	})

	const firstFrameItem = mainFrames[0]?.items[0]
	const heroThumb = firstFrameItem?.poster ?? (firstFrameItem?.kind === "photo" ? firstFrameItem.src : mainFrames[0]?.thumb) ?? "assets/placeholders/p01.jpg"
	const heroVideo = firstFrameItem?.kind === "video" ? firstFrameItem.src : ""
	const defaults = getIntroDefaults(year, library.items.length)
	const introCfg = plan.intro
	const avatarCfg = getAvatarConfig(introCfg)
	const avatarFile = join(assetsDir, "avatar.jpg")
	const avatarLibItem = avatarCfg.itemId ? byId.get(avatarCfg.itemId) : undefined
	const avatarSrc = avatarLibItem
		? `media/${avatarLibItem.view}`
		: existsSync(avatarFile)
			? `assets/avatar.jpg?v=${Math.round(statSync(avatarFile).mtimeMs)}`
			: heroThumb
	const handle = resolveText(introCfg?.handle, defaults.handle)

	const mapIntroCard = (card: IntroCardConfig | undefined, fallbackTitle: string, fallbackGridIdx: number) => {
		const libItem = resolveIntroCardItem(card, byId, library.items, fallbackGridIdx)
		const src = libItem ? `media/${libItem.view}` : heroThumb
		return {
			title: resolveText(card?.title, fallbackTitle),
			src,
			position: card?.focus ? formatObjectPosition(card.focus) : undefined,
			zoom: card?.zoom && card.zoom > 1 ? card.zoom : undefined
		}
	}

	const data = {
		year,
		yearShort: `'${year.slice(-2)}`,
		handle,
		handleUpper: handle.toUpperCase(),
		audioSrc: "assets/audio.mp3",
		intro: {
			coverTitle: resolveText(introCfg?.coverTitle, defaults.coverTitle),
			coverSubtitle: resolveText(introCfg?.coverSubtitle, defaults.coverSubtitle),
			libraryTitle: resolveText(introCfg?.libraryTitle, defaults.libraryTitle),
			librarySubtitle: resolveText(introCfg?.librarySubtitle, defaults.librarySubtitle),
			collectionsTitle: resolveText(introCfg?.collectionsTitle, defaults.collectionsTitle),
			albumsHeading: resolveText(introCfg?.albumsHeading, defaults.albumsHeading),
			highlightsHeading: resolveText(introCfg?.highlightsHeading, defaults.highlightsHeading),
			recentDaysHeading: resolveText(introCfg?.recentDaysHeading, defaults.recentDaysHeading),
			avatarSrc,
			avatarPosition: formatObjectPosition(avatarCfg.focus, DEFAULT_AVATAR_FOCUS),
			avatarZoom: avatarCfg.zoom ?? DEFAULT_AVATAR_ZOOM,
			heroAlbumTitle: resolveText(introCfg?.heroAlbumTitle, defaults.heroAlbumTitle),
			heroVideoSrc: heroVideo,
			introThumbSrc: heroThumb,
			secondAlbum: mapIntroCard(getIntroCard(introCfg, "secondAlbum"), defaults.secondAlbumTitle, SECOND_ALBUM_GRID_INDEX),
			highlights: defaults.highlightTitles.map((t, i) =>
				mapIntroCard(getIntroCard(introCfg, "highlights", i), t, HIGHLIGHT_GRID_INDICES[i])
			),
			recentDays: defaults.recentDayTitles.map((t, i) =>
				mapIntroCard(getIntroCard(introCfg, "recentDays", i), t, RECENT_DAY_GRID_INDICES[i])
			),
			libraryGrid
		},
		mainFrames,
		burstFrames,
		closingFrames
	}
	return `(() => { window.REWIND_DATA = ${JSON.stringify(data)}; })();\n`
}

const server = Bun.serve({
	port: Number(values.port),
	idleTimeout: 255,
	async fetch(req) {
		const { pathname } = new URL(req.url)

		if (pathname === "/api/state") {
			const avatarPath = join(assetsDir, "avatar.jpg")
			const hasCustomAvatar = existsSync(avatarPath)
			return Response.json({
				year,
				library: await Bun.file(join(media, "library.json")).json(),
				plan: await Bun.file(planFile).json(),
				version: version(),
				hasCustomAvatar,
				avatarVersion: hasCustomAvatar ? String(Math.round(statSync(avatarPath).mtimeMs)) : null
			})
		}
		if (pathname === "/api/avatar" && req.method === "POST") {
			const form = await req.formData()
			const file = form.get("file")
			if (!(file instanceof File) || file.size === 0) {
				return Response.json({ error: "Missing image file" }, { status: 400 })
			}
			mkdirSync(assetsDir, { recursive: true })
			const ext = extname(file.name).toLowerCase() || ".img"
			const tmpIn = join(assetsDir, `avatar-upload-${Date.now()}${ext}`)
			const tmpOut = join(assetsDir, `avatar-out-${Date.now()}.jpg`)
			const avatarPath = join(assetsDir, "avatar.jpg")
			try {
				await Bun.write(tmpIn, await file.arrayBuffer())
				const proc = Bun.spawn(["sips", "-Z", "1024", "-s", "format", "jpeg", "-s", "formatOptions", "92", tmpIn, "--out", tmpOut], {
					stdout: "ignore",
					stderr: "pipe"
				})
				const code = await proc.exited
				if (code === 0 && existsSync(tmpOut)) {
					renameSync(tmpOut, avatarPath)
				} else if (ext === ".jpg" || ext === ".jpeg") {
					renameSync(tmpIn, avatarPath)
				} else {
					const err = await new Response(proc.stderr).text()
					return Response.json({ error: err.trim() || "Unsupported image format" }, { status: 400 })
				}
			} finally {
				if (existsSync(tmpIn)) unlinkSync(tmpIn)
				if (existsSync(tmpOut)) unlinkSync(tmpOut)
			}
			return Response.json({
				hasCustomAvatar: true,
				avatarVersion: String(Math.round(statSync(avatarPath).mtimeMs))
			})
		}
		if (pathname === "/api/plan" && req.method === "PUT") {
			const { plan, version: base } = await req.json()
			if (base !== version()) return Response.json({ error: "frames.json changed on disk" }, { status: 409 })
			const tmp = `${planFile}.tmp`
			await Bun.write(tmp, JSON.stringify(plan, null, "\t") + "\n")
			renameSync(tmp, planFile)
			return Response.json({ version: version() })
		}
		if (pathname === "/api/sync" && req.method === "POST") {
			if (syncing) return new Response("Sync failed: a sync is already running\n", { status: 409 })
			return new Response(await sync(), { headers: { "content-type": "text/plain; charset=utf-8" } })
		}
		if (pathname === "/api/photos-picker" && req.method === "GET") {
			try {
				const lib = (await Bun.file(join(media, "library.json")).json()) as { album?: string }
				const albumName = lib.album || `${year} Rewind`
				return Response.json(readYearPhotos(year, albumName))
			} catch (err) {
				const message = err instanceof Error ? err.message : "Failed to read Apple Photos library"
				return Response.json({ error: message }, { status: 500 })
			}
		}
		if (pathname === "/api/photos-picker/nearby" && req.method === "GET") {
			try {
				const url = new URL(req.url)
				const date = url.searchParams.get("date") ?? ""
				const days = Number(url.searchParams.get("days") ?? "1")
				const lib = (await Bun.file(join(media, "library.json")).json()) as { album?: string }
				const albumName = lib.album || `${year} Rewind`
				return Response.json(readNearbyPhotos(date, days, albumName))
			} catch (err) {
				const message = err instanceof Error ? err.message : "Failed to read nearby photos"
				return Response.json({ error: message }, { status: 400 })
			}
		}
		if (pathname === "/api/photos-picker/import-item" && req.method === "POST") {
			try {
				const body = (await req.json()) as { id?: string }
				if (!body.id) return Response.json({ error: "Missing photo id" }, { status: 400 })
				const lib = (await Bun.file(join(media, "library.json")).json()) as { album?: string }
				const albumName = lib.album || `${year} Rewind`
				const item = await importSinglePhoto(body.id, media, albumName)
				libraryCache = null
				return Response.json({ item })
			} catch (err) {
				const message = err instanceof Error ? err.message : "Failed to import photo"
				return Response.json({ error: message }, { status: 500 })
			}
		}
		if (pathname === "/api/library/remove" && req.method === "POST") {
			try {
				const body = (await req.json()) as { ids?: string[] }
				const ids = Array.isArray(body.ids) ? body.ids : []
				if (!ids.length) return Response.json({ error: "Missing photo ids" }, { status: 400 })
				const lib = (await Bun.file(join(media, "library.json")).json()) as { album?: string }
				const albumName = lib.album || `${year} Rewind`
				const result = await removeLibraryItems(ids, media, albumName)
				libraryCache = null
				return Response.json(result)
			} catch (err) {
				const message = err instanceof Error ? err.message : "Failed to remove from library"
				return Response.json({ error: message }, { status: 500 })
			}
		}
		if (pathname === "/api/photos-picker/album" && req.method === "POST") {
			try {
				const lib = (await Bun.file(join(media, "library.json")).json()) as { album?: string }
				const albumName = lib.album || `${year} Rewind`
				const body = (await req.json()) as { add?: string[]; remove?: string[] }
				const result = await updateAlbumMembership(
					albumName,
					Array.isArray(body.add) ? body.add : [],
					Array.isArray(body.remove) ? body.remove : []
				)
				return Response.json(result, { status: result.ok ? 200 : 500 })
			} catch (err) {
				const message = err instanceof Error ? err.message : "Failed to update album"
				return Response.json({ ok: false, error: message }, { status: 500 })
			}
		}
		if (pathname.startsWith("/api/photos-picker/thumb/")) {
			const id = decodeURIComponent(pathname.slice(25))
			const imgPath = resolvePhotoImage(id, "thumb", media)
			if (!imgPath) return new Response("Not found", { status: 404 })
			return new Response(Bun.file(imgPath), {
				headers: {
					"content-type": "image/jpeg",
					"cache-control": "no-cache"
				}
			})
		}
		if (pathname.startsWith("/api/photos-picker/view/")) {
			const id = decodeURIComponent(pathname.slice(24))
			const imgPath = await resolveFullPhotoImage(id, media)
			if (!imgPath) return new Response("Not found", { status: 404 })
			const file = Bun.file(imgPath)
			return new Response(file, {
				headers: {
					"content-type": file.type || "image/jpeg",
					"cache-control": "no-cache"
				}
			})
		}
		if (pathname.startsWith("/api/photos-picker/video/")) {
			const id = decodeURIComponent(pathname.slice(25))
			const videoPath = await resolvePickerVideo(id, media)
			if (!videoPath || !existsSync(videoPath)) return new Response("Not found", { status: 404 })
			const file = Bun.file(videoPath)
			const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/)
			if (!range) {
				return new Response(file, {
					headers: {
						"content-type": "video/mp4",
						"accept-ranges": "bytes",
						"cache-control": "no-cache"
					}
				})
			}
			const start = range[1] ? Number(range[1]) : file.size - Number(range[2])
			const end = range[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1
			return new Response(file.slice(start, end + 1), {
				status: 206,
				headers: {
					"content-type": "video/mp4",
					"content-range": `bytes ${start}-${end}/${file.size}`,
					"accept-ranges": "bytes",
					"cache-control": "no-cache"
				}
			})
		}
		if (pathname === "/api/export" && req.method === "POST") {
			if (exportJob.running) return Response.json({ error: "An export is already running" }, { status: 409 })
			let quality: "preview" | "full" = "preview"
			try {
				const body = (await req.json()) as { quality?: string }
				if (body.quality === "full") quality = "full"
			} catch {}
			startExportJob(quality)
			return Response.json({ started: true, quality }, { status: 202 })
		}
		if (pathname === "/api/export-cancel" && req.method === "POST") {
			if (exportJob.proc) {
				exportJob.error = "Export cancelled"
				exportJob.proc.kill()
			}
			return Response.json({ cancelled: true })
		}
		if (pathname === "/api/export-status") {
			const last = readLastExport(outDir)
			const lastFile = last ? join(outDir, last.filename) : null
			const upToDate = Boolean(last && lastFile && existsSync(lastFile) && last.fingerprint === computeEditorFingerprint(project))
			return Response.json({
				exporting: exportJob.running,
				quality: exportJob.quality,
				logs: exportJob.logs,
				error: exportJob.error,
				hasAudio: existsSync(join(assetsDir, "audio.mp3")),
				exists: upToDate,
				upToDate,
				filename: exportJob.running ? exportJob.filename : upToDate && last ? last.filename : null,
				exportedQuality: upToDate && last ? last.quality : null,
				url: upToDate && last ? `/out/${encodeURIComponent(last.filename)}` : null,
				mtimeMs: upToDate && lastFile ? statSync(lastFile).mtimeMs : null
			})
		}
		if (pathname === "/api/interpolate-preview" && req.method === "POST") {
			const { id, start, end, frames } = (await req.json()) as { id: string; start: number; end: number; frames: number }
			const library = (await Bun.file(join(media, "library.json")).json()) as { items: LibraryItem[] }
			const item = library.items.find(x => x.id === id)
			if (!item?.proxy) return Response.json({ error: "No motion to interpolate" }, { status: 404 })
			try {
				return Response.json({ src: await interpolatePreview(item, start, end, frames) })
			} catch (e) {
				return Response.json({ error: (e as Error).message }, { status: 500 })
			}
		}
		if (pathname.startsWith("/api/still/")) {
			return serveStill(pathname.slice(11), req)
		}
		if (pathname === "/rewind-preview" || pathname === "/rewind-preview/") {
			const htmlPath = join(project, "index.html")
			if (!existsSync(htmlPath)) return new Response("No index.html found for this year", { status: 404 })
			const raw = await Bun.file(htmlPath).text()
			const patched = raw.replace("<head>", "<head>\n    <script>window.__timelines = window.__timelines || {};</script>")
			return new Response(patched, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
		}
		if (pathname === "/rewind-preview/manifest.js") {
			return new Response(await buildLiveManifestJs(), {
				headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" }
			})
		}
		if (pathname.startsWith("/rewind-preview/still/")) {
			return serveStill(pathname.slice(22), req)
		}
		if (pathname.startsWith("/rewind-preview/")) {
			return serve(project, pathname.slice(16), req)
		}
		if (pathname.startsWith("/rewind-assets/")) return serve(assetsDir, pathname.slice(15), req)
		if (pathname.startsWith("/out/")) return serve(outDir, pathname.slice(5), req)
		if (pathname.startsWith("/media/")) return serve(media, pathname.slice(7), req)
		return serve(pub, pathname === "/" ? "index.html" : pathname.slice(1), req)
	}
})

console.log(`Organizer for ${year}: http://localhost:${server.port}`)
