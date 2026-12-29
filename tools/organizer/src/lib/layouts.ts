import { clamp, round3 } from "./utils"
import type { BubbleConfig, Frame, FrameItem, LibraryItem } from "./types"

export interface LayoutPreset {
	kind: string
	label: string
}

export interface LayoutGroup {
	cells: number
	bubbles: number
	presets: LayoutPreset[]
}

export interface ParsedLayout {
	base: string
	cellCount: number
	bubbles: number
}

const orient = (m: LibraryItem) => {
	const r = m.width / m.height
	return r > 1.15 ? "H" : r < 0.88 ? "V" : "S"
}

export const BASE_PRESETS: Record<number, LayoutPreset[]> = {
	1: [{ kind: "full", label: "Full" }],
	2: [
		{ kind: "stack-2", label: "Stack" },
		{ kind: "cols-2", label: "Columns" }
	],
	3: [
		{ kind: "h-top", label: "Top + 2" },
		{ kind: "h-bottom", label: "2 + Bottom" },
		{ kind: "v-left", label: "Left + 2" },
		{ kind: "v-right", label: "2 + Right" },
		{ kind: "rows-3", label: "3 Rows" },
		{ kind: "cols-3", label: "3 Cols" },
		{ kind: "sandwich", label: "H / V / H" }
	],
	4: [
		{ kind: "grid-2x2", label: "2×2" },
		{ kind: "h-top-l", label: "Top + L" },
		{ kind: "h-top-r", label: "Top + R" },
		{ kind: "h-bottom-l", label: "L + Bottom" },
		{ kind: "rows-4", label: "4 Rows" }
	],
	5: [
		{ kind: "cols-3-2", label: "3 | 2" },
		{ kind: "cols-2-3", label: "2 | 3" },
		{ kind: "h-top-4", label: "Top + 2×2" },
		{ kind: "h-bottom-4", label: "2×2 + Btm" }
	],
	6: [
		{ kind: "grid-2x3", label: "2×3" },
		{ kind: "grid-3x2", label: "3×2" }
	]
}

export const MAX_BASE_CELLS = 6

export const baseCellCount = (base: string): number => {
	if (base === "full") return 1
	if (base === "stack-2" || base === "cols-2") return 2
	if (
		base === "rows-3" ||
		base === "cols-3" ||
		base === "sandwich" ||
		base === "h-top" ||
		base === "h-bottom" ||
		base === "v-left" ||
		base === "v-right"
	) {
		return 3
	}
	if (base === "grid-2x2" || base === "h-top-l" || base === "h-top-r" || base === "h-bottom-l" || base === "rows-4") return 4
	if (base === "cols-3-2" || base === "cols-2-3" || base === "h-top-4" || base === "h-bottom-4") return 5
	return 6
}

export const parseLayoutKind = (kind: string): ParsedLayout => {
	if (kind === "bubble") return { base: "full", cellCount: 1, bubbles: 1 }
	const legacy = /^bubbles-(\d+)$/.exec(kind)
	if (legacy) return { base: "full", cellCount: 1, bubbles: Number(legacy[1]) }
	const compound = /^(.+)\+(\d+)b$/.exec(kind)
	if (compound) {
		const base = compound[1]
		return { base, cellCount: baseCellCount(base), bubbles: Number(compound[2]) }
	}
	return { base: kind, cellCount: baseCellCount(kind), bubbles: 0 }
}

export const composeLayoutKind = (base: string, bubbles: number): string => {
	if (bubbles <= 0) return base
	if (base === "full") return bubbles === 1 ? "bubble" : `bubbles-${bubbles}`
	return `${base}+${bubbles}b`
}

export const bubbleCount = (kind: string): number => parseLayoutKind(kind).bubbles

export const isBubbleLayout = (kind: string) => bubbleCount(kind) > 0

export const bubbleIndexForSlot = (kind: string, slotIdx: number): number => {
	const { cellCount, bubbles } = parseLayoutKind(kind)
	if (bubbles <= 0 || slotIdx < cellCount || slotIdx >= cellCount + bubbles) return -1
	return slotIdx - cellCount
}

export const slotRole = (kind: string, slotIdx: number, cellPrefix = ""): string => {
	const { cellCount, bubbles } = parseLayoutKind(kind)
	if (slotIdx < cellCount) {
		if (cellCount === 1 && bubbles > 0) return "Main"
		return `${cellPrefix}${slotIdx + 1}`
	}
	if (slotIdx < cellCount + bubbles) return `B${slotIdx - cellCount + 1}`
	return `${cellPrefix}${slotIdx + 1}`
}

export const layoutGroupsForCount = (count: number): LayoutGroup[] => {
	if (count <= 1) return [{ cells: 1, bubbles: 0, presets: BASE_PRESETS[1] }]
	const maxCells = Math.min(count, MAX_BASE_CELLS)
	const groups: LayoutGroup[] = []
	for (let cells = maxCells; cells >= 1; cells--) {
		const bubbles = count - cells
		const presets = BASE_PRESETS[cells].map(p => ({
			kind: composeLayoutKind(p.kind, bubbles),
			label: cells === 1 && bubbles > 0 ? (bubbles === 1 ? "Bubble" : `${bubbles} Bubbles`) : p.label
		}))
		groups.push({ cells, bubbles, presets })
	}
	return groups
}

export const presetsForCount = (count: number): LayoutPreset[] => layoutGroupsForCount(count).flatMap(g => g.presets)

