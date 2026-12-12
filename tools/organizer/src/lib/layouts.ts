import type { BubbleConfig, Frame, FrameItem, LibraryItem } from "./types"

export interface LayoutPreset {
	kind: string
	label: string
}

const orient = (m: LibraryItem) => {
	const r = m.width / m.height
	return r > 1.15 ? "H" : r < 0.88 ? "V" : "S"
}

export const PRESETS: Record<number, LayoutPreset[]> = {
	1: [{ kind: "full", label: "Full" }],
	2: [
		{ kind: "stack-2", label: "Stack" },
		{ kind: "bubble", label: "Bubble" },
		{ kind: "cols-2", label: "Columns" }
	],
	3: [
		{ kind: "h-top", label: "Top + 2" },
		{ kind: "h-bottom", label: "2 + Bottom" },
		{ kind: "rows-3", label: "3 Rows" },
		{ kind: "bubbles-2", label: "2 Bubbles" },
		{ kind: "sandwich", label: "H / V / H" }
	],
	4: [
		{ kind: "grid-2x2", label: "2×2" },
		{ kind: "h-top-l", label: "Top + L" },
		{ kind: "h-bottom-l", label: "L + Bottom" },
		{ kind: "bubbles-3", label: "3 Bubbles" }
	],
	5: [
		{ kind: "cols-3-2", label: "3 | 2" },
		{ kind: "cols-2-3", label: "2 | 3" },
		{ kind: "bubbles-4", label: "4 Bubbles" }
	],
	6: [
		{ kind: "grid-2x3", label: "2×3" },
		{ kind: "grid-3x2", label: "3×2" },
		{ kind: "bubbles-5", label: "5 Bubbles" }
	]
}

export const bubbleCount = (kind: string): number => {
	if (kind === "bubble") return 1
	const match = /^bubbles-(\d+)$/.exec(kind)
	return match ? Number(match[1]) : 0
}

export const isBubbleLayout = (kind: string) => bubbleCount(kind) > 0

export const presetsForCount = (count: number): LayoutPreset[] => {
	if (count <= 1) return PRESETS[1]
	if (count <= 6) return PRESETS[count]
	return [...PRESETS[6].filter(p => !isBubbleLayout(p.kind)), { kind: `bubbles-${count - 1}`, label: `${count - 1} Bubbles` }]
}

export const defaultBubbles = (kind: string): BubbleConfig[] => {
	const count = bubbleCount(kind)
	if (count <= 0) return []
	if (count === 1) return [{ x: 0.72, y: 0.24, size: 0.38 }]
	if (count === 2) {
		return [
			{ x: 0.28, y: 0.22, size: 0.4 },
			{ x: 0.72, y: 0.78, size: 0.4 }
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
	return "grid-2x3"
}

export const resolveLayout = (frame: Frame, byId: Map<string, LibraryItem>) => {
	const count = frame.items.filter(x => byId.has(x.id)).length
	const presets = presetsForCount(count)
	const saved = frame.layout?.kind
	const valid = Boolean(saved && presets.some(p => p.kind === saved))
	const kind = valid && saved ? saved : autoLayout(frame.items, byId)
	const defaults = defaultBubbles(kind)
	const bubbles = defaults.map((d, i) => ({ ...d, ...(frame.layout?.bubbles?.[i] ?? {}) }))
	return { kind, bubbles, isAuto: !valid, presets }
}

export const layoutCapacity = (kind: string) => {
	const bubbles = bubbleCount(kind)
	if (bubbles > 0) return bubbles + 1
	if (kind === "full") return 1
	if (kind === "stack-2" || kind === "cols-2") return 2
	if (kind === "rows-3" || kind === "sandwich" || kind === "h-top" || kind === "h-bottom") return 3
	if (kind === "grid-2x2" || kind === "h-top-l" || kind === "h-bottom-l") return 4
	if (kind === "cols-3-2" || kind === "cols-2-3") return 5
	return 6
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
