// 9:16 (1080×1920) frame layout engine shared by the board cards and the frame composer.

const orient = m => {
	const r = m.width / m.height
	return r > 1.15 ? "H" : r < 0.88 ? "V" : "S"
}

export const PRESETS = {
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

export const bubbleCount = kind => {
	if (kind === "bubble") return 1
	const match = /^bubbles-(\d+)$/.exec(kind)
	return match ? Number(match[1]) : 0
}

export const isBubbleLayout = kind => bubbleCount(kind) > 0

export const presetsForCount = count => {
	if (count <= 1) return PRESETS[1]
	if (count <= 6) return PRESETS[count]
	return [...PRESETS[6].filter(p => !isBubbleLayout(p.kind)), { kind: `bubbles-${count - 1}`, label: `${count - 1} Bubbles` }]
}

export const defaultBubbles = kind => {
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

export const autoLayout = (items, byId) => {
	const list = items.map(x => byId.get(x.id)).filter(Boolean)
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

export const resolveLayout = (frame, byId) => {
	const count = frame.items.filter(x => byId.has(x.id)).length
	const presets = presetsForCount(count)
	const saved = frame.layout?.kind
	const valid = saved && presets.some(p => p.kind === saved)
	const kind = valid ? saved : autoLayout(frame.items, byId)
	const defaults = defaultBubbles(kind)
	const bubbles = defaults.map((d, i) => ({ ...d, ...(frame.layout?.bubbles?.[i] ?? {}) }))
	return { kind, bubbles, isAuto: !valid, presets }
}

const pos = x => {
	const fx = x.focus?.x ?? 0.5
	const fy = x.focus?.y ?? 0.5
	return `${Math.round(fx * 100)}% ${Math.round(fy * 100)}%`
}

const cellHtml = (x, idx, byId, src, { interactive, playing }) => {
	const m = byId.get(x.id)
	if (!m) return ""
	const imgSrc = src(interactive ? m.view : m.thumb)
	const objectPos = pos(x)
	const showVideo = interactive && playing && m.proxy && !x.still
	const media = showVideo
		? `<img src="${imgSrc}" style="object-position:${objectPos}" alt="" /><video src="${src(m.proxy)}" data-start="${x.trim?.start ?? 0}" data-end="${x.trim?.end ?? m.duration ?? 0}" style="object-position:${objectPos}" muted autoplay loop playsinline></video>`
		: `<img src="${imgSrc}" style="object-position:${objectPos}" loading="lazy" alt="" />`
	const tag = interactive ? `<span class="cell-idx">${idx + 1}</span>` : ""
	return `<div class="cell" data-cell="${idx}" data-id="${x.id}">${media}${tag}</div>`
}

export const renderFrameCanvas = (frame, byId, src, opts = {}) => {
	const { interactive = false, playing = false, activeBubble = null } = opts
	const shown = frame.items.filter(x => byId.has(x.id))
	if (!shown.length) return ""
	const { kind, bubbles } = resolveLayout(frame, byId)
	const c = idx => (shown[idx] ? cellHtml(shown[idx], idx, byId, src, { interactive, playing }) : "")

	if (isBubbleLayout(kind)) {
		const bubbleEls = bubbles
			.map((b, bi) => {
				const slotIdx = bi + 1
				const x = shown[slotIdx]
				if (!x) return ""
				const m = byId.get(x.id)
				const imgSrc = src(interactive ? m.view : m.thumb)
				const objectPos = pos(x)
				const showVideo = interactive && playing && m.proxy && !x.still
				const media = showVideo
					? `<img src="${imgSrc}" style="object-position:${objectPos}" alt="" /><video src="${src(m.proxy)}" data-start="${x.trim?.start ?? 0}" data-end="${x.trim?.end ?? m.duration ?? 0}" style="object-position:${objectPos}" muted autoplay loop playsinline></video>`
					: `<img src="${imgSrc}" style="object-position:${objectPos}" loading="lazy" alt="" />`
				const active = interactive && activeBubble === bi ? " active" : ""
				return `<div class="bubble${active}" data-bubble="${bi}" data-cell="${slotIdx}" data-id="${x.id}" style="left:${(b.x * 100).toFixed(2)}%;top:${(b.y * 100).toFixed(2)}%;width:${(b.size * 100).toFixed(2)}%">${media}${interactive ? `<span class="cell-idx">${slotIdx + 1}</span>` : ""}</div>`
			})
			.join("")
		return `<div class="comp comp-bubbles">${c(0)}${bubbleEls}</div>`
	}

	if (kind === "h-top") return `<div class="comp comp-h-top">${c(0)}<div class="sub-2c">${c(1)}${c(2)}</div></div>`
	if (kind === "h-bottom") return `<div class="comp comp-h-bottom"><div class="sub-2c">${c(0)}${c(1)}</div>${c(2)}</div>`
	if (kind === "h-top-l") return `<div class="comp comp-h-top-l">${c(0)}<div class="sub-2c"><div class="sub-2r">${c(1)}${c(2)}</div>${c(3)}</div></div>`
	if (kind === "h-bottom-l") return `<div class="comp comp-h-bottom-l"><div class="sub-2c">${c(0)}<div class="sub-2r">${c(1)}${c(2)}</div></div>${c(3)}</div>`
	if (kind === "cols-3-2") return `<div class="comp comp-2c"><div class="sub-3r">${c(0)}${c(1)}${c(2)}</div><div class="sub-2r">${c(3)}${c(4)}</div></div>`
	if (kind === "cols-2-3") return `<div class="comp comp-2c"><div class="sub-2r">${c(0)}${c(1)}</div><div class="sub-3r">${c(2)}${c(3)}${c(4)}</div></div>`

	const limit = kind === "full" ? 1 : kind === "stack-2" || kind === "cols-2" ? 2 : kind === "rows-3" || kind === "sandwich" ? 3 : kind === "grid-2x2" ? 4 : 6
	const cells = shown.slice(0, limit).map((_, idx) => c(idx)).join("")
	const extra = !interactive && shown.length > limit ? `<b class="more">+${shown.length - limit}</b>` : ""
	return `<div class="comp comp-${kind}">${cells}${extra}</div>`
}