export const defaultBubbles = (kind: string): BubbleConfig[] => {
	const { base, bubbles: count } = parseLayoutKind(kind)
	if (count <= 0) return []
	if (count === 1) {
		if (base === "full") return [{ x: 0.72, y: 0.24, size: 0.38 }]
		return [{ x: 0.5, y: 0.5, size: 0.36 }]
	}
	if (count === 2) {
		return [
			{ x: 0.28, y: 0.22, size: base === "full" ? 0.4 : 0.34 },
			{ x: 0.72, y: 0.78, size: base === "full" ? 0.4 : 0.34 }
		]
	}
	if (count === 3) {
		return [
			{ x: 0.27, y: 0.22, size: 0.34 },
			{ x: 0.73, y: 0.5, size: 0.34 },
			{ x: 0.27, y: 0.78, size: 0.34 }
		]
	}
	if (count === 4) {
		return [
			{ x: 0.27, y: 0.22, size: 0.32 },
			{ x: 0.73, y: 0.22, size: 0.32 },
			{ x: 0.27, y: 0.78, size: 0.32 },
			{ x: 0.73, y: 0.78, size: 0.32 }
		]
	}
	if (count === 5) {
		return [
			{ x: 0.26, y: 0.2, size: 0.28 },
			{ x: 0.74, y: 0.2, size: 0.28 },
			{ x: 0.26, y: 0.5, size: 0.28 },
			{ x: 0.74, y: 0.5, size: 0.28 },
			{ x: 0.5, y: 0.8, size: 0.28 }
		]
	}
	const cols = count > 10 ? 3 : 2
	const rows = Math.ceil(count / cols)
	const size = cols === 3 ? 0.22 : count >= 8 ? 0.24 : 0.26
	const xs = cols === 3 ? [0.2, 0.5, 0.8] : [0.26, 0.74]
	return Array.from({ length: count }, (_, i) => {
		const row = Math.floor(i / cols)
		const col = i % cols
		const itemsInRow = row === rows - 1 ? count - row * cols : cols
		const x = itemsInRow === 1 ? 0.5 : itemsInRow === 2 && cols === 3 ? (col === 0 ? 0.33 : 0.67) : xs[col]
		const y = rows === 1 ? 0.5 : Math.round((0.16 + (0.68 * row) / (rows - 1)) * 100) / 100
		return { x, y, size }
	})
}

export const autoLayout = (items: FrameItem[], byId: Map<string, LibraryItem>) => {
	const list = items.map(x => byId.get(x.id)).filter((m): m is LibraryItem => Boolean(m))
	const n = list.length
	if (n <= 1) return "full"
	const shapes = list.map(orient)
	const hCount = shapes.filter(s => s === "H").length
	if (n === 2) return "stack-2"
	if (n === 3) {
		if (hCount === 3) return "rows-3"
		if (hCount === 2) return "sandwich"
		if (hCount === 1 && shapes[2] === "H") return "h-bottom"
		return "h-top"
	}
	if (n === 4) {
		if (hCount === 1) return shapes[3] === "H" ? "h-bottom-l" : "h-top-l"
		return "grid-2x2"
	}
	if (n === 5) return "cols-3-2"
	if (n === 6) return "grid-2x3"
	return composeLayoutKind("grid-2x3", n - 6)
}

export const resolveLayout = (frame: Frame, byId: Map<string, LibraryItem>) => {
	const count = frame.items.filter(x => byId.has(x.id)).length
	const groups = layoutGroupsForCount(count)
	const presets = groups.flatMap(g => g.presets)
	const saved = frame.layout?.kind
	const valid = Boolean(saved && presets.some(p => p.kind === saved))
	const kind = valid && saved ? saved : autoLayout(frame.items, byId)
	const { base, cellCount } = parseLayoutKind(kind)
	const defaults = defaultBubbles(kind)
	const bubbles = defaults.map((d, i) => ({ ...d, ...(frame.layout?.bubbles?.[i] ?? {}) }))
	return { kind, base, cellCount, bubbles, isAuto: !valid, presets, groups }
}

export const layoutCapacity = (kind: string) => {
	const { cellCount, bubbles } = parseLayoutKind(kind)
	return cellCount + bubbles
}

/**
 * Exact 1:1 pan overflow in CSS pixels for an `object-fit: cover` media element inside a container,
 * taking optional zoom (`scale >= 1`) into account.
 *
 * When `object-position` is `px * 100% py * 100%` and transform is `scale(zoom)` with
 * `transform-origin: ${px * 100}% ${py * 100}%`, moving the media by `(dx, dy)` screen pixels
 * corresponds to:
 *   deltaPx = -dx / overflowX
 *   deltaPy = -dy / overflowY
 * where `overflowX = Math.max(0, coverW * zoom - cellW)` and `overflowY = Math.max(0, coverH * zoom - cellH)`.
 */
export const computePanOverflow = (cellW: number, cellH: number, mediaW: number, mediaH: number, zoom = 1) => {
	if (cellW <= 0 || cellH <= 0 || mediaW <= 0 || mediaH <= 0) return { overflowX: 0, overflowY: 0 }
	const coverScale = Math.max(cellW / mediaW, cellH / mediaH)
	const renderedW = mediaW * coverScale * zoom
	const renderedH = mediaH * coverScale * zoom
	return {
		overflowX: Math.max(0, renderedW - cellW),
		overflowY: Math.max(0, renderedH - cellH)
	}
}

export const clampBubble = (b: BubbleConfig, aspectRatio = 9 / 16): BubbleConfig => {
	const size = clamp(round3(b.size), 0.22, 0.56)
	const rX = size / 2
	const rY = (size * aspectRatio) / 2
	return {
		size,
		x: round3(clamp(b.x, rX, 1 - rX)),
		y: round3(clamp(b.y, rY, 1 - rY))
	}
}
