import type { Frame, FrameItem, LibraryItem } from "./types"
import { round2 } from "./utils"

// EXPERIMENT: "Unknown Planet" — IU, song 2:18.900 (just before "적어낼 순 없겠지요") to 2 beats past the last closing frame cut into src/2026/assets/audio.mp3.
// Must match section 1 of src/2026/index.html. Times are written in song seconds and shifted to video time.
// Starts in the breath before 적, so the whole phrase "적어낼 순 없겠지요" is heard
const SONG_START = 138.9
const at = (songTime: number) => Math.round((songTime - SONG_START) * 1000) / 1000

// The band plays to an exact 94.000 BPM click: beat n sits at 2:23.4371 + n * 60/94 seconds (fitted to 100 crisp
// drum transients above 2kHz, residual 0.37ms, no drift), so every cut uses the grid instead of snapping to onsets.
const beat = (n: number) => at(143.4371 + (n * 60) / 94)

// Frame 1 = the crash into the next line (zooms in), Frames 2..85 = beats 1..84.
export const MAIN_BEATS = [at(143.13), ...Array.from({ length: 84 }, (_, n) => beat(n + 1))]

// Frames 113..116 (the 4 closing frames) land one per beat on beats 113..116, starting on the big stop hit at
// 3:35.56; the last one holds for 2 beats, then the video ends.
const closing = (i: number) => beat(113 + i)
export const OUTRO_BEATS = [0, 1, 2, 3].map(closing)
export const REWIND_TOTAL_DURATION = closing(5)

// The band re-enters on beat 85: burst shots 1..112 at 4 per beat, up to the closing frames on beat 113.
export const RAPID_BEATS = Array.from({ length: 112 }, (_, q) => beat(85 + q / 4))

// The composition and the exported clips both render at 60fps (index.html data-fps, export-video.ts -r 60).
export const RENDER_FPS = 60

export interface BeatWindow {
	beatNumber: number
	start: number
	end: number
	duration: number
	inTarget: boolean
}

export const beatWindowForFrame = (frameIdx: number): BeatWindow => {
	if (frameIdx < 0 || frameIdx >= MAIN_BEATS.length) {
		return { beatNumber: frameIdx + 1, start: 0, end: 0, duration: 0, inTarget: false }
	}
	const start = MAIN_BEATS[frameIdx]
	const end = frameIdx === MAIN_BEATS.length - 1 ? RAPID_BEATS[0] : MAIN_BEATS[frameIdx + 1]
	return {
		beatNumber: frameIdx + 1,
		start,
		end,
		duration: end - start,
		inTarget: true
	}
}

export const frameIndexAtSongTime = (t: number): { section: "intro" | "main" | "burst" | "outro"; index: number } => {
	if (t < MAIN_BEATS[0]) return { section: "intro", index: 0 }
	if (t < RAPID_BEATS[0]) {
		let idx = 0
		for (let i = MAIN_BEATS.length - 1; i >= 0; i--) {
			if (t >= MAIN_BEATS[i]) {
				idx = i
				break
			}
		}
		return { section: "main", index: idx }
	}
	if (t < OUTRO_BEATS[0]) {
		let idx = 0
		for (let i = RAPID_BEATS.length - 1; i >= 0; i--) {
			if (t >= RAPID_BEATS[i]) {
				idx = i
				break
			}
		}
		return { section: "burst", index: idx }
	}
	let idx = 0
	for (let i = OUTRO_BEATS.length - 1; i >= 0; i--) {
		if (t >= OUTRO_BEATS[i]) {
			idx = i
			break
		}
	}
	return { section: "outro", index: idx }
}

/** Timestamps of the clip's frames in [from, to): exact for clips with `frameTimes`, else from the constant `fps` */
export const frameTimesIn = (item: LibraryItem, from: number, to: number): number[] => {
	// Same edges as ffmpeg's -ss and trim: a frame exactly at the start is kept, one exactly at the end is not.
	if (item.frameTimes) return item.frameTimes.filter(t => t > from - 0.0005 && t < to - 0.0005)
	if (!item.fps) return []
	const times: number[] = []
	for (let i = Math.floor((from - 0.0005) * item.fps) + 1; i / item.fps < to - 0.0005; i++) times.push(i / item.fps)
	return times
}

export interface Cadence {
	/** Frames of the clip inside the trim */
	images: number
	/** 60fps video frames in the beat */
	beatFrames: number
	/** Every image stays on screen equally long, or the same number of images is skipped between shown ones */
	clean: boolean
	/** The export synthesizes the missing images, so every video frame of the beat gets its own image */
	interpolated?: boolean
}

/** Interpolation is offered while a trim has at least 2 images and fewer than its beat has video frames */
export const canInterpolate = (c?: Cadence) => Boolean(c && c.images >= 2 && c.images < c.beatFrames)

const isEven = (images: number, beatFrames: number) =>
	images <= beatFrames ? beatFrames % images === 0 : images % beatFrames === 0

/**
 * How a trimmed clip plays in its beat. The export spreads the trim's images evenly over the beat's 60fps video frames,
 * ignoring the phone's timestamps (Live Photos record at an uneven rate), so the image count decides whether it plays
 * smoothly. `finalBeatSpeed` (trim length / beat) only drives the organizer's browser preview.
 */
