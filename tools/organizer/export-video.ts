// Generates src/<year>/manifest.js from frames.json + library.json and renders out/<year>/<year>_rewind_yyyymmdd_hhmmss.mp4 via HyperFrames.
// Usage: bun tools/organizer/export-video.ts [year] [--quality preview|full] [--output path/to/out.mp4]
import { existsSync, mkdirSync, renameSync } from "node:fs"
import { availableParallelism, totalmem } from "node:os"
import { basename, extname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { computeEditorFingerprint, formatExportFilename, writeLastExport } from "./export-state"
import { ffmpegTransformFilter, sipsTransformArgs } from "./orientation"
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
import type { BurstCard, Frame, FrameItem, IntroCardConfig, LibraryItem, Plan } from "./src/lib/types"

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: {
		quality: { type: "string", default: "preview" },
		output: { type: "string" }
	},
	allowPositionals: true
})

const year = positionals[0] ?? String(new Date().getFullYear())
const quality = values.quality === "full" ? "full" : "preview"
const root = resolve(import.meta.dir, "../..")
const project = join(root, "src", year)
const mediaDir = join(project, "media")
const outDir = join(root, "out", year)
const outMp4 = values.output ? resolve(values.output) : join(outDir, formatExportFilename(year))
const outName = basename(outMp4)

const cpuCount = Math.max(1, availableParallelism())
// Each Chrome worker uses ~512-768 MB on heavy video compositions; use all CPU cores unless RAM requires capping.
const ramWorkerCap = Math.max(1, Math.floor((totalmem() * 0.75) / (768 * 1024 * 1024)))
const renderWorkers = Math.max(1, Math.min(cpuCount, ramWorkerCap))
const gpuConcurrency = Math.max(2, Math.min(cpuCount, 4))

mkdirSync(outDir, { recursive: true })

console.log(`Preparing ${year} Rewind export (${quality} quality, ${cpuCount} CPU threads, ${renderWorkers} render workers, GPU encode)…`)

// Snapshot editor fingerprint before reading so any edits made mid-render invalidate the finished export.
const editorFingerprint = computeEditorFingerprint(project)

const library = (await Bun.file(join(mediaDir, "library.json")).json()) as { items: LibraryItem[] }
const plan = (await Bun.file(join(project, "frames.json")).json()) as Plan
const byId = new Map(library.items.map(i => [i.id, i]))

const targetCount = plan.target ?? MAIN_BEATS.length
const activeFrames = plan.frames.slice(0, targetCount)

const formatDate = (iso?: string) => {
	if (!iso) return { date: year, capturedAt: `${year}-06-15` }
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return { date: year, capturedAt: `${year}-06-15` }
	return {
		date: d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
		capturedAt: d.toISOString().slice(0, 10)
	}
}

const createLimiter = (max: number) => {
	let active = 0
	const queue: (() => void)[] = []
	return async <T>(fn: () => Promise<T>): Promise<T> => {
		if (active >= max) await new Promise<void>(r => queue.push(r))
		active++
		try {
			return await fn()
		} finally {
			active--
			queue.shift()?.()
		}
	}
}

const cpuLimit = createLimiter(cpuCount)
const gpuLimit = createLimiter(gpuConcurrency)
const activeProcs = new Set<ReturnType<typeof Bun.spawn>>()

const killChildren = () => {
	for (const proc of activeProcs) {
		try {
			proc.kill()
		} catch {}
	}
}
process.on("SIGTERM", () => {
	killChildren()
	process.exit(143)
})
process.on("SIGINT", () => {
	killChildren()
	process.exit(130)
})

const runCmd = async (cmd: string[], limiter = cpuLimit) =>
	limiter(async () => {
		const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" })
		activeProcs.add(proc)
		try {
			const code = await proc.exited
			if (code !== 0) {
				const err = await new Response(proc.stderr).text()
				throw new Error(`${cmd[0]} failed (${code}): ${err.slice(0, 240)}`)
			}
		} finally {
			activeProcs.delete(proc)
		}
	})

