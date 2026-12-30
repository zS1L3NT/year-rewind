import { RAPID_BEATS } from "./rewindTiming"
import type { BurstCard, BurstPatternId, BurstPlacement, BurstSection, Frame, FrameItem, LibraryItem, NormalizedBurst } from "./types"
import { clamp, mediaSrc, microSrc, round3 } from "./utils"

export const BURST_MAIN_TARGET = RAPID_BEATS.length
export const BURST_CLOSING_TARGET = 4

/** Native 1080×1920 burst card dimensions in src/<year>/index.html */
export const BURST_CARD_W = 580
export const BURST_CARD_H = 760
// Image area inside the card's padding and border at the composition's native resolution.
export const BURST_ASPECT = 560 / 740
export const CLOSING_ASPECT = 932 / 1220
export const STAGE_W = 1080
export const STAGE_H = 1920

export const CLOSING_POSES = [
	{ scale: 0.72, rotation: -6.5 },
	{ scale: 0.81, rotation: 5.2 },
	{ scale: 0.9, rotation: -3.4 },
	{ scale: 1.0, rotation: 1.8 }
] as const

export interface BurstPatternDef {
	id: BurstPatternId
	label: string
	description: string
	spots: BurstPlacement[]
}

const fromPx = (px: number, py: number, r: number, scale = 1): BurstPlacement => ({
	x: round3((px + BURST_CARD_W / 2) / STAGE_W),
	y: round3((py + BURST_CARD_H / 2) / STAGE_H),
	r,
	scale
})

const CLASSIC_SPOTS: BurstPlacement[] = [
	fromPx(-40, -30, -5), fromPx(540, -20, 6),
	fromPx(-30, 1180, 5), fromPx(530, 1160, -6),
	fromPx(250, 580, 2), fromPx(-50, 560, -7),
	fromPx(550, 590, 5), fromPx(240, -40, -3),
	fromPx(260, 1200, 4), fromPx(40, 260, 6),
	fromPx(480, 290, -5), fromPx(30, 900, -6),
	fromPx(470, 880, 5), fromPx(250, 310, -2),
	fromPx(250, 860, 3), fromPx(-20, 60, 4),
	fromPx(510, 90, -4), fromPx(-20, 1080, -5),
	fromPx(510, 1060, 6), fromPx(160, 470, -4),
	fromPx(360, 500, 4), fromPx(120, 740, 5),
	fromPx(390, 720, -5), fromPx(250, 580, 0)
]

const buildSpiralSpots = (outward: boolean): BurstPlacement[] =>
	Array.from({ length: BURST_MAIN_TARGET }, (_, i) => {
		const t = i / (BURST_MAIN_TARGET - 1)
		const rad = outward ? 0.04 + 0.34 * t : 0.36 * (1 - t)
		const angle = -Math.PI * 0.72 + t * Math.PI * 4.25
		const x = round3(clamp(0.5 + Math.cos(angle) * rad * 0.92, 0.18, 0.82))
		const y = round3(clamp(0.5 + Math.sin(angle) * rad * 0.95, 0.16, 0.84))
		const r = Math.round(((i % 2 === 0 ? -1 : 1) * (3 + ((i * 3) % 5))) * (outward ? 0.6 + 0.5 * t : 1.1 - 0.8 * t))
		return { x, y, r, scale: 1 }
	})

