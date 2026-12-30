// Generates src/<year>/manifest.js from frames.json + library.json and renders out/<year>/<year>_rewind_yyyymmdd_hhmmss.mp4 via HyperFrames.
// Usage: bun tools/organizer/export-video.ts [year] [--quality preview|full] [--output path/to/out.mp4]
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { availableParallelism, totalmem } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { computeEditorFingerprint, formatExportFilename, PREVIEW_RENDER_FPS, verifyRender, writeLastExport } from "./export-state"
import { buildManifest } from "./manifest"
import { ensureManifestPreviewMedia } from "./preview-media"
import { createRenderMedia, sourceStamp } from "./render-media"
import { RENDER_FPS } from "./src/lib/rewindTiming"
import type { LibraryItem, Plan } from "./src/lib/types"

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: {
		quality: { type: "string", default: "full" },
		output: { type: "string" },
		fingerprint: { type: "string" }
	},
	allowPositionals: true
})

const year = positionals[0] ?? String(new Date().getFullYear())
if (values.quality !== "preview" && values.quality !== "full") {
	console.error(`EXPORT_ERROR: invalid --quality "${values.quality}" (expected "preview" or "full")`)
	process.exit(1)
}
const quality: "preview" | "full" = values.quality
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

const HYPERFRAMES_PKG = "hyperframes@0.10.46"

mkdirSync(outDir, { recursive: true })
mkdirSync(dirname(outMp4), { recursive: true })

// Project-wide lockfile prevents concurrent CLI/server exports from racing on assets/ and manifest.js.
const lockPath = join(project, ".export.lock")
const isPidAlive = (pid: number) => {
	try {
		process.kill(pid, 0)
		return true
	} catch {
		return false
	}
}
const acquireLock = () => {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const fd = openSync(lockPath, "wx")
			writeFileSync(fd, String(process.pid))
			closeSync(fd)
			return
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
			if (!existsSync(lockPath)) continue
			const existingPid = Number(readFileSync(lockPath, "utf8").trim())
			if (!existingPid) throw new Error("An export is acquiring the project lock. Try again shortly.")
			if (Number.isFinite(existingPid) && existingPid > 0 && isPidAlive(existingPid)) {
				console.error(`EXPORT_ERROR: another export is already running for ${year} (PID ${existingPid})`)
				process.exit(1)
			}
			try {
				unlinkSync(lockPath)
			} catch {}
		}
	}
	console.error(`EXPORT_ERROR: could not acquire export lock for ${year}`)
	process.exit(1)
}
const releaseLock = () => {
	try {
		if (existsSync(lockPath) && readFileSync(lockPath, "utf8").trim() === String(process.pid)) {
			unlinkSync(lockPath)
		}
	} catch {}
}
process.on("uncaughtException", error => {
	console.error(`EXPORT_ERROR: ${error.message}`)
	process.exit(1)
})
acquireLock()

const pendingMp4 = join(dirname(outMp4), `.${outName}.${process.pid}.part.mp4`)
process.on("exit", () => {
	releaseLock()
	rmSync(pendingMp4, { force: true })
})
let renderProc: ReturnType<typeof Bun.spawn> | undefined
for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.on(signal, () => {
		if (renderProc) {
			Bun.spawnSync(["pkill", "-TERM", "-P", String(renderProc.pid)], { stdout: "ignore", stderr: "ignore" })
			renderProc.kill()
		}
		process.exit(signal === "SIGTERM" ? 143 : 130)
	})
}

console.log(`Preparing ${year} Rewind export (${quality} quality, ${cpuCount} CPU threads, ${renderWorkers} render workers, GPU encode)…`)

// Read plan & library bytes once and hash those exact bytes so mid-prep edits cannot race with the fingerprint.
const libraryBytes = readFileSync(join(mediaDir, "library.json"))
const framesBytes = readFileSync(join(project, "frames.json"))
const editorFingerprint = computeEditorFingerprint(project, { framesBytes, libraryBytes })