// Convert/cut from originals/motion into src/<year>/assets/frames/<NN>/ when quality === "full"
const resolveExportSrc = async (
	item: LibraryItem,
	entry: { still?: boolean; trim?: { start: number; end: number } },
	/** Seconds each of the trim's images stays on screen, to spread them evenly over the beat */
	spread: number | undefined,
	/** Video frames in the beat, when the clip's in-betweens are synthesized to fill every one of them */
	interpolateFrames: number | undefined,
	frameIdx: number,
	slotIdx: number
): Promise<{ src: string; kind: "photo" | "video"; preBaked?: boolean }> => {
	const useVideo = Boolean(item.proxy && !entry.still)
	if (quality === "preview") {
		if (useVideo && interpolateFrames) {
			const start = entry.trim?.start ?? 0
			const end = entry.trim?.end ?? item.duration ?? 0
			const rel = `previews/${item.id}/interp-${start}-${end}-${interpolateFrames}.mp4`
			const outPath = join(mediaDir, rel)
			if (!existsSync(outPath)) {
				const tmp = `${outPath}.part.mp4`
				const times = JSON.stringify(frameTimesIn(item, start, end))
				await runCmd(
					["uv", "run", "-q", "--script", join(import.meta.dir, "interpolate.py"), join(mediaDir, item.proxy!), String(start), String(end), String(interpolateFrames), times, tmp, "--max-width", "1280"],
					gpuLimit
				)
				renameSync(tmp, outPath)
			}
			return { src: `media/${rel}`, kind: "video", preBaked: true }
		}
		return {
			src: `media/${useVideo ? item.proxy : item.view}`,
			kind: useVideo ? "video" : "photo"
		}
	}

	const frameDir = join(project, "assets", "frames", String(frameIdx + 1).padStart(2, "0"))
	mkdirSync(frameDir, { recursive: true })

	if (useVideo && item.motion) {
		const inPath = join(mediaDir, item.motion)
		const outName = `s${slotIdx + 1}.mp4`
		const outPath = join(frameDir, outName)
		// Cut by timestamp (frames in [start, end), as the organizer counts them), give every image the same screen time,
		// and convert with the fps filter: `-r 60` re-decides repeats from each frame's original duration, so it holds
		// some images longer than others.
		const start = entry.trim?.start ?? 0
		const end = entry.trim?.end ?? item.duration ?? 0
		const orient = ffmpegTransformFilter(item.transform)
		if (interpolateFrames) {
			const times = JSON.stringify(frameTimesIn(item, start, end))
			const interpCmd = [
				"uv", "run", "-q", "--script", join(import.meta.dir, "interpolate.py"),
				inPath, String(start), String(end), String(interpolateFrames), times, outPath
			]
			if (orient) interpCmd.push("--vf", orient)
			await runCmd(interpCmd, gpuLimit)
			return { src: `assets/frames/${String(frameIdx + 1).padStart(2, "0")}/${outName}`, kind: "video" }
		}
		const retime = spread ? `setpts=N*${spread}/TB` : "setpts=PTS-STARTPTS"
		const vf = [`trim=end=${end}`, orient, "scale='min(1920,iw)':-2", retime, "fps=60"].filter(Boolean).join(",")
		await runCmd([
			"ffmpeg",
			"-y",
			"-v",
			"error",
			"-hwaccel",
			"auto",
			"-copyts",
			"-ss",
			String(start),
			"-i",
			inPath,
			"-vf",
			vf,
			"-c:v",
			"libx264",
			"-preset",
			"fast",
			"-crf",
			"18",
			"-pix_fmt",
			"yuv420p",
			"-an",
			outPath
		])
		return { src: `assets/frames/${String(frameIdx + 1).padStart(2, "0")}/${outName}`, kind: "video" }
	}

	const inPath = join(mediaDir, item.original)
	const outName = `s${slotIdx + 1}.jpg`
	const outPath = join(frameDir, outName)
	const ext = extname(inPath).toLowerCase()
	if (!item.transform && (ext === ".jpg" || ext === ".jpeg")) {
		await Bun.write(outPath, Bun.file(inPath))
	} else {
		await runCmd(["sips", "-Z", "2160", "-s", "format", "jpeg", "-s", "formatOptions", "92", ...sipsTransformArgs(item.transform), inPath, "--out", outPath])
	}
	return { src: `assets/frames/${String(frameIdx + 1).padStart(2, "0")}/${outName}`, kind: "photo" }
}

