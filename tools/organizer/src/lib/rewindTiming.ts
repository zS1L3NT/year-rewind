import type { Frame, LibraryItem } from "./types"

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

export interface ClipTimingInfo {
	slotIdx: number
	id: string
	rawDur: number
	speed: number
	effectiveDur: number
	finalBeatSpeed: number
}

export const MAX_CONSISTENT_CLIP_DUR = 1.0

export interface FrameTimingAnalysis {
	beat: BeatWindow
	clips: ClipTimingInfo[]
	maxEffectiveDur: number
	minEffectiveDur: number
	targetDur: number
	frameFitScale: number
	hasLengthConflict: boolean
}

/**
 * Computes how a frame's moving clips fit into its real beat duration (~0.37s).
 * - Each clip's effective duration before frame-fit is `rawDur / speed`.
 * - `targetDur` is `min(1.0s, shortest effective duration)` for consistent <= 1s pacing.
 * - The full frame speeds up uniformly by `frameFitScale = maxEffectiveDur / beat.duration`
 *   so if all clips are <= 1.0s, the whole frame plays cleanly inside the 0.37s beat.
 * - Flags `hasLengthConflict` when 2+ moving clips differ in effective duration by > 0.15s.
 */
export const analyzeFrameTiming = (frame: Frame, byId: Map<string, LibraryItem>, frameIdx: number): FrameTimingAnalysis => {
	const beat = beatWindowForFrame(frameIdx)
	const shown = frame.items.filter(x => byId.has(x.id))
	const rawClips = shown
		.map((x, slotIdx) => {
			const m = byId.get(x.id)
			if (!m?.proxy || x.still) return null
			const start = x.trim?.start ?? 0
			const end = x.trim?.end ?? m.duration ?? 0
			const rawDur = Math.max(0.1, end - start)
			const speed = x.speed && x.speed > 0 ? x.speed : 1
			const effectiveDur = rawDur / speed
			return { slotIdx, id: x.id, rawDur, speed, effectiveDur }
		})
		.filter((c): c is NonNullable<typeof c> => Boolean(c))

	const maxEffectiveDur = rawClips.length ? Math.max(...rawClips.map(c => c.effectiveDur)) : 0
	const minEffectiveDur = rawClips.length ? Math.min(...rawClips.map(c => c.effectiveDur)) : 0
	const targetDur = rawClips.length ? Math.min(MAX_CONSISTENT_CLIP_DUR, minEffectiveDur) : 0
	const frameFitScale = beat.inTarget && beat.duration > 0 && maxEffectiveDur > beat.duration ? maxEffectiveDur / beat.duration : 1
	const hasLengthConflict = rawClips.length >= 2 && maxEffectiveDur - minEffectiveDur > 0.15

	const clips: ClipTimingInfo[] = rawClips.map(c => ({
		...c,
		finalBeatSpeed: Math.max(0.25, Math.min(16, c.speed * frameFitScale))
	}))

	return { beat, clips, maxEffectiveDur, minEffectiveDur, targetDur, frameFitScale, hasLengthConflict }
}

/**
 * Best target duration for an individual clip: 1.0s or the shortest moving clip in the frame,
 * using this clip's untrimmed-speed (`rawDur`) so a previously over-sped clip can still return to the true target.
 */
export const clipBestTargetDuration = (timing: FrameTimingAnalysis, slotIdx: number): number => {
	if (!timing.clips.length) return MAX_CONSISTENT_CLIP_DUR
	const candidates = timing.clips.map(c => (c.slotIdx === slotIdx ? c.rawDur : c.effectiveDur))
	return Math.min(MAX_CONSISTENT_CLIP_DUR, ...candidates)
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
