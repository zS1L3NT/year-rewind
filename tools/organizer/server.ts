// Local organizer UI for sorting src/<year>/media into src/<year>/frames.json.
// Usage: bun tools/organizer/server.ts [year] [--port 4180]
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { extname, join, normalize, resolve } from "node:path"
import { parseArgs } from "node:util"
import { buildManifest } from "./manifest"
import { ensureMicroThumb, ensurePreview720Image, ensurePreviewVideo } from "./preview-media"
import { createRenderMedia } from "./render-media"
import { computeEditorFingerprint, formatExportFilename, isCurrentExport, readLastExport } from "./export-state"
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
import { MAIN_BEATS } from "./src/lib/rewindTiming"
import type { LibraryItem, Plan } from "./src/lib/types"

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
const version = () => statSync(planFile, { bigint: true }).mtimeNs.toString()
const renderMedia = createRenderMedia(project)

// Serves a file inside base, with Range support so videos can seek.
const serve = (base: string, rel: string, req: Request, cacheControl = "no-cache") => {
	const path = normalize(join(base, decodeURIComponent(rel)))
	if (!path.startsWith(base) || !existsSync(path) || statSync(path).isDirectory()) return new Response("Not found", { status: 404 })
	const file = Bun.file(path)
	const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/)
	if (!range) return new Response(file, { headers: { "accept-ranges": "bytes", "cache-control": cacheControl } })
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

const serveMedia = async (rel: string, req: Request) => {
	const decoded = decodeURIComponent(rel)
	if (decoded.endsWith("/micro.jpg")) {
		const path = await ensureMicroThumb(media, decoded)
		if (!path) return new Response("Not found", { status: 404 })
		return new Response(Bun.file(path), {
			headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" }
		})
	}
	if (decoded.endsWith("/preview720.jpg")) {
		const path = await ensurePreview720Image(media, decoded)
		if (!path) return new Response("Not found", { status: 404 })
		return new Response(Bun.file(path), {
			headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" }
		})
	}
	if (decoded.endsWith("/preview720.mp4")) {
		const path = await ensurePreviewVideo(media, decoded)
		if (!path) return new Response("Not found", { status: 404 })
		const targetRel = path.slice(media.length + 1)
		return serve(media, targetRel, req, "public, max-age=31536000, immutable")
	}
	return serve(media, rel, req)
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

const startExportJob = (quality: "preview" | "full", fingerprint: string) => {
	const filename = formatExportFilename(year)
	const outPath = join(outDir, filename)
	const args = [process.execPath, join(import.meta.dir, "export-video.ts"), year, "--quality", quality, "--output", outPath, "--fingerprint", fingerprint]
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

// On-demand stills and beat clips use the same original-derived assets as the final render.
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

const serveStill = async (idRaw: string, req: Request) => {
	const item = (await getLibraryById()).get(decodeURIComponent(idRaw))
	if (!item) return new Response("Not found", { status: 404 })
	const params = new URL(req.url).searchParams
	const time = Number(params.get("t")) || 0
	const requested = Number(params.get("size"))
	const size = Number.isFinite(requested) ? Math.max(160, Math.min(2160, Math.round(requested))) : 720
	return serve(project, await renderMedia.still(item, size, time), req)
}

const buildLiveManifestJs = async (url: URL) => {
	const expected = url.searchParams.get("version")
	if (expected && expected !== version()) throw new Error("The plan changed. Reopen Watch Rewind.")
	const library = JSON.parse(readFileSync(join(media, "library.json"), "utf8")) as { items: LibraryItem[] }
	const plan = JSON.parse(readFileSync(planFile, "utf8")) as Plan
	const intro = url.searchParams.has("intro")
	const data = await buildManifest(project, year, plan, library, renderMedia, intro ? "intro" : "watch")
	return `window.REWIND_DATA = ${JSON.stringify(data)};\n`
}

const server = Bun.serve({
	port: Number(values.port),
	idleTimeout: 0,
	async fetch(req) {
		const { pathname } = new URL(req.url)

		if (pathname === "/api/state") {
			const avatarPath = join(assetsDir, "avatar.jpg")
			const hasCustomAvatar = existsSync(avatarPath)
			return Response.json({
				year,
				library: await Bun.file(join(media, "library.json")).json(),
				plan: JSON.parse(readFileSync(planFile, "utf8")),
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
			writeFileSync(tmp, JSON.stringify(plan, null, "\t") + "\n")
			renameSync(tmp, planFile)
			return Response.json({ version: version() })
		}
		if (pathname === "/api/sync" && req.method === "POST") {
			if (syncing || exportJob.running) return new Response("Sync failed: a sync or export is already running\n", { status: 409 })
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
			const { quality, version: base } = await req.json()
			if (exportJob.running || syncing) return Response.json({ error: "An export or sync is running" }, { status: 409 })
			if (base !== version()) return Response.json({ error: "The plan changed. Reload before exporting." }, { status: 409 })
			if (quality !== "full" && quality !== "preview") return Response.json({ error: "Invalid quality" }, { status: 400 })
			startExportJob(quality, computeEditorFingerprint(project))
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
			const upToDate = Boolean(!exportJob.running && !exportJob.error && last && isCurrentExport(project, outDir, last))
			return Response.json({
				version: version(),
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
			const { id, start, end, frames, interpolate = true } = await req.json()
			const item = (await getLibraryById()).get(id)
			if (!item?.motion) return Response.json({ error: "Missing motion" }, { status: 404 })
			if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > (item.duration ?? 0) + 0.01 ||
				!Number.isInteger(frames) || frames < 1 || frames > 60) return Response.json({ error: "Invalid trim or beat" }, { status: 400 })
			try {
				const src = await renderMedia.clip(item, start, end, frames, interpolate)
				return Response.json({ src: `/rewind-preview/${src}` })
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
			const params = new URL(req.url).searchParams
			const query = params.has("intro") ? "?intro" : `?version=${encodeURIComponent(params.get("version") ?? version())}`
			const patched = raw.replace('src="manifest.js"', `src="manifest.js${query}"`).replace("<head>", "<head>\n    <script>window.__timelines = window.__timelines || {};</script>")
			return new Response(patched, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
		}
		if (pathname === "/rewind-preview/manifest.js") {
			const script = await buildLiveManifestJs(new URL(req.url)).catch(error => `window.previewError = ${JSON.stringify(error.message)}`)
			return new Response(script, {
				headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" }
			})
		}
		if (pathname.startsWith("/rewind-preview/media/")) {
			return serveMedia(pathname.slice(22), req)
		}
		if (pathname.startsWith("/rewind-preview/")) {
			return serve(project, pathname.slice(16), req)
		}
		if (pathname.startsWith("/rewind-assets/")) return serve(assetsDir, pathname.slice(15), req)
		if (pathname.startsWith("/out/")) {
			if (new URL(req.url).searchParams.has("download")) {
				const last = readLastExport(outDir)
				if (!last || decodeURIComponent(pathname.slice(5)) !== last.filename || !isCurrentExport(project, outDir, last)) {
					return new Response("This export is out of date. Export the current edits again.", { status: 409 })
				}
			}
			return serve(outDir, pathname.slice(5), req)
		}
		if (pathname.startsWith("/media/")) return serveMedia(pathname.slice(7), req)
		return serve(pub, pathname === "/" ? "index.html" : pathname.slice(1), req)
	}
})

console.log(`Organizer for ${year}: http://localhost:${server.port}`)