const mainFrames = new Array<{
	type: string
	bubbles: ReturnType<typeof resolveLayout>["bubbles"] | undefined
	items: {
		src: string
		poster?: string
		thumb?: string
		kind: "photo" | "video"
		position?: string
		zoom?: number
		speed?: number
		trimStart?: number
	}[]
	loc: string
	date: string
	capturedAt: string
	thumb?: string
}>(activeFrames.length)

let completedFrames = 0
const buildFrame = async (i: number) => {
	const f: Frame = activeFrames[i]
	const { kind, bubbles } = resolveLayout(f, byId)
	const shown = f.items.filter(x => byId.has(x.id)).slice(0, layoutCapacity(kind))
	const timing = analyzeFrameTiming(f, byId, i)
	const firstLib = shown[0] ? byId.get(shown[0].id) : undefined
	const { date, capturedAt } = formatDate(firstLib?.date)

	const mappedItems = await Promise.all(
		shown.map(async (x, s) => {
			const m = byId.get(x.id)!
			const clipTiming = timing.clips.find(c => c.slotIdx === s)
			const finalSpeed = clipTiming ? Math.round(clipTiming.finalBeatSpeed * 100) / 100 : 1
			const spread = clipTiming?.cadence ? timing.beat.duration / clipTiming.cadence.images : undefined
			const resolved = await resolveExportSrc(m, x, spread, clipTiming?.cadence?.interpolated ? clipTiming.cadence.beatFrames : undefined, i, s)
			const fx = Math.round((x.focus?.x ?? 0.5) * 100)
			const fy = Math.round((x.focus?.y ?? 0.5) * 100)
			return {
				src: resolved.src,
				poster: resolved.kind === "video" ? `media/${m.view}` : undefined,
				thumb: `media/${m.thumb}`,
				kind: resolved.kind,
				position: `${fx}% ${fy}%`,
				zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined,
				speed: quality === "preview" && !resolved.preBaked && finalSpeed !== 1 ? finalSpeed : undefined,
				trimStart: quality === "preview" && !resolved.preBaked && resolved.kind === "video" ? (x.trim?.start ?? 0) : 0
			}
		})
	)

	const thumbLib = shown[0] ? byId.get(shown[0].id) : undefined
	mainFrames[i] = {
		type: kind,
		bubbles: bubbles.length ? bubbles : undefined,
		items: mappedItems.length ? mappedItems : [{ src: "assets/placeholders/p02.jpg", kind: "photo" }],
		loc: f.title?.trim() || "Singapore",
		date,
		capturedAt,
		thumb: thumbLib ? `media/${thumbLib.thumb}` : undefined
	}
	completedFrames += 1
	if (quality === "full") {
		console.log(`Prepared frame ${String(completedFrames).padStart(2, "0")}/${activeFrames.length} (${mainFrames[i].loc})`)
	}
}