const CORNERS_FIRST_SPOTS: BurstPlacement[] = [
	// 4 corners
	{ x: 0.22, y: 0.17, r: -6, scale: 1 },
	{ x: 0.78, y: 0.17, r: 6, scale: 1 },
	{ x: 0.22, y: 0.83, r: 5, scale: 1 },
	{ x: 0.78, y: 0.83, r: -6, scale: 1 },
	// 4 edge midpoints
	{ x: 0.5, y: 0.16, r: -3, scale: 1 },
	{ x: 0.81, y: 0.5, r: 6, scale: 1 },
	{ x: 0.5, y: 0.84, r: 4, scale: 1 },
	{ x: 0.19, y: 0.5, r: -6, scale: 1 },
	// 4 upper/lower flanks
	{ x: 0.26, y: 0.34, r: 5, scale: 1 },
	{ x: 0.74, y: 0.34, r: -5, scale: 1 },
	{ x: 0.26, y: 0.66, r: -5, scale: 1 },
	{ x: 0.74, y: 0.66, r: 5, scale: 1 },
	// 4 outer repeat accents
	{ x: 0.24, y: 0.22, r: 4, scale: 1 },
	{ x: 0.76, y: 0.22, r: -4, scale: 1 },
	{ x: 0.24, y: 0.78, r: -4, scale: 1 },
	{ x: 0.76, y: 0.78, r: 4, scale: 1 },
	// 4 inner ring
	{ x: 0.5, y: 0.32, r: -2, scale: 1 },
	{ x: 0.5, y: 0.68, r: 3, scale: 1 },
	{ x: 0.36, y: 0.48, r: -4, scale: 1 },
	{ x: 0.64, y: 0.52, r: 4, scale: 1 },
	// 4 center crescendo
	{ x: 0.42, y: 0.42, r: -5, scale: 1 },
	{ x: 0.58, y: 0.42, r: 5, scale: 1 },
	{ x: 0.44, y: 0.58, r: 3, scale: 1 },
	{ x: 0.5, y: 0.5, r: 0, scale: 1 }
]

const CASCADE_SPOTS: BurstPlacement[] = Array.from({ length: BURST_MAIN_TARGET }, (_, i) => {
	const row = Math.floor(i / 4)
	const passRow = row % 6
	const col = i % 4
	const dirCol = row % 2 === 0 ? col : 3 - col
	const xs = [0.22, 0.41, 0.59, 0.78]
	const y = round3(0.16 + (passRow / 5) * 0.68 + (col % 2 === 0 ? -0.015 : 0.015))
	const r = (i % 2 === 0 ? -1 : 1) * (3 + (passRow % 3) * 2)
	return { x: xs[dirCol], y, r, scale: 1 }
})

const GRID_SWEEP_SPOTS: BurstPlacement[] = Array.from({ length: BURST_MAIN_TARGET }, (_, i) => {
	const pass = Math.floor(i / 12)
	const idx = i % 12
	const row = Math.floor(idx / 3)
	const col = idx % 3
	const baseX = [0.23, 0.5, 0.77][col]
	const baseY = [0.18, 0.39, 0.61, 0.82][row]
	const offsetX = pass === 0 ? -0.012 : 0.016
	const offsetY = pass === 0 ? -0.01 : 0.014
	const r = pass === 0 ? (idx % 2 === 0 ? -3 : 3) : (idx % 2 === 0 ? 4 : -4)
	return { x: round3(clamp(baseX + offsetX, 0.18, 0.82)), y: round3(clamp(baseY + offsetY, 0.16, 0.84)), r, scale: 1 }
})

const DIAGONAL_SPOTS: BurstPlacement[] = [
	{ x: 0.22, y: 0.16, r: -6, scale: 1 },
	{ x: 0.48, y: 0.17, r: 4, scale: 1 },
	{ x: 0.22, y: 0.34, r: 5, scale: 1 },
	{ x: 0.76, y: 0.18, r: -5, scale: 1 },
	{ x: 0.48, y: 0.35, r: -4, scale: 1 },
	{ x: 0.22, y: 0.52, r: -6, scale: 1 },
	{ x: 0.78, y: 0.35, r: 6, scale: 1 },
	{ x: 0.5, y: 0.5, r: 3, scale: 1 },
	{ x: 0.22, y: 0.68, r: 5, scale: 1 },
	{ x: 0.78, y: 0.52, r: -5, scale: 1 },
	{ x: 0.5, y: 0.67, r: -3, scale: 1 },
	{ x: 0.24, y: 0.83, r: -5, scale: 1 },
	{ x: 0.78, y: 0.68, r: 5, scale: 1 },
	{ x: 0.5, y: 0.83, r: 4, scale: 1 },
	{ x: 0.76, y: 0.83, r: -6, scale: 1 },
	// Second diagonal sweep (top-right -> bottom-left)
	{ x: 0.74, y: 0.22, r: 5, scale: 1 },
	{ x: 0.52, y: 0.26, r: -4, scale: 1 },
	{ x: 0.72, y: 0.44, r: -5, scale: 1 },
	{ x: 0.3, y: 0.26, r: 4, scale: 1 },
	{ x: 0.52, y: 0.44, r: 3, scale: 1 },
	{ x: 0.3, y: 0.46, r: -4, scale: 1 },
	{ x: 0.66, y: 0.62, r: 4, scale: 1 },
	{ x: 0.36, y: 0.64, r: 5, scale: 1 },
	{ x: 0.5, y: 0.5, r: 0, scale: 1 }
]