export const clipBeatTiming = (item: LibraryItem, trim: FrameItem["trim"], beat: BeatWindow, interpolate?: boolean) => {
	const start = trim?.start ?? 0
	const end = trim?.end ?? item.duration ?? 0
	const rawDur = Math.max(0.1, end - start)
	if (!beat.inTarget) return { rawDur, finalBeatSpeed: 1, cadence: undefined }
	const images = frameTimesIn(item, start, end).length
	const beatFrames = Math.round(beat.duration * RENDER_FPS)
	const interpolated = Boolean(interpolate && images >= 2 && images < beatFrames)
	return {
		rawDur,
		finalBeatSpeed: Math.max(0.25, Math.min(16, rawDur / beat.duration)),
		cadence: images ? { images, beatFrames, clean: interpolated || isEven(images, beatFrames), interpolated } : undefined
	}
}

/** The cadence in plain words, e.g. "12 images, each shown for 2 frames" */
export const describeCadence = (c?: Cadence) => {
	if (!c) return "frame times unknown"
	if (c.interpolated) return `${c.images} → ${c.beatFrames} images, interpolated`
	if (!c.clean) return `${c.images} images, stutters`
	if (c.images <= c.beatFrames) {
		const hold = c.beatFrames / c.images
		return `${c.images} images, ${hold === 1 ? "each shown once" : `each shown for ${hold} frames`}`
	}
	const step = c.images / c.beatFrames
	const suffix = step % 10 === 2 && step % 100 !== 12 ? "nd" : step % 10 === 3 && step % 100 !== 13 ? "rd" : step % 10 === 1 && step % 100 !== 11 ? "st" : "th"
	return `${c.images} images, every ${step}${suffix} shown`
}

/**
 * Trim lengths from `start` whose image count plays evenly in this beat (see `clipBeatTiming`). Each end sits halfway
 * between two frames, so rounding the trim to 0.01s never adds or drops one. They come from the beat's frame count,
 * so a new song or a frame moved to another beat changes them.
 */
export const evenTrims = (item: LibraryItem, start: number, beat: BeatWindow) => {
	const fullDur = item.duration ?? 0
	const beatFrames = Math.round(beat.duration * RENDER_FPS)
	const to = Math.min(fullDur, start + 16 * beat.duration + 0.1)
	const times = frameTimesIn(item, start, to)
	const trims: { images: number; length: number }[] = []
	for (let n = 2; n <= times.length; n++) {
		if (!isEven(n, beatFrames)) continue
		const end = n < times.length ? (times[n - 1] + times[n]) / 2 : to === fullDur ? fullDur : undefined
		if (end === undefined) continue
		const length = round2(end - start)
		if (length >= 0.2 && length / beat.duration <= 16) trims.push({ images: n, length })
	}
	return trims
}

/** Keeps the trim's start and changes its length, sliding back when the clip would run past the end of the file */
export const trimToDuration = (start: number, fullDur: number, dur: number) => {
	const s = Math.max(0, Math.min(start, fullDur - dur))
	return { start: round2(s), end: round2(Math.min(fullDur, s + dur)) }
}

export interface ClipTimingInfo {
	slotIdx: number
	id: string
	rawDur: number
	finalBeatSpeed: number
	/** Missing when the clip's frame times are unknown or the frame is past the song */
	cadence?: Cadence
}

export interface FrameTimingAnalysis {
	beat: BeatWindow
	clips: ClipTimingInfo[]
	/** A moving clip's images can't be spread evenly over its beat */
	hasJudder: boolean
}

/** How each moving clip of a frame plays inside the frame's beat (~0.37s); see `clipBeatTiming` */
export const analyzeFrameTiming = (frame: Frame, byId: Map<string, LibraryItem>, frameIdx: number): FrameTimingAnalysis => {
	const beat = beatWindowForFrame(frameIdx)
	const clips = frame.items
		.filter(x => byId.has(x.id))
		.map((x, slotIdx): ClipTimingInfo | null => {
			const m = byId.get(x.id)
			if ((!m?.proxy && !m?.motion) || x.still) return null
			return { slotIdx, id: x.id, ...clipBeatTiming(m, x.trim, beat, x.interpolate) }
		})
		.filter((c): c is ClipTimingInfo => Boolean(c))
	return { beat, clips, hasJudder: clips.some(c => c.cadence && !c.cadence.clean) }
}

export const frameDateMeta = (frame: Frame, byId: Map<string, LibraryItem>, fallbackIdx: number) => {
	const first = frame.items.map(x => byId.get(x.id)).find(Boolean)
	if (!first?.date) {
		return {
			dateLabel: "2026",
			yearProgress: Math.min(1, Math.max(0, fallbackIdx / Math.max(1, MAIN_BEATS.length - 1)))
		}
	}
	const d = new Date(first.date)
	const dateLabel = Number.isNaN(d.getTime())
		? "2026"
		: d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
	const start = Date.UTC(d.getFullYear(), 0, 1)
	const end = Date.UTC(d.getFullYear() + 1, 0, 1)
	const current = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
	const yearProgress = Number.isNaN(d.getTime()) ? 0 : Math.max(0, Math.min(1, (current - start) / (end - start - 86400000)))
	return { dateLabel, yearProgress }
}