// Extract or convert still images for burst & closing cards (always images, honoring exact stillTime if set).
const burstAssetsDir = join(project, "assets", "burst")
const resolveStillExportSrc = async (item: LibraryItem, entry: FrameItem, tag: string): Promise<string> => {
	const hasCustomStill = entry.stillTime !== undefined && Boolean(item.proxy || item.motion)
	if (quality === "preview" && !hasCustomStill) return `media/${item.view}`

	mkdirSync(burstAssetsDir, { recursive: true })
	const outName = `${tag}.jpg`
	const outPath = join(burstAssetsDir, outName)

	if (hasCustomStill || item.kind === "video") {
		const useMotion = quality === "full" && Boolean(item.motion)
		const videoRel = useMotion ? item.motion : (item.proxy ?? item.motion)
		if (videoRel) {
			const maxT = item.duration ? Math.max(0, item.duration - 0.04) : Math.max(0, entry.stillTime ?? 0)
			const seekSec = Math.max(0, Math.min(entry.stillTime ?? 0, maxT))
			// Proxies already have item.transform baked in; only apply it when reading the untouched motion original.
			const orient = videoRel === item.motion ? ffmpegTransformFilter(item.transform) : ""
			const scale = quality === "full" ? "scale='min(2160,iw)':-2" : "scale='min(1600,iw)':-2"
			const vf = [orient, scale].filter(Boolean).join(",")
			await runCmd([
				"ffmpeg", "-y", "-v", "error",
				"-hwaccel", "auto",
				"-ss", seekSec.toFixed(3),
				"-i", join(mediaDir, videoRel),
				"-frames:v", "1",
				"-vf", vf,
				"-q:v", "2",
				outPath
			])
			if (existsSync(outPath)) return `assets/burst/${outName}`
		}
		return `media/${item.view}`
	}

	const inPath = join(mediaDir, item.original)
	const ext = extname(inPath).toLowerCase()
	if (!item.transform && (ext === ".jpg" || ext === ".jpeg")) {
		await Bun.write(outPath, Bun.file(inPath))
	} else {
		await runCmd(["sips", "-Z", "2160", "-s", "format", "jpeg", "-s", "formatOptions", "92", ...sipsTransformArgs(item.transform), inPath, "--out", outPath])
	}
	return `assets/burst/${outName}`
}

const exportStillCard = async (card: BurstCard | undefined, tagPrefix: string, fallbackSrc: string) => {
	if (!card || !card.items.length) {
		return { type: "full", bubbles: undefined, items: [{ src: fallbackSrc }] }
	}
	const asFrame = burstCardAsFrame(card)
	const { kind, bubbles } = resolveLayout(asFrame, byId)
	const shown = card.items.filter(x => byId.has(x.id)).slice(0, layoutCapacity(kind))
	const mapped = await Promise.all(
		shown.map(async (x, s) => {
			const m = byId.get(x.id)!
			const src = await resolveStillExportSrc(m, x, `${tagPrefix}_s${s + 1}`)
			const fx = Math.round((x.focus?.x ?? 0.5) * 100)
			const fy = Math.round((x.focus?.y ?? 0.5) * 100)
			return {
				src,
				position: `${fx}% ${fy}%`,
				zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined
			}
		})
	)
	return {
		type: kind,
		bubbles: bubbles.length ? bubbles : undefined,
		items: mapped.length ? mapped : [{ src: fallbackSrc }]
	}
}

const burst = normalizeBurst(plan.burst)
const validBurstCards = burst.frames.filter(c => c.items.some(x => byId.has(x.id)))
const resolvedPlacements = resolveAllBurstPlacements(burst)
const validClosingCards = burst.closing.filter(c => c.items.some(x => byId.has(x.id)))

