import type { Frame, FrameItem, LibraryItem } from "./types"
import { round2 } from "./utils"

// Exact 109 cut timestamps from src/2026/index.html ("Everything Goes On" — Porter Robinson, 157 BPM, 40.20s):
// Beat 1 (2.620s) = vocal onset of "SAID" (Frame 1 zooms in), Beats 2..81 (3.233s..33.400s) = 80 main drum beats.
export const MAIN_BEATS = [
	2.62,
	3.233, 3.6, 4.0, 4.367, 4.767, 5.133, 5.5, 5.867, 6.233, 6.633,
	7.0, 7.4, 7.8, 8.167, 8.567, 8.967, 9.333, 9.7, 10.067, 10.467,
	10.867, 11.233, 11.6, 11.967, 12.367, 12.767, 13.133, 13.5, 13.9, 14.267,
	14.667, 15.033, 15.433, 15.8, 16.167, 16.567, 16.933, 17.333, 17.7, 18.1,
	18.467, 18.867, 19.233, 19.633, 20.033, 20.4, 20.767, 21.167, 21.533, 21.933,
	22.3, 22.7, 23.1, 23.467, 23.833, 24.233, 24.6, 24.967, 25.367, 25.733,
	26.133, 26.5, 26.867, 27.267, 27.667, 28.033, 28.433, 28.8, 29.2, 29.567,
	29.933, 30.333, 30.7, 31.067, 31.467, 31.867, 32.233, 32.6, 33.0, 33.4
] as const

export const RAPID_BEATS = [
	33.8, 33.967, 34.167, 34.333, 34.533, 34.7, 34.9, 35.1,
	35.267, 35.5, 35.667, 35.867, 36.067, 36.233, 36.433, 36.633,
	36.833, 37.033, 37.2, 37.4, 37.6, 37.767, 37.967, 38.167
] as const

export const OUTRO_BEATS = [38.367, 38.767, 39.167, 39.533] as const
export const REWIND_TOTAL_DURATION = 40.2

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
const frameTimesIn = (item: LibraryItem, from: number, to: number): number[] => {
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
}

const isEven = (images: number, beatFrames: number) =>
	images <= beatFrames ? beatFrames % images === 0 : images % beatFrames === 0

/**
 * How a trimmed clip plays in its beat. The export spreads the trim's images evenly over the beat's 60fps video frames,
 * ignoring the phone's timestamps (Live Photos record at an uneven rate), so the image count decides whether it plays
 * smoothly. `finalBeatSpeed` (trim length / beat) only drives the organizer's browser preview.
 */
export const clipBeatTiming = (item: LibraryItem, trim: FrameItem["trim"], beat: BeatWindow) => {
	const start = trim?.start ?? 0
	const end = trim?.end ?? item.duration ?? 0
	const rawDur = Math.max(0.1, end - start)
	if (!beat.inTarget) return { rawDur, finalBeatSpeed: 1, cadence: undefined }
	const images = frameTimesIn(item, start, end).length
	const beatFrames = Math.round(beat.duration * RENDER_FPS)
	return {
		rawDur,
		finalBeatSpeed: Math.max(0.25, Math.min(16, rawDur / beat.duration)),
		cadence: images ? { images, beatFrames, clean: isEven(images, beatFrames) } : undefined
	}
}

/** The cadence in plain words, e.g. "12 images, each shown for 2 frames" */
export const describeCadence = (c?: Cadence) => {
	if (!c) return "frame times unknown"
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
			if (!m?.proxy || x.still) return null
			return { slotIdx, id: x.id, ...clipBeatTiming(m, x.trim, beat) }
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
	const start = Date.UTC(d.getUTCFullYear(), 0, 1)
	const end = Date.UTC(d.getUTCFullYear() + 1, 0, 1)
	const current = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
	const yearProgress = Number.isNaN(d.getTime()) ? 0 : Math.max(0, Math.min(1, (current - start) / (end - start - 86400000)))
	return { dateLabel, yearProgress }
}