const CENTER_FAN_SPOTS: BurstPlacement[] = Array.from({ length: BURST_MAIN_TARGET }, (_, i) => {
	const ring = i < 6 ? 0 : i < 14 ? 1 : 2
	const ringIdx = ring === 0 ? i : ring === 1 ? i - 6 : i - 14
	const ringCount = ring === 0 ? 6 : ring === 1 ? 8 : 10
	const angle = -Math.PI / 2 + (ringIdx / ringCount) * Math.PI * 2 + ring * 0.35
	const rx = ring === 0 ? 0.14 : ring === 1 ? 0.25 : 0.31
	const ry = ring === 0 ? 0.14 : ring === 1 ? 0.25 : 0.33
	const x = i === BURST_MAIN_TARGET - 1 ? 0.5 : round3(clamp(0.5 + Math.cos(angle) * rx, 0.18, 0.82))
	const y = i === BURST_MAIN_TARGET - 1 ? 0.5 : round3(clamp(0.5 + Math.sin(angle) * ry, 0.16, 0.84))
	const r = i === BURST_MAIN_TARGET - 1 ? 0 : Math.round(Math.cos(angle) * 9 + (i % 2 === 0 ? -3 : 3))
	return { x, y, r, scale: 1 }
})

// Seeded deterministic PRNG (Mulberry32) so Organizer UI, live preview, and MP4 export produce identical random layouts.
const mulberry32 = (seed: number) => {
	let a = (seed >>> 0) || 1
	return () => {
		a = (a + 0x6d2b79f5) >>> 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

const CARD_W_NORM = BURST_CARD_W / STAGE_W
const CARD_H_NORM = BURST_CARD_H / STAGE_H

/**
 * Generates randomized placements that keep the canvas full while slightly biasing toward the centre.
 * Uses recency-decayed, center-weighted cell coverage so outer border columns never starve the middle
 * over long bursts (e.g. 112 cards), and pre-seeds locked placements so auto cards fill around them.
 */
export const buildCoverageRandomSpots = (
	seed = 1,
	lockedPlacements?: (BurstPlacement | undefined)[]
): BurstPlacement[] => {
	const rand = mulberry32(seed * 2654435761)
	const cols = 12
	const rows = 20
	const totalCells = cols * rows
	const cov = new Float32Array(totalCells)
	const seen = new Uint8Array(totalCells)
	const cellWeight = new Float32Array(totalCells)

	for (let r = 0; r < rows; r++) {
		const py = (r + 0.5) / rows
		for (let c = 0; c < cols; c++) {
			const px = (c + 0.5) / cols
			const dx = (px - 0.5) / 0.28
			const dy = (py - 0.5) / 0.36
			// Favor the central spine so left/right cards drifting outward never part into a vertical center gap.
			cellWeight[r * cols + c] = 0.52 + 1.1 * Math.exp(-(dx * dx + dy * dy))
		}
	}

	const markCard = (x: number, y: number, scale = 1) => {
		// Mark the card's core (35%) rather than full width so left/right edge cards don't starve the center spine.
		const hw = (CARD_W_NORM * scale) * 0.35
		const hh = (CARD_H_NORM * scale) * 0.35
		for (let r = 0; r < rows; r++) {
			const py = (r + 0.5) / rows
			if (py < y - hh || py > y + hh) continue
			for (let c = 0; c < cols; c++) {
				const px = (c + 0.5) / cols
				if (px >= x - hw && px <= x + hw) {
					const idx = r * cols + c
					cov[idx] += 1
					seen[idx] = 1
				}
			}
		}
	}

	const result: BurstPlacement[] = new Array(BURST_MAIN_TARGET)
	const placedCenters: { x: number; y: number }[] = []

	// Pre-mark any manually placed cards so randomized cards fill the remaining unchosen spots first.
	for (let i = 0; i < BURST_MAIN_TARGET; i++) {
		const locked = lockedPlacements?.[i]
		if (locked) {
			const clamped = clampBurstPlacement(locked)
			result[i] = clamped
			placedCenters.push({ x: clamped.x, y: clamped.y })
			markCard(clamped.x, clamped.y, clamped.scale ?? 1)
		}
	}

	let prevTilt = 0
	for (let i = 0; i < BURST_MAIN_TARGET; i++) {
		if (result[i]) {
			prevTilt = result[i].r
			continue
		}

		// Decay prior coverage so long bursts judge what is currently on top rather than cards buried 80 beats ago.
		for (let k = 0; k < totalCells; k++) cov[k] *= 0.86

		let bestX = 0.5
		let bestY = 0.5
		let bestScore = -Infinity

		// Mitchell's best-candidate sampling biased toward freshly uncovered & central cells, separated from recent beats
		const candidates = 40
		for (let s = 0; s < candidates; s++) {
			// Center-biased blend keeps cards overlapping the middle spine while still covering the outer edges.
			const uX = 0.5 * rand() + 0.5 * ((rand() + rand()) * 0.5)
			const uY = 0.5 * rand() + 0.5 * ((rand() + rand()) * 0.5)
			const cx = 0.19 + uX * 0.62
			const cy = 0.16 + uY * 0.68
			const hw = CARD_W_NORM * 0.35
			const hh = CARD_H_NORM * 0.35

			let gain = 0
			for (let r = 0; r < rows; r++) {
				const py = (r + 0.5) / rows
				if (py < cy - hh || py > cy + hh) continue
				for (let c = 0; c < cols; c++) {
					const px = (c + 0.5) / cols
					if (px < cx - hw || px > cx + hw) continue
					const idx = r * cols + c
					const w = cellWeight[idx]
					if (!seen[idx]) {
						gain += 4.2 * w
					} else {
						gain += (1.8 / (1 + cov[idx] * 1.4)) * w
					}
				}
			}

			// Centre affinity keeps the middle continuously filled without exposing the left/right edges.
			const centerDist = Math.hypot((cx - 0.5) * 1.25, cy - 0.5)
			const centerPenalty = centerDist * 7.2

			// Separation from the last 3 placed cards so consecutive beats visibly spread across the frame
			let recentPenalty = 0
			const recentStart = Math.max(0, placedCenters.length - 3)
			for (let p = recentStart; p < placedCenters.length; p++) {
				const dist = Math.hypot(cx - placedCenters[p].x, (cy - placedCenters[p].y) * 1.3)
				if (dist < 0.28) recentPenalty += (0.28 - dist) * 32
			}

			const score = gain - centerPenalty - recentPenalty + rand() * 2.8
			if (score > bestScore) {
				bestScore = score
				bestX = cx
				bestY = cy
			}
		}

		// Alternate tilt direction gently so consecutive cards feel lively
		const dir = prevTilt >= 0 ? -1 : 1
		const mag = 2 + Math.floor(rand() * 7)
		const r = dir * mag
		prevTilt = r

		const spot: BurstPlacement = { x: round3(bestX), y: round3(bestY), r, scale: 1 }
		result[i] = spot
		placedCenters.push({ x: spot.x, y: spot.y })
		markCard(spot.x, spot.y, 1)
	}

	return result
}

export const BURST_PATTERNS: BurstPatternDef[] = [
	{ id: "classic", label: "Classic Scatter", description: "Balanced full-frame burst across corners, edges, and center", spots: CLASSIC_SPOTS },
	{ id: "random", label: "Random Fill", description: "Randomized placements that actively seek uncovered spots across the frame", spots: buildCoverageRandomSpots(1) },
	{ id: "spiral-in", label: "Spiral In", description: "Starts around the outer rim and spirals inward to dead center", spots: buildSpiralSpots(false) },
	{ id: "spiral-out", label: "Spiral Out", description: "Explodes outward from the center in a spinning collage", spots: buildSpiralSpots(true) },
	{ id: "corners-first", label: "Corners First", description: "Locks all 4 corners first, then edges, then builds to center", spots: CORNERS_FIRST_SPOTS },
	{ id: "cascade", label: "Top Cascade", description: "Rains down top-to-bottom in staggered alternating rows", spots: CASCADE_SPOTS },
	{ id: "grid-sweep", label: "Photo Wall", description: "Two clean passes over a structured 3×4 editorial grid", spots: GRID_SWEEP_SPOTS },
	{ id: "diagonal", label: "Diagonal Wave", description: "Sweeps diagonally across the frame in alternating passes", spots: DIAGONAL_SPOTS },
	{ id: "center-fan", label: "Center Fan", description: "Radiates around 2026 in expanding polaroid rings", spots: CENTER_FAN_SPOTS }
]

const PATTERN_BY_ID = new Map(BURST_PATTERNS.map(p => [p.id, p]))

export const getBurstPattern = (id?: BurstPatternId, seed?: number): BurstPatternDef => {
	if (id === "random") {
		const base = PATTERN_BY_ID.get("random")!
		return seed !== undefined && seed !== 1 ? { ...base, spots: buildCoverageRandomSpots(seed) } : base
	}
	return (id && PATTERN_BY_ID.get(id)) || BURST_PATTERNS[0]
}

export const clampBurstPlacement = (p: BurstPlacement): BurstPlacement => ({
	x: round3(clamp(p.x, 0.08, 0.92)),
	y: round3(clamp(p.y, 0.08, 0.92)),
	r: Math.round(clamp(p.r, -35, 35) * 10) / 10,
	scale: p.scale !== undefined ? round3(clamp(p.scale, 0.55, 1.4)) : 1
})

/** Resolves all 24 burst card placements at once (aware of `patternSeed` and custom per-card placements for `random`). */
export const resolveAllBurstPlacements = (burst: NormalizedBurst): BurstPlacement[] => {
	const locked = Array.from({ length: BURST_MAIN_TARGET }, (_, i) => (i < burst.frames.length ? burst.frames[i].placement : undefined))
	if (burst.pattern === "random") {
		return buildCoverageRandomSpots(burst.patternSeed ?? 1, locked)
	}
	const spots = getBurstPattern(burst.pattern, burst.patternSeed).spots
	return Array.from({ length: BURST_MAIN_TARGET }, (_, i) => {
		const custom = locked[i]
		const base = spots[i % spots.length]
		if (!custom) return { x: base.x, y: base.y, r: base.r, scale: base.scale ?? 1 }
		return clampBurstPlacement({ x: custom.x, y: custom.y, r: custom.r, scale: custom.scale ?? base.scale ?? 1 })
	})
}

export const resolveBurstPlacement = (
	patternId: BurstPatternId | undefined,
	idx: number,
	custom?: BurstPlacement,
	patternSeed?: number
): BurstPlacement => {
	const spots = getBurstPattern(patternId, patternSeed).spots
	const base = spots[idx % spots.length]
	if (!custom) return { x: base.x, y: base.y, r: base.r, scale: base.scale ?? 1 }
	return clampBurstPlacement({
		x: custom.x,
		y: custom.y,
		r: custom.r,
		scale: custom.scale ?? base.scale ?? 1
	})
}

/**
 * Normalizes either the legacy flat `burst.items` or the structured `burst.frames` + `burst.closing`
 * into a unified `{ notes, pattern, patternSeed, frames, closing }` shape without losing any per-item fields.
 */
export const normalizeBurst = (burst?: BurstSection): NormalizedBurst => {
	const notes = burst?.notes ?? ""
	const pattern: BurstPatternId = burst?.pattern && PATTERN_BY_ID.has(burst.pattern) ? burst.pattern : "classic"
	const patternSeed = typeof burst?.patternSeed === "number" && Number.isFinite(burst.patternSeed) ? burst.patternSeed : undefined

	if (Array.isArray(burst?.frames) || Array.isArray(burst?.closing)) {
		return {
			notes,
			pattern,
			...(patternSeed !== undefined ? { patternSeed } : {}),
			frames: (burst?.frames ?? []).map(c => ({
				items: c.items ?? [],
				...(c.layout ? { layout: c.layout } : {}),
				...(c.placement ? { placement: c.placement } : {}),
				...(c.done ? { done: true } : {})
			})),
			closing: (burst?.closing ?? []).map(c => ({
				items: c.items ?? [],
				...(c.layout ? { layout: c.layout } : {}),
				...(c.done ? { done: true } : {})
			}))
		}
	}

	const legacy = burst?.items ?? []
	if (legacy.length > BURST_CLOSING_TARGET) {
		const splitAt = legacy.length - BURST_CLOSING_TARGET
		return {
			notes,
			pattern,
			...(patternSeed !== undefined ? { patternSeed } : {}),
			frames: legacy.slice(0, splitAt).map(item => ({ items: [item] })),
			closing: legacy.slice(splitAt).map(item => ({ items: [item] }))
		}
	}

	return {
		notes,
		pattern,
		...(patternSeed !== undefined ? { patternSeed } : {}),
		frames: legacy.map(item => ({ items: [item] })),
		closing: []
	}
}

/** Sorts burst cards chronologically by the earliest item date in each card (preserving relative order on ties). */
export const sortBurstCardsByDate = (cards: BurstCard[], byId: Map<string, LibraryItem>): BurstCard[] => {
	const cardKey = (card: BurstCard) => {
		let bestDate = ""
		let bestFile = ""
		for (const x of card.items) {
			const m = byId.get(x.id)
			if (!m) continue
			if (!bestDate || m.date < bestDate) {
				bestDate = m.date
				bestFile = m.filename
			}
		}
		return { date: bestDate || "9999-12-31T23:59:59.999Z", file: bestFile }
	}
	return [...cards].sort((a, b) => {
		const ka = cardKey(a)
		const kb = cardKey(b)
		return ka.date.localeCompare(kb.date) || ka.file.localeCompare(kb.file)
	})
}

/** Flat list of every FrameItem placed across both main burst and closing stack. */
export const allBurstItems = (burst?: BurstSection): FrameItem[] => {
	const norm = normalizeBurst(burst)
	return [...norm.frames.flatMap(c => c.items), ...norm.closing.flatMap(c => c.items)]
}

const burstFrameCache = new WeakMap<BurstCard, Frame>()

/** Adapts a BurstCard to the Frame shape (cached by card identity so React.memo(FrameCanvas) stays warm). */
export const burstCardAsFrame = (card: BurstCard): Frame => {
	const cached = burstFrameCache.get(card)
	if (cached && cached.items === card.items && cached.layout === card.layout) return cached
	const next: Frame = { title: "", notes: "", items: card.items, layout: card.layout }
	burstFrameCache.set(card, next)
	return next
}

/** Image URL for a still item in the Organizer UI: full-res when main subject (`highRes`), low-res thumbnail otherwise. */
export const burstStillUrl = (item: LibraryItem, entry: FrameItem, highRes = false): string => {
	if (entry.stillTime !== undefined && (item.proxy || item.motion)) {
		const size = highRes ? 1600 : 320
		return `/api/still/${encodeURIComponent(item.id)}?t=${entry.stillTime.toFixed(3)}&size=${size}`
	}
	return highRes ? mediaSrc(item.view) : microSrc(item.thumb)
}
