// Local organizer UI for sorting src/<year>/media into src/<year>/frames.json.
// Usage: bun tools/organizer/server.ts [year] [--port 4180]
import { existsSync, renameSync, statSync } from "node:fs"
import { join, normalize, resolve } from "node:path"
import { parseArgs } from "node:util"
import { layoutCapacity, resolveLayout } from "./src/lib/layouts"
import { analyzeFrameTiming, MAIN_BEATS } from "./src/lib/rewindTiming"
import type { Frame, LibraryItem, Plan } from "./src/lib/types"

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
	if (!range) return new Response(file, { headers: { "accept-ranges": "bytes" } })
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
	logs: string[]
	error: string | null
	proc: ReturnType<typeof Bun.spawn> | null
} = {
	running: false,
	quality: "preview",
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
	const args = [process.execPath, join(import.meta.dir, "export-video.ts"), year, "--quality", quality]
	const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" })
	exportJob.running = true
	exportJob.quality = quality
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

// Generates live window.REWIND_DATA in-memory from current frames.json + library.json
// so /rewind-preview/ renders the EXACT src/<year>/index.html with your real edited frames.
const buildLiveManifestJs = async () => {
	const library = (await Bun.file(join(media, "library.json")).json()) as { items: LibraryItem[] }
	const plan = (await Bun.file(planFile).json()) as Plan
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

	const mainFrames = activeFrames.map((f: Frame, frameIdx: number) => {
		const { kind, bubbles } = resolveLayout(f, byId)
		const shown = f.items.filter(x => byId.has(x.id)).slice(0, layoutCapacity(kind))
		const timing = analyzeFrameTiming(f, byId, frameIdx)
		const firstLib = shown[0] ? byId.get(shown[0].id) : undefined
		const { date, capturedAt } = formatDate(firstLib?.date)

		const items = shown.map((x, slotIdx) => {
			const m = byId.get(x.id)!
			const useVideo = Boolean(m.proxy && !x.still)
			const fx = Math.round((x.focus?.x ?? 0.5) * 100)
			const fy = Math.round((x.focus?.y ?? 0.5) * 100)
			const clipTiming = timing.clips.find(c => c.slotIdx === slotIdx)
			const effectiveSpeed = clipTiming ? Math.round(clipTiming.finalBeatSpeed * 100) / 100 : undefined
			return {
				src: `media/${useVideo ? m.proxy : m.view}`,
				poster: useVideo ? `media/${m.view}` : undefined,
				kind: useVideo ? "video" : "photo",
				position: `${fx}% ${fy}%`,
				zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined,
				speed: useVideo && effectiveSpeed && effectiveSpeed !== 1 ? effectiveSpeed : undefined,
				trimStart: useVideo ? (x.trim?.start ?? 0) : 0
			}
		})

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

	const burstSource = plan.burst.items.map(x => byId.get(x.id)).filter((m): m is LibraryItem => Boolean(m))
	const burstFrames = Array.from({ length: 24 }, (_, i) => {
		const m = burstSource.length ? burstSource[i % burstSource.length] : library.items[i % library.items.length]
		return { src: m ? `media/${m.view}` : "assets/placeholders/p02.jpg" }
	})
	const closingFrames = Array.from({ length: 4 }, (_, i) => {
		const m = burstSource.length
			? burstSource[(burstSource.length - 4 + i + burstSource.length) % burstSource.length]
			: library.items[i % library.items.length]
		return { src: m ? `media/${m.view}` : "assets/placeholders/p15.jpg" }
	})

	const gridItems = library.items.slice(0, 90)
	const libraryGrid = Array.from({ length: 90 }, (_, i) => {
		const m = gridItems[i % Math.max(1, gridItems.length)]
		return m ? `media/${m.thumb}` : "assets/placeholders/p02.jpg"
	})

	const firstFrameItem = mainFrames[0]?.items[0]
	const heroThumb = firstFrameItem?.poster ?? (firstFrameItem?.kind === "photo" ? firstFrameItem.src : mainFrames[0]?.thumb) ?? "assets/placeholders/p01.jpg"
	const heroVideo = firstFrameItem?.kind === "video" ? firstFrameItem.src : ""
	const data = {
		year,
		yearShort: `'${year.slice(-2)}`,
		handle: "@zec.har.iah",
		handleUpper: "@ZEC.HAR.IAH",
		audioSrc: "assets/audio.mp3",
		intro: {
			coverSubtitle: `${library.items.length.toLocaleString()} MEMORIES`,
			librarySubtitle: `${year} · ${library.items.length.toLocaleString()} Photos`,
			avatarSrc: heroThumb,
			heroAlbumTitle: `${year} Rewind`,
			heroVideoSrc: heroVideo,
			introThumbSrc: heroThumb,
			secondAlbum: { title: "2024 Rewind", src: libraryGrid[4] ?? heroThumb },
			highlights: [
				{ title: "Friends", src: libraryGrid[8] ?? heroThumb },
				{ title: "Trips", src: libraryGrid[15] ?? heroThumb },
				{ title: "Milestones", src: libraryGrid[20] ?? heroThumb }
			],
			recentDays: [
				{ title: `Dec ${year}`, src: libraryGrid[2] ?? heroThumb },
				{ title: `Nov ${year}`, src: libraryGrid[10] ?? heroThumb },
				{ title: `Oct ${year}`, src: libraryGrid[16] ?? heroThumb }
			],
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
			return Response.json({
				year,
				library: await Bun.file(join(media, "library.json")).json(),
				plan: await Bun.file(planFile).json(),
				version: version()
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
			const file = join(outDir, `rewind-${year}.mp4`)
			return Response.json({
				exporting: exportJob.running,
				quality: exportJob.quality,
				logs: exportJob.logs,
				error: exportJob.error,
				hasAudio: existsSync(join(assetsDir, "audio.mp3")),
				exists: existsSync(file),
				url: `/out/rewind-${year}.mp4`,
				mtimeMs: existsSync(file) ? statSync(file).mtimeMs : null
			})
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