const library = JSON.parse(libraryBytes.toString("utf8")) as { items: LibraryItem[] }
const plan = JSON.parse(framesBytes.toString("utf8")) as Plan
const ensureCurrent = (expected: string) => {
	if (expected !== editorFingerprint) throw new Error("Editor inputs changed. Review the latest edits and export again.")
}
if (values.fingerprint) ensureCurrent(values.fingerprint)
const manifestData = await buildManifest(project, year, plan, library, createRenderMedia(project), quality)
if (quality === "preview") {
	console.log("Preparing 720p preview images & fast-seek video proxies…")
	await ensureManifestPreviewMedia(mediaDir, manifestData)
}
ensureCurrent(computeEditorFingerprint(project))

const manifestPath = join(project, "manifest.js")
const manifestTmp = join(project, `.manifest.${process.pid}.tmp.js`)
const manifestJs = `// Generated by tools/organizer/export-video.ts (${quality})\n(() => {\n  window.REWIND_DATA = ${JSON.stringify(manifestData, null, 2)};\n})();\n`
await Bun.write(manifestTmp, manifestJs)
renameSync(manifestTmp, manifestPath)
const targetFps = quality === "preview" ? PREVIEW_RENDER_FPS : RENDER_FPS
console.log(`Wrote manifest.js (${manifestData.mainFrames.length} frames, ${manifestData.burstFrames.length} burst shots).`)
console.log(`Rendering with ${HYPERFRAMES_PKG} (${targetFps}fps, ${quality === "preview" ? "draft" : "full"}, ${renderWorkers} workers, GPU encode) → out/${year}/${outName} …`)

renderProc = Bun.spawn(
	[
		"npx", "--yes", HYPERFRAMES_PKG, "render", project, "-o", pendingMp4,
		"--fps", String(targetFps),
		...(quality === "preview" ? ["--quality", "draft"] : []),
		"--workers", String(renderWorkers), "--gpu", "--sdr", "--no-best-effort"
	],
	{
		cwd: root,
		stdout: "pipe",
		stderr: "pipe"
	}
)

const renderWarnings: string[] = []
const teeStream = async (stream: ReadableStream<Uint8Array>, out: typeof process.stdout) => {
	const dec = new TextDecoder()
	let tail = ""
	for await (const chunk of stream) {
		const text = dec.decode(chunk, { stream: true })
		out.write(text)
		if (/completed_with_warnings|media_readiness_timeout|media_load_failed|hdr_effect_dropped/i.test(tail + text)) {
			renderWarnings.push((tail + text).trim().slice(0, 200))
		}
		tail = text.slice(-64)
	}
}
const [exitCode] = await Promise.all([
	renderProc.exited,
	teeStream(renderProc.stdout, process.stdout),
	teeStream(renderProc.stderr, process.stderr)
])

if (exitCode !== 0) {
	console.error(`EXPORT_ERROR: hyperframes render exited with code ${exitCode}`)
	process.exit(exitCode)
}
if (renderWarnings.length > 0) {
	console.error(`EXPORT_ERROR: hyperframes render reported capture warnings: ${renderWarnings[0]}`)
	process.exit(1)
}

const probe = Bun.spawnSync([
	"ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height,avg_frame_rate,nb_frames,duration", "-of", "json", pendingMp4
])
if (probe.exitCode !== 0) throw new Error(probe.stderr.toString())
verifyRender(JSON.parse(probe.stdout.toString()), targetFps)
ensureCurrent(computeEditorFingerprint(project))
if (readFileSync(manifestPath, "utf8") !== manifestJs) throw new Error("Manifest changed during render")
renameSync(pendingMp4, outMp4)

if (!values.output || dirname(outMp4) === outDir) {
	writeLastExport(outDir, {
		filename: outName,
		fileStamp: sourceStamp(outMp4),
		quality,
		fingerprint: editorFingerprint,
		exportedAt: Date.now()
	})
}
console.log(`Done! Saved ${outMp4}`)