// Run main frames, burst cards, and closing cards concurrently across the shared CPU/GPU pools.
const [, burstFrames, closingFrames] = await Promise.all([
	Promise.all(activeFrames.map((_, i) => buildFrame(i))),
	Promise.all(
		Array.from({ length: BURST_MAIN_TARGET }, async (_, i) => {
			const card = validBurstCards.length ? validBurstCards[Math.min(i, validBurstCards.length - 1)] : undefined
			const fallbackLib = library.items[i % Math.max(1, library.items.length)]
			const fallbackSrc = fallbackLib ? `media/${fallbackLib.view}` : "assets/placeholders/p02.jpg"
			const built = await exportStillCard(card, `b${String(i + 1).padStart(2, "0")}`, fallbackSrc)
			return { ...built, placement: resolvedPlacements[i] }
		})
	),
	Promise.all(
		Array.from({ length: BURST_CLOSING_TARGET }, (_, i) => {
			const card = validClosingCards.length
				? validClosingCards[i % validClosingCards.length]
				: validBurstCards.length
					? validBurstCards[(validBurstCards.length - BURST_CLOSING_TARGET + i + validBurstCards.length) % validBurstCards.length]
					: undefined
			const fallbackLib = library.items[i % Math.max(1, library.items.length)]
			const fallbackSrc = fallbackLib ? `media/${fallbackLib.view}` : "assets/placeholders/p15.jpg"
			return exportStillCard(card, `c${String(i + 1).padStart(2, "0")}`, fallbackSrc)
		})
	)
])

const gridItems = library.items.slice(0, 90)
const libraryGrid = Array.from({ length: 90 }, (_, i) => {
	const m = gridItems[i % Math.max(1, gridItems.length)]
	return m ? `media/${m.thumb}` : "assets/placeholders/p02.jpg"
})

const firstFrameItem = mainFrames[0]?.items[0]
const heroThumb = firstFrameItem?.poster ?? (firstFrameItem?.kind === "photo" ? firstFrameItem.src : mainFrames[0]?.thumb) ?? "assets/placeholders/p01.jpg"
const heroVideo = firstFrameItem?.kind === "video" ? firstFrameItem.src : ""

const introAssetsDir = join(project, "assets", "intro")
const resolveIntroImageSrc = async (item: LibraryItem | undefined, tag: string, fallback: string): Promise<string> => {
	if (!item) return fallback
	if (quality === "preview") return `media/${item.view}`
	mkdirSync(introAssetsDir, { recursive: true })
	const outName = `${tag}.jpg`
	const outPath = join(introAssetsDir, outName)
	if (item.kind === "video") {
		const videoRel = item.motion ?? item.proxy
		if (videoRel) {
			await runCmd(["ffmpeg", "-y", "-v", "error", "-ss", "0", "-i", join(mediaDir, videoRel), "-frames:v", "1", "-vf", "scale='min(1600,iw)':-2", "-q:v", "2", outPath])
			if (existsSync(outPath)) return `assets/intro/${outName}`
		}
		return `media/${item.view}`
	}
	const inPath = join(mediaDir, item.original)
	const ext = extname(inPath).toLowerCase()
	if (ext === ".jpg" || ext === ".jpeg") {
		await Bun.write(outPath, Bun.file(inPath))
	} else {
		await runCmd(["sips", "-Z", "1600", "-s", "format", "jpeg", "-s", "formatOptions", "92", inPath, "--out", outPath])
	}
	return `assets/intro/${outName}`
}

const introDefaults = getIntroDefaults(year, library.items.length)
const introCfg = plan.intro
const avatarCfg = getAvatarConfig(introCfg)
const avatarLibItem = avatarCfg.itemId ? byId.get(avatarCfg.itemId) : undefined
const handle = resolveText(introCfg?.handle, introDefaults.handle)

const exportIntroCard = async (card: IntroCardConfig | undefined, fallbackTitle: string, fallbackGridIdx: number, tag: string) => {
	const libItem = resolveIntroCardItem(card, byId, library.items, fallbackGridIdx)
	const src = await resolveIntroImageSrc(libItem, tag, heroThumb)
	return {
		title: resolveText(card?.title, fallbackTitle),
		src,
		position: card?.focus ? formatObjectPosition(card.focus) : undefined,
		zoom: card?.zoom && card.zoom > 1 ? card.zoom : undefined
	}
}

