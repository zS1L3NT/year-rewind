// Generates src/<year>/manifest.js from frames.json + library.json and renders out/<year>/<year>_rewind_yyyymmdd_hhmmss.mp4 via HyperFrames.
// Usage: bun tools/organizer/export-video.ts [year] [--quality preview|full] [--output path/to/out.mp4]
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { availableParallelism, totalmem } from "node:os"
import { basename, dirname, extname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import {
	computeEditorFingerprint,
	formatExportFilename,
	formatLocalDateMeta,
	interpPreviewCacheRel,
	writeLastExport
} from "./export-state"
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
import { analyzeFrameTiming, frameTimesIn, MAIN_BEATS, RENDER_FPS, REWIND_TOTAL_DURATION } from "./src/lib/rewindTiming"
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
const gpuConcurrency = Math.max(2, Math.min(cpuCount, 4))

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
			const existingPid = Number(existsSync(lockPath) ? readFileSync(lockPath, "utf8").trim() : "")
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
acquireLock()

const stageDir = join(project, "assets", `.export-stage-${process.pid}`)
const cleanupStage = () => {
	try {
		rmSync(stageDir, { recursive: true, force: true })
	} catch {}
}

console.log(`Preparing ${year} Rewind export (${quality} quality, ${cpuCount} CPU threads, ${renderWorkers} render workers, GPU encode)…`)

// Read plan & library bytes once and hash those exact bytes so mid-prep edits cannot race with the fingerprint.
const libraryBytes = readFileSync(join(mediaDir, "library.json"))
const framesBytes = readFileSync(join(project, "frames.json"))
const editorFingerprint = computeEditorFingerprint(project, { framesBytes, libraryBytes })

const library = JSON.parse(libraryBytes.toString("utf8")) as { items: LibraryItem[] }
const plan = JSON.parse(framesBytes.toString("utf8")) as Plan
const byId = new Map(library.items.map(i => [i.id, i]))

const targetCount = plan.target ?? MAIN_BEATS.length
const activeFrames = plan.frames.slice(0, targetCount)

const formatDate = (iso?: string) => formatLocalDateMeta(iso, year)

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
			Bun.spawnSync(["pkill", "-TERM", "-P", String(proc.pid)], { stdout: "ignore", stderr: "ignore" })
		} catch {}
		try {
			proc.kill()
		} catch {}
	}
}
process.on("exit", () => {
	cleanupStage()
	releaseLock()
})
process.on("SIGTERM", () => {
	killChildren()
	cleanupStage()
	releaseLock()
	process.exit(143)
})
process.on("SIGINT", () => {
	killChildren()
	cleanupStage()
	releaseLock()
	process.exit(130)
})

const runCmd = async (cmd: string[], limiter = cpuLimit) =>
	limiter(async () => {
		const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" })
		activeProcs.add(proc)
		try {
			const [code, stdout, stderr] = await Promise.all([
				proc.exited,
				new Response(proc.stdout).text(),
				new Response(proc.stderr).text()
			])
			if (code !== 0) {
				throw new Error(`${cmd[0]} failed (${code}): ${stderr.slice(0, 240)}`)
			}
			return stdout
		} finally {
			activeProcs.delete(proc)
		}
	})

const probeFrameCount = async (videoPath: string) => {
	const out = await runCmd([
		"ffprobe", "-v", "error", "-select_streams", "v:0",
		"-show_entries", "stream=nb_frames", "-of", "default=nokey=1:noprint_wrappers=1", videoPath
	])
	const n = Number(out.trim())
	return Number.isFinite(n) && n > 0 ? n : 0
}

// Convert/cut from originals/motion into staged assets/frames/<NN>/ when quality === "full"
const stagedFramesRoot = join(stageDir, "frames")
const stagedBurstDir = join(stageDir, "burst")
const stagedIntroDir = join(stageDir, "intro")

const resolveExportSrc = async (
	item: LibraryItem,
	entry: { still?: boolean; trim?: { start: number; end: number } },
	/** Seconds each of the trim's images stays on screen, to spread them evenly over the beat */
	spread: number | undefined,
	/** Expected 60fps output frame count for this beat */
	beatFrames: number | undefined,
	/** Video frames in the beat, when the clip's in-betweens are synthesized to fill every one of them */
	interpolateFrames: number | undefined,
	frameIdx: number,
	slotIdx: number
): Promise<{ src: string; kind: "photo" | "video"; preBaked?: boolean }> => {
	const useVideo = Boolean((quality === "full" ? item.motion : item.proxy) && !entry.still)
	if (quality === "preview") {
		if (useVideo && interpolateFrames) {
			const start = entry.trim?.start ?? 0
			const end = entry.trim?.end ?? item.duration ?? 0
			const rel = interpPreviewCacheRel(item, mediaDir, start, end, interpolateFrames)
			const outPath = join(mediaDir, rel)
			if (!existsSync(outPath)) {
				const tmp = `${outPath}.${process.pid}.part.mp4`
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

	const frameDir = join(stagedFramesRoot, String(frameIdx + 1).padStart(2, "0"))
	mkdirSync(frameDir, { recursive: true })

	if (useVideo && item.motion) {
		const inPath = join(mediaDir, item.motion)
		if (!existsSync(inPath)) throw new Error(`Missing original motion file for ${item.filename}: ${item.motion}`)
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
		const encodeTrim = async (stepSec?: number) => {
			const retime = stepSec ? `setpts=N*${stepSec}/TB` : "setpts=PTS-STARTPTS"
			const vf = [`trim=end=${end}`, orient, "scale='min(1920,iw)':-2", retime, "fps=60"].filter(Boolean).join(",")
			await runCmd([
				"ffmpeg", "-y", "-v", "error", "-hwaccel", "auto", "-copyts", "-ss", String(start),
				"-i", inPath, "-vf", vf,
				"-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-an", outPath
			])
		}
		await encodeTrim(spread)
		// Some Live Photos have a trailing metadata timestamp that ffmpeg does not decode as a frame, leaving the
		// clip slightly short of the beat; recompute spread from the actual decoded image count so motion fills the beat.
		if (spread && beatFrames) {
			const actualFrames = await probeFrameCount(outPath)
			if (actualFrames > 0 && actualFrames < beatFrames) {
				const decodedImages = Math.max(1, Math.round(actualFrames / (spread * RENDER_FPS)))
				const beatDur = beatFrames / RENDER_FPS
				await encodeTrim(beatDur / decodedImages)
			}
		}
		return { src: `assets/frames/${String(frameIdx + 1).padStart(2, "0")}/${outName}`, kind: "video" }
	}

	const inPath = join(mediaDir, item.original)
	if (!existsSync(inPath)) throw new Error(`Missing original file for ${item.filename}: ${item.original}`)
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
		exposure?: number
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
	const { date, capturedAt } = formatDate(f.date ?? firstLib?.date)

	const mappedItems = await Promise.all(
		shown.map(async (x, s) => {
			const m = byId.get(x.id)!
			const clipTiming = timing.clips.find(c => c.slotIdx === s)
			const finalSpeed = clipTiming ? Math.round(clipTiming.finalBeatSpeed * 100) / 100 : 1
			const spread = clipTiming?.cadence ? timing.beat.duration / clipTiming.cadence.images : undefined
			const resolved = await resolveExportSrc(
				m,
				x,
				spread,
				clipTiming?.cadence?.beatFrames,
				clipTiming?.cadence?.interpolated ? clipTiming.cadence.beatFrames : undefined,
				i,
				s
			)
			const fx = Math.round((x.focus?.x ?? 0.5) * 100)
			const fy = Math.round((x.focus?.y ?? 0.5) * 100)
			return {
				src: resolved.src,
				poster: resolved.kind === "video" ? `media/${m.view}` : undefined,
				thumb: `media/${m.thumb}`,
				kind: resolved.kind,
				position: `${fx}% ${fy}%`,
				zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined,
				exposure: x.exposure && Math.abs(x.exposure) > 0.005 ? x.exposure : undefined,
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
const resolveStillExportSrc = async (item: LibraryItem, entry: FrameItem, tag: string): Promise<string> => {
	const hasCustomStill = entry.stillTime !== undefined && Boolean(item.proxy || item.motion)
	if (quality === "preview" && !hasCustomStill) return `media/${item.view}`

	mkdirSync(stagedBurstDir, { recursive: true })
	const outName = `${tag}.jpg`
	const outPath = join(stagedBurstDir, outName)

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
				zoom: x.zoom && x.zoom > 1 ? x.zoom : undefined,
				exposure: x.exposure && Math.abs(x.exposure) > 0.005 ? x.exposure : undefined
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
// Resolve placements against the validated card list so filtered cards never shift custom placements onto neighbours.
const resolvedPlacements = resolveAllBurstPlacements({ ...burst, frames: validBurstCards })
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

const resolveIntroImageSrc = async (item: LibraryItem | undefined, tag: string, fallback: string): Promise<string> => {
	if (!item) return fallback
	if (quality === "preview") return `media/${item.view}`
	mkdirSync(stagedIntroDir, { recursive: true })
	const outName = `${tag}.jpg`
	const outPath = join(stagedIntroDir, outName)
	if (item.kind === "video") {
		const videoRel = item.motion ?? item.proxy
		if (videoRel) {
			const orient = videoRel === item.motion ? ffmpegTransformFilter(item.transform) : ""
			const vf = [orient, "scale='min(1600,iw)':-2"].filter(Boolean).join(",")
			await runCmd(["ffmpeg", "-y", "-v", "error", "-ss", "0", "-i", join(mediaDir, videoRel), "-frames:v", "1", "-vf", vf, "-q:v", "2", outPath])
			if (existsSync(outPath)) return `assets/intro/${outName}`
		}
		return `media/${item.view}`
	}
	const inPath = join(mediaDir, item.original)
	const ext = extname(inPath).toLowerCase()
	if (!item.transform && (ext === ".jpg" || ext === ".jpeg")) {
		await Bun.write(outPath, Bun.file(inPath))
	} else {
		await runCmd(["sips", "-Z", "1600", "-s", "format", "jpeg", "-s", "formatOptions", "92", ...sipsTransformArgs(item.transform), inPath, "--out", outPath])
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

// Atomically publish staged asset folders so failed/cancelled preps never leave half-written assets behind.
const publishStagedDir = (srcSub: string, destName: string) => {
	if (!existsSync(srcSub)) return
	const dest = join(project, "assets", destName)
	const prev = join(project, "assets", `.${destName}.prev-${process.pid}`)
	if (existsSync(dest)) renameSync(dest, prev)
	renameSync(srcSub, dest)
	rmSync(prev, { recursive: true, force: true })
}
if (quality === "full") {
	publishStagedDir(stagedFramesRoot, "frames")
	publishStagedDir(stagedBurstDir, "burst")
	publishStagedDir(stagedIntroDir, "intro")
} else {
	publishStagedDir(stagedBurstDir, "burst")
}
cleanupStage()

const manifestPath = join(project, "manifest.js")
const manifestTmp = join(project, `.manifest.${process.pid}.tmp.js`)
await Bun.write(
	manifestTmp,
	`// Generated by tools/organizer/export-video.ts (${quality})\n(() => {\n  window.REWIND_DATA = ${JSON.stringify(manifestData, null, 2)};\n})();\n`
)
renameSync(manifestTmp, manifestPath)
console.log(`Wrote manifest.js (${mainFrames.length} frames, ${burstFrames.length} burst shots).`)
console.log(`Rendering with ${HYPERFRAMES_PKG} (${renderWorkers} workers, GPU encode, SDR strict) → out/${year}/${outName} …`)

const renderProc = Bun.spawn(
	["npx", "--yes", HYPERFRAMES_PKG, "render", project, "-o", outMp4, "--workers", String(renderWorkers), "--gpu", "--sdr", "--no-best-effort"],
	{
		cwd: root,
		stdout: "pipe",
		stderr: "pipe"
	}
)
activeProcs.add(renderProc)
const renderWarnings: string[] = []
const teeStream = async (stream: ReadableStream<Uint8Array>, out: typeof process.stdout) => {
	const dec = new TextDecoder()
	for await (const chunk of stream) {
		const text = dec.decode(chunk, { stream: true })
		out.write(text)
		if (/completed_with_warnings|media_readiness_timeout|media_load_failed|hdr_effect_dropped/i.test(text)) {
			renderWarnings.push(text.trim().slice(0, 200))
		}
	}
}
const [exitCode] = await Promise.all([
	renderProc.exited,
	teeStream(renderProc.stdout, process.stdout),
	teeStream(renderProc.stderr, process.stderr)
])
activeProcs.delete(renderProc)
if (exitCode !== 0) {
	console.error(`EXPORT_ERROR: hyperframes render exited with code ${exitCode}`)
	process.exit(exitCode)
}
if (renderWarnings.length > 0) {
	console.error(`EXPORT_ERROR: hyperframes render reported capture warnings: ${renderWarnings[0]}`)
	process.exit(1)
}

// Verify the rendered MP4 has valid video + audio streams and expected duration before recording success.
const probeRaw = await runCmd([
	"ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,nb_frames", "-of", "json", outMp4
])
const probe = JSON.parse(probeRaw) as { format?: { duration?: string }; streams?: { codec_type?: string }[] }
const hasVideo = probe.streams?.some(s => s.codec_type === "video")
const hasAudio = probe.streams?.some(s => s.codec_type === "audio")
const renderedDur = Number(probe.format?.duration ?? 0)
if (!hasVideo || !hasAudio || Math.abs(renderedDur - REWIND_TOTAL_DURATION) > 0.5) {
	console.error(`EXPORT_ERROR: rendered file failed verification (video=${hasVideo}, audio=${hasAudio}, duration=${renderedDur.toFixed(3)}s, expected=${REWIND_TOTAL_DURATION.toFixed(3)}s)`)
	process.exit(1)
}

if (!values.output || dirname(outMp4) === outDir) {
	writeLastExport(outDir, {
		filename: outName,
		quality,
		fingerprint: editorFingerprint,
		exportedAt: Date.now()
	})
}
console.log(`Done! Saved ${outMp4}`)