const [avatarSrc, secondAlbum, highlights, recentDays] = await Promise.all([
	avatarLibItem
		? resolveIntroImageSrc(avatarLibItem, "avatar", heroThumb)
		: Promise.resolve(existsSync(join(project, "assets", "avatar.jpg")) ? "assets/avatar.jpg" : heroThumb),
	exportIntroCard(getIntroCard(introCfg, "secondAlbum"), introDefaults.secondAlbumTitle, SECOND_ALBUM_GRID_INDEX, "second_album"),
	Promise.all(
		introDefaults.highlightTitles.map((t, i) =>
			exportIntroCard(getIntroCard(introCfg, "highlights", i), t, HIGHLIGHT_GRID_INDICES[i], `highlight_${i + 1}`)
		)
	),
	Promise.all(
		introDefaults.recentDayTitles.map((t, i) =>
			exportIntroCard(getIntroCard(introCfg, "recentDays", i), t, RECENT_DAY_GRID_INDICES[i], `recent_${i + 1}`)
		)
	)
])

const manifestData = {
	year,
	yearShort: `'${year.slice(-2)}`,
	handle,
	handleUpper: handle.toUpperCase(),
	audioSrc: "assets/audio.mp3",
	intro: {
		coverTitle: resolveText(introCfg?.coverTitle, introDefaults.coverTitle),
		coverSubtitle: resolveText(introCfg?.coverSubtitle, introDefaults.coverSubtitle),
		libraryTitle: resolveText(introCfg?.libraryTitle, introDefaults.libraryTitle),
		librarySubtitle: resolveText(introCfg?.librarySubtitle, introDefaults.librarySubtitle),
		collectionsTitle: resolveText(introCfg?.collectionsTitle, introDefaults.collectionsTitle),
		albumsHeading: resolveText(introCfg?.albumsHeading, introDefaults.albumsHeading),
		highlightsHeading: resolveText(introCfg?.highlightsHeading, introDefaults.highlightsHeading),
		recentDaysHeading: resolveText(introCfg?.recentDaysHeading, introDefaults.recentDaysHeading),
		avatarSrc,
		avatarPosition: formatObjectPosition(avatarCfg.focus, DEFAULT_AVATAR_FOCUS),
		avatarZoom: avatarCfg.zoom ?? DEFAULT_AVATAR_ZOOM,
		heroAlbumTitle: resolveText(introCfg?.heroAlbumTitle, introDefaults.heroAlbumTitle),
		heroVideoSrc: heroVideo,
		introThumbSrc: heroThumb,
		secondAlbum,
		highlights,
		recentDays,
		libraryGrid
	},
	mainFrames,
	burstFrames,
	closingFrames
}

const manifestPath = join(project, "manifest.js")
await Bun.write(
	manifestPath,
	`// Generated by tools/organizer/export-video.ts (${quality})\n(() => {\n  window.REWIND_DATA = ${JSON.stringify(manifestData, null, 2)};\n})();\n`
)
console.log(`Wrote manifest.js (${mainFrames.length} frames, ${burstFrames.length} burst shots).`)
console.log(`Rendering with HyperFrames (${renderWorkers} workers, GPU encode) → out/${year}/${outName} …`)

const renderProc = Bun.spawn(
	["npx", "--yes", "hyperframes", "render", project, "-o", outMp4, "--workers", String(renderWorkers), "--gpu"],
	{
		cwd: root,
		stdout: "inherit",
		stderr: "inherit"
	}
)
activeProcs.add(renderProc)
const exitCode = await renderProc.exited
activeProcs.delete(renderProc)
if (exitCode !== 0) {
	console.error(`EXPORT_ERROR: hyperframes render exited with code ${exitCode}`)
	process.exit(exitCode)
}

writeLastExport(outDir, {
	filename: outName,
	quality,
	fingerprint: editorFingerprint,
	exportedAt: Date.now()
})
console.log(`Done! Saved out/${year}/${outName}`)
