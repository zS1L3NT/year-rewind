import { defaultBubbles, isBubbleLayout, renderFrameCanvas, resolveLayout } from "./layouts.js"

const $ = s => document.querySelector(s)
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
const pad = n => String(n).padStart(2, "0")
const clock = s => `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`
const src = rel => `/media/${rel.split("/").map(encodeURIComponent).join("/")}`

let year, items, byId, plan, version
// viewerFrame is the frame the viewer was opened from, so arrows walk that frame instead of the library.
const ui = { filter: "unplaced", kind: "all", selected: new Set(), anchor: null, frame: null, viewer: null, viewerFrame: null, playing: false, bubble: 0 }
const history = { undo: [], redo: [] }

// Plan state

const load = async () => {
	const state = await (await fetch("/api/state")).json()
	year = state.year
	items = state.library.items
	byId = new Map(items.map(i => [i.id, i]))
	plan = state.plan
	plan.burst ??= { notes: "", items: [] }
	version = state.version
	// Undo steps from before a reload would overwrite whatever changed on disk.
	history.undo = []
	history.redo = []
	render()
	status("Saved")
}

// The burst is the fast timeline: one ordered run of shots, apart from the frames. Code that takes a frame
// index also takes BURST, and section() resolves either to its { notes, items }.
const BURST = "burst"
const section = k => (k === BURST ? plan.burst : plan.frames[k])
const frameKey = v => (v === BURST ? v : Number(v))
const label = k => (k === BURST ? "B" : pad(k + 1))
const named = k => (k === BURST ? "the burst" : `frame ${pad(k + 1)}`)

const blank = f => !f.items.length && !f.title && !f.notes && !f.layout
const target = () => plan.target ?? 80
// Enter's destination: the first frame with no items, or a new frame at the end.
const nextEmpty = () => {
	const i = plan.frames.findIndex(f => !f.items.length)
	return i === -1 ? plan.frames.length : i
}

const placement = () => {
	const map = new Map()
	plan.frames.forEach((f, i) => f.items.forEach(x => map.set(x.id, i)))
	plan.burst.items.forEach(x => map.set(x.id, BURST))
	return map
}

// An item's entry in its frame or the burst, where per-placement fields like trim and still live.
const entry = id => {
	const at = placement().get(id)
	return at === undefined ? null : section(at).items.find(x => x.id === id)
}

// Removes ids from every frame, the burst and the excluded list, so each item lives in one place.
const detach = ids => {
	for (const f of [...plan.frames, plan.burst]) f.items = f.items.filter(x => !ids.includes(x.id))
	plan.excluded = plan.excluded.filter(id => !ids.includes(id))
}

// Each undo step keeps the open frame too, so undoing a frame move shows the frame it put back.
const snapshot = () => ({ plan: JSON.stringify(plan), frame: ui.frame })
const remember = step => {
	history.undo.push(step)
	if (history.undo.length > 200) history.undo.shift()
	history.redo = []
}

// Changes that leave the plan as it was still re-render, but skip the undo stack and the save.
const mutate = fn => {
	const before = snapshot()
	fn()
	render()
	if (JSON.stringify(plan) === before.plan) return
	remember(before)
	save()
}

const restore = (from, to) => {
	if (!from.length) return
	to.push(snapshot())
	const step = from.pop()
	plan = JSON.parse(step.plan)
	ui.frame = step.frame
	// A toast like "Placed in frame 12 · ⌘Z to undo" is out of date once undone.
	$("#toast").classList.remove("show")
	render()
	save()
}

let timer, saving = Promise.resolve()
const save = () => {
	status("Saving…")
	clearTimeout(timer)
	timer = setTimeout(flush, 300)
}

// Saves run one at a time, so each PUT carries the version the previous one returned.
const flush = () =>
	(saving = saving.then(async () => {
		if (!timer) return
		clearTimeout(timer)
		timer = null
		try {
			const res = await fetch("/api/plan", { method: "PUT", body: JSON.stringify({ plan, version }) })
			if (res.status === 409) {
				toast("frames.json changed on disk, so the board was reloaded from it")
				return await load()
			}
			if (!res.ok) throw new Error(res.statusText)
			version = (await res.json()).version
			status("Saved")
		} catch {
			status("Not saved: is the server running? Retrying…")
			timer = setTimeout(flush, 3000)
		}
	}))

// A change made just before closing the tab still reaches the server.
addEventListener("pagehide", () => {
	if (timer) fetch("/api/plan", { method: "PUT", body: JSON.stringify({ plan, version }), keepalive: true })
})

// Re-imports the album: new photos arrive, deleted ones leave the library and their frames.
const sync = async () => {
	$("#sync").disabled = true
	await flush()
	const res = await fetch("/api/sync", { method: "POST" })
	let last = ""
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
	for (let r = await reader.read(); !r.done; r = await reader.read()) {
		const lines = r.value.split("\n").map(l => l.trim()).filter(Boolean)
		if (lines.length) status((last = lines.at(-1)))
	}
	await load()
	toast(last)
	$("#sync").disabled = false
}

// Picks up edits an agent made to frames.json while the tab was in the background.
addEventListener("focus", async () => {
	await saving
	if (timer || $("#sync").disabled) return
	const state = await (await fetch("/api/state")).json()
	if (state.version !== version && !timer) load()
})

// Actions

const assign = (ids, frame, at) =>
	mutate(() => {
		while (frame !== BURST && plan.frames.length <= frame) plan.frames.push({ title: "", notes: "", items: [] })
		// Moving keeps the item object, so step 3 fields like trim and crop survive.
		const existing = new Map([...plan.frames, plan.burst].flatMap(f => f.items).map(x => [x.id, x]))
		detach(ids)
		const list = section(frame).items
		list.splice(at ?? list.length, 0, ...ids.map(id => existing.get(id) ?? { id }))
	})

const unplace = ids => mutate(() => detach(ids))
const exclude = ids => {
	mutate(() => (detach(ids), plan.excluded.push(...ids)))
	toast(`Excluded${ids.length > 1 ? ` ${ids.length} items` : ""} · ⌘Z to undo`)
}

// Places items and says where they went, since the frame is often scrolled out of view.
const place = (ids, frame) => {
	ui.selected.clear()
	assign(ids, frame)
	toast(`${ids.length > 1 ? `${ids.length} items` : "Placed"} in ${named(frame)} · ⌘Z to undo`)
	const card = $(`.card[data-frame="${frame}"]`)
	if (!card || ui.viewer) return
	card.scrollIntoView({ block: "nearest", behavior: "smooth" })
	card.classList.add("flash")
}

// Frames behave like slots: the moved frame leaves an empty frame behind, so nothing else slides left.
// Onto a card swaps with it (or fills it, when empty). Into a gap inserts there, pushing the following
// frames right until the first empty frame absorbs the shift.
const noMove = (from, at, where) => {
	const to = at + (where === "gap-after")
	return where === "over" ? from === at : to === from || to === from + 1
}
const moveFrame = (from, at, where) => {
	const to = at + (where === "gap-after")
	if (noMove(from, at, where)) return
	mutate(() => {
		const frames = plan.frames
		const moving = frames[from]
		if (where === "over") return ([frames[from], frames[at]] = [frames[at], moving])
		frames[from] = { title: "", notes: "", items: [] }
		const hole = frames.findIndex((f, i) => i >= to && blank(f))
		if (hole !== -1) frames.splice(hole, 1)
		frames.splice(to, 0, moving)
	})
}

const frameOp = (op, i) =>
	mutate(() => {
		const frames = plan.frames
		if (op === "earlier" && i > 0) [frames[i - 1], frames[i]] = [frames[i], frames[i - 1]]
		if (op === "later" && i < frames.length - 1) [frames[i + 1], frames[i]] = [frames[i], frames[i + 1]]
		if (op === "insert") frames.splice(i + 1, 0, { title: "", notes: "", items: [] })
		if (op === "delete") frames.splice(i, 1)
		if (op === "earlier") ui.frame = Math.max(0, i - 1)
		if (op === "later") ui.frame = Math.min(frames.length - 1, i + 1)
		// Deleting keeps you in the frame view, on the frame that took its place.
		if (op === "delete") ui.frame = frames.length ? Math.min(i, frames.length - 1) : null
	})

// Rendering

const visible = () => {
	const placed = placement()
	const excluded = new Set(plan.excluded)
	return items.filter(i => {
		if (ui.kind !== "all" && i.kind !== ui.kind) return false
		if (ui.filter === "unplaced") return !placed.has(i.id) && !excluded.has(i.id)
		if (ui.filter === "placed") return placed.has(i.id)
		if (ui.filter === "excluded") return excluded.has(i.id)
		return true
	})
}

// What a placement uses of its motion: the still, or a clip shorter than the whole.
const clipBadge = (item, x) =>
	item.kind === "live" && x.still
		? `<b class="clip">STILL</b>`
		: x.trim
			? `<b class="clip">✂ ${(x.trim.end - x.trim.start).toFixed(1)}s</b>`
			: ""

const badge = i =>
	(i.kind === "live" ? `<b class="badge">LIVE</b>` : i.kind === "video" ? `<b class="badge">▶ ${clock(i.duration)}</b>` : "") +
	(i.favorite ? `<b class="fav">♥</b>` : "")

const render = () => {
	// Undo or a reload can take away the open frame or the item in the viewer.
	if (ui.frame >= plan.frames.length) ui.frame = null
	if (!byId.has(ui.viewer)) ui.viewer = null
	if (!section(ui.viewerFrame)) ui.viewerFrame = null
	const placed = placement()
	const excluded = new Set(plan.excluded)
	const filled = plan.frames.filter(f => f.items.length).length
	const unplaced = items.length - placed.size - excluded.size

	$("#year").textContent = year
	document.title = `Rewind ${year} Organizer`
	const gap = filled - target()
	$("#stats").innerHTML = `
		<span><b>${filled}</b>/${plan.frames.length} frames filled</span>
		<span class="${gap > 0 ? "warn" : ""}">${gap > 0 ? `<b>${gap}</b> to cut` : gap < 0 ? `<b>${-gap}</b> to fill` : "on target"}</span>
		<span><b>${placed.size}</b>/${items.length} placed</span>
		<span><b>${plan.burst.items.length}</b> in burst</span>
		<span><b>${unplaced}</b> unplaced</span>
		<span><b>${excluded.size}</b> excluded</span>`
	$("#count").value = plan.frames.length
	$("#target").value = target()

	const kind = items.filter(i => ui.kind === "all" || i.kind === ui.kind)
	const counts = {
		unplaced: kind.filter(i => !placed.has(i.id) && !excluded.has(i.id)).length,
		all: kind.length,
		placed: kind.filter(i => placed.has(i.id)).length,
		excluded: kind.filter(i => excluded.has(i.id)).length
	}
	$("#filter").innerHTML = Object.entries(counts)
		.map(([k, n]) => `<button data-filter="${k}" class="${ui.filter === k ? "on" : ""}">${k[0].toUpperCase() + k.slice(1)} <small>${n}</small></button>`)
		.join("")
	$("#kind").innerHTML = ["all", "photo", "live", "video"]
		.map(k => `<button data-kind="${k}" class="${ui.kind === k ? "on" : ""}">${{ all: "Any", photo: "Photos", live: "Live", video: "Videos" }[k]}</button>`)
		.join("")

	const list = visible()
	// Only what is on screen stays selected, so keys never act on items you can't see.
	const shown = new Set(list.map(i => i.id))
	ui.selected = new Set([...ui.selected].filter(id => shown.has(id)))
	if (!shown.has(ui.anchor)) ui.anchor = null
	const months = Map.groupBy(list, i => new Date(i.date).toLocaleString("en", { month: "long", year: "numeric" }))
	$("#grid").innerHTML = list.length
		? [...months]
				.map(
					([month, group]) => `<h2>${month} <small>${group.length}</small></h2><div class="tiles">${group
						.map(i => {
							const at = placed.get(i.id)
							return `<div class="tile ${ui.selected.has(i.id) ? "sel" : ""} ${excluded.has(i.id) ? "out" : ""}" data-id="${i.id}" draggable="true">
								<img src="${src(i.thumb)}" loading="lazy" alt="" />${badge(i)}
								${at !== undefined ? `<b class="chip ${at === BURST ? "burst" : ""}">${label(at)}</b>` : ""}
							</div>`
						})
						.join("")}</div>`
				)
				.join("")
		: `<p class="empty">Nothing here.</p>`

	renderSelection()

	const next = nextEmpty()
	const burst = plan.burst.items.filter(x => byId.has(x.id))
	$("#board").innerHTML = `<div class="card burst ${burst.length ? "" : "blank"}" data-frame="${BURST}" title="Burst: shots shown in quick succession, in order">
			<div class="strip">${
				burst.map(x => `<img src="${src(byId.get(x.id).thumb)}" alt="" />`).join("") || `<span class="hint">Drop burst shots here, or select and press B</span>`
			}</div>
			<div class="meta"><b>Burst</b><span>Fast timeline</span>${burst.length ? `<small>${burst.length}</small>` : ""}</div>
		</div>` + plan.frames
		.map((f, i) => {
			const shown = f.items.filter(x => byId.has(x.id))
			return `${i === target() ? `<div class="cutline">Past the target of ${target()}: cut, merge or move these up</div>` : ""}<div class="card ${f.items.length ? "" : "blank"} ${i === next ? "next" : ""}" data-frame="${i}" draggable="true" title="${esc(f.title || `Frame ${pad(i + 1)}`)}${i === next ? " · next empty, where Enter places" : ""}">
				<div class="mosaic">${renderFrameCanvas(f, byId, src)}</div>
				<div class="meta"><b>${pad(i + 1)}</b><span>${esc(f.title)}</span>${f.items.length ? `<small>${f.items.length}</small>` : ""}</div>
			</div>`
		})
		.join("")

	renderDetail()
	renderViewer()
	keepView()
}

// Selection changes only repaint highlights, so the tile under the cursor survives for double-click.
const renderSelection = () => {
	document.querySelectorAll(".tile").forEach(t => t.classList.toggle("sel", ui.selected.has(t.dataset.id)))
	$("#selection").innerHTML = ui.selected.size
		? `<b>${ui.selected.size} selected</b>
			<label>Send to frame <input class="send" inputmode="numeric" placeholder="#" size="3" /></label>
			<button data-action="next-empty">Next empty: ${pad(nextEmpty() + 1)} <kbd>↵</kbd></button>
			<button data-action="burst" title="Add to the end of the burst timeline">Burst <kbd>B</kbd></button>
			<button data-action="exclude">Exclude <kbd>X</kbd></button>
			<button data-action="unplace">Unplace <kbd>⌫</kbd></button>
			<button data-action="clear">Clear <kbd>Esc</kbd></button>`
		: `<span class="hint">Click, ⇧-click or ⌘-click to select. Drag onto a frame, or type its number and press Enter. B adds to the burst. Double-click to view.</span>`
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
const round3 = v => Math.round(v * 1000) / 1000

const setLayout = kind =>
	mutate(() => {
		const f = section(ui.frame)
		const prev = resolveLayout(f, byId)
		const next = { ...(f.layout ?? {}), kind }
		if (isBubbleLayout(kind)) {
			const defaults = defaultBubbles(kind)
			next.bubbles = defaults.map((d, i) => ({ ...d, ...(prev.bubbles[i] ?? {}) }))
		} else delete next.bubbles
		f.layout = next
		ui.bubble = 0
	})

const makeMain = idx => {
	if (idx <= 0) return
	mutate(() => {
		const items = section(ui.frame).items
		const [picked] = items.splice(idx, 1)
		items.unshift(picked)
	})
}

const resetComposer = () =>
	mutate(() => {
		const f = section(ui.frame)
		for (const x of f.items) delete x.focus
		if (f.layout && isBubbleLayout(f.layout.kind)) f.layout.bubbles = defaultBubbles(f.layout.kind)
	})

const renderComposer = f => {
	const shown = f.items.filter(x => byId.has(x.id))
	if (!shown.length) return ""
	const { kind, bubbles, presets } = resolveLayout(f, byId)
	const isBubble = isBubbleLayout(kind)
	if (ui.bubble >= bubbles.length) ui.bubble = 0
	const hasMotion = shown.some(x => byId.get(x.id)?.proxy && !x.still)
	const activeB = bubbles[ui.bubble]
	const canReset = shown.some(x => x.focus) || Boolean(f.layout?.bubbles)
	return `
		<div class="composer">
			<div class="composer-bar">
				<div class="segmented">${presets
					.map(p => `<button data-layout="${p.kind}" class="${p.kind === kind ? "on" : ""}">${p.label}</button>`)
					.join("")}</div>
				${hasMotion ? `<button data-action="frame-play" title="Play Live Photos & videos inside the 9:16 frame">${ui.playing ? "❚❚ Pause" : "▶ Play"}</button>` : ""}
				${canReset ? `<button data-action="reset-composer" title="Reset crop focus & bubble positions">Reset</button>` : ""}
			</div>
			<div class="composer-body">
				<div id="preview" class="preview">${renderFrameCanvas(f, byId, src, { interactive: true, playing: ui.playing, activeBubble: isBubble ? ui.bubble : null })}</div>
				<div class="composer-side">
					<span class="hint">9:16 · 1080×1920</span>
					<p class="hint">${
						isBubble
							? "Drag bubbles to move them, scroll or slide to resize. Drag backdrop (or ⇧-drag a bubble) to adjust crop. Double-click to clip."
							: "Drag inside any cell to pan its crop. Double-click to open clip editor."
					}</p>
					${
						isBubble && activeB
							? `<div class="bubble-ctl">
								<label>Bubble ${bubbles.length > 1 ? ui.bubble + 1 : ""} size <input id="bubble-size" type="range" min="22" max="56" value="${Math.round(activeB.size * 100)}" /></label>
								<button data-action="swap-main" title="Swap this bubble with the main backdrop">${bubbles.length === 1 ? "Swap Main / Bubble" : `Make #${ui.bubble + 2} Main`}</button>
							</div>`
							: ""
					}
				</div>
			</div>
		</div>`
}

const bindComposer = f => {
	const preview = $("#preview")
	if (!preview) return

	// Loop trimmed clips when playing inside the 9:16 preview.
	preview.querySelectorAll("video").forEach(v => {
		const start = Number(v.dataset.start) || 0
		const end = Number(v.dataset.end) || 0
		if (start > 0) v.addEventListener("loadedmetadata", () => (v.currentTime = start), { once: true })
		if (end > start) {
			v.ontimeupdate = () => {
				if (v.currentTime >= end - 0.03 || v.currentTime < start - 0.25) v.currentTime = start
			}
		}
	})

	// Scroll wheel on a circular bubble resizes it cleanly.
	preview.addEventListener(
		"wheel",
		e => {
			const el = e.target.closest(".bubble")
			if (!el) return
			e.preventDefault()
			const bi = Number(el.dataset.bubble)
			ui.bubble = bi
			const { kind, bubbles } = resolveLayout(f, byId)
			const next = clamp(round3(bubbles[bi].size + (e.deltaY < 0 ? 0.02 : -0.02)), 0.22, 0.56)
			mutate(() => {
				f.layout = { ...(f.layout ?? {}), kind, bubbles: bubbles.map((b, i) => (i === bi ? { ...b, size: next } : b)) }
			})
		},
		{ passive: false }
	)

	// Pointer drag: move bubble OR pan image focal point inside a cell.
	preview.addEventListener("pointerdown", e => {
		if (e.button !== 0) return
		const bubbleEl = e.target.closest(".bubble")
		const cellEl = e.target.closest(".cell, .bubble")
		if (!cellEl) return
		const isBubbleMove = Boolean(bubbleEl) && !e.shiftKey
		const rect = preview.getBoundingClientRect()
		const startX = e.clientX
		const startY = e.clientY
		let moved = false

		if (isBubbleMove) {
			const bi = Number(bubbleEl.dataset.bubble)
			const prevActive = ui.bubble
			ui.bubble = bi
			const { kind, bubbles } = resolveLayout(f, byId)
			const orig = { ...bubbles[bi] }
			let cur = { ...orig }
			const move = ev => {
				const dx = (ev.clientX - startX) / rect.width
				const dy = (ev.clientY - startY) / rect.height
				if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return
				moved = true
				const rX = orig.size / 2
				const rY = (orig.size * rect.width) / (2 * rect.height)
				cur = { ...orig, x: round3(clamp(orig.x + dx, rX, 1 - rX)), y: round3(clamp(orig.y + dy, rY, 1 - rY)) }
				bubbleEl.style.left = `${(cur.x * 100).toFixed(2)}%`
				bubbleEl.style.top = `${(cur.y * 100).toFixed(2)}%`
			}
			const up = () => {
				preview.removeEventListener("pointermove", move)
				if (moved) {
					mutate(() => {
						f.layout = { ...(f.layout ?? {}), kind, bubbles: bubbles.map((b, i) => (i === bi ? cur : b)) }
					})
				} else if (prevActive !== bi) renderDetail()
			}
			preview.setPointerCapture(e.pointerId)
			preview.addEventListener("pointermove", move)
			preview.addEventListener("pointerup", up, { once: true })
			preview.addEventListener("pointercancel", up, { once: true })
			return
		}

		// Pan focal point (object-position) for a cell (or Shift-drag inside a bubble).
		const slotIdx = Number(cellEl.dataset.cell)
		const itemEntry = f.items[slotIdx]
		if (!itemEntry) return
		const cRect = cellEl.getBoundingClientRect()
		const orig = { x: itemEntry.focus?.x ?? 0.5, y: itemEntry.focus?.y ?? 0.5 }
		let cur = { ...orig }
		const media = cellEl.querySelectorAll("img, video")
		const move = ev => {
			if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return
			moved = true
			// Dragging right pulls the left side into view (decreasing focal x), matching natural image dragging.
			cur = {
				x: round3(clamp(orig.x - (ev.clientX - startX) / cRect.width, 0, 1)),
				y: round3(clamp(orig.y - (ev.clientY - startY) / cRect.height, 0, 1))
			}
			const p = `${Math.round(cur.x * 100)}% ${Math.round(cur.y * 100)}%`
			media.forEach(el => (el.style.objectPosition = p))
		}
		const up = () => {
			preview.removeEventListener("pointermove", move)
			if (!moved) return
			mutate(() => {
				if (Math.abs(cur.x - 0.5) < 0.02 && Math.abs(cur.y - 0.5) < 0.02) delete itemEntry.focus
				else itemEntry.focus = cur
			})
		}
		preview.setPointerCapture(e.pointerId)
		preview.addEventListener("pointermove", move)
		preview.addEventListener("pointerup", up, { once: true })
		preview.addEventListener("pointercancel", up, { once: true })
	})
}

const renderDetail = () => {
	const i = ui.frame
	$("#detail").hidden = i === null
	$("#board").hidden = i !== null
	if (i === null) return ($("#detail").innerHTML = ""), (ui.playing = false)
	const f = section(i)
	const focused = document.activeElement?.id
	const isBubble = i !== BURST && isBubbleLayout(resolveLayout(f, byId).kind)
	$("#detail").innerHTML = `
		${
			i === BURST
				? `<div class="bar">
			<button data-action="back" title="Back to the board (Esc)">← Frames</button>
			<b>Burst <small>${f.items.length} shots, shown fast in this order</small></b>
		</div>
		<textarea id="notes" rows="3" placeholder="Notes for later: pace, beat, which shots lead…">${esc(f.notes)}</textarea>`
				: `<div class="bar">
			<button data-action="back" title="Back to the board (Esc)">← Frames</button>
			<button data-action="prev" title="Previous frame (←)" ${i === 0 ? "disabled" : ""}>‹</button>
			<b>Frame ${pad(i + 1)} <small>of ${plan.frames.length}</small></b>
			<button data-action="next" title="Next frame (→)" ${i === plan.frames.length - 1 ? "disabled" : ""}>›</button>
			<span class="grow"></span>
			<button data-op="earlier" title="Swap with the previous frame" ${i === 0 ? "disabled" : ""}>Earlier</button>
			<button data-op="later" title="Swap with the next frame" ${i === plan.frames.length - 1 ? "disabled" : ""}>Later</button>
			<button data-op="insert" title="Insert an empty frame after this one">+ Insert</button>
			<button data-op="delete" class="danger" title="Delete this frame; its items go back to unplaced">Delete</button>
		</div>
		<input id="title" placeholder="Title, e.g. Japan trip" value="${esc(f.title)}" />
		<textarea id="notes" rows="2" placeholder="Notes for later: layout idea, mood, which moment matters, captions…">${esc(f.notes)}</textarea>
		${renderComposer(f)}`
		}
		<div id="slots" data-frame="${i}">${
			f.items
				.map((x, n) => {
					const item = byId.get(x.id)
					const role = isBubble ? (n === 0 ? "Main" : `B${n}`) : String(n + 1)
					return item
						? `<div class="slot" data-id="${x.id}" data-index="${n}" draggable="true">
							<img src="${src(item.thumb)}" alt="" />${badge(item)}<b class="chip">${role}</b>${clipBadge(item, x)}
							${isBubble && n > 0 ? `<button class="promote" data-main="${n}" title="Use as main backdrop">Main</button>` : ""}
							<button data-unplace="${x.id}" title="Back to unplaced">✕</button>
						</div>`
						: `<div class="slot missing" data-index="${n}">Missing from library<br /><small>${x.id}</small></div>`
				})
				.join("") || `<p class="empty">Drop photos and videos here.</p>`
		}</div>`
	if (i !== BURST) bindComposer(f)
	if (focused === "title" || focused === "notes") {
		const el = $(`#${focused}`)
		el.focus()
		el.setSelectionRange(el.value.length, el.value.length)
	}
}

// The items ← and → walk: the frame the viewer came from, or the library as filtered.
const browsing = () =>
	section(ui.viewerFrame) ? section(ui.viewerFrame).items.map(x => x.id).filter(id => byId.has(id)) : visible().map(i => i.id)

const renderViewer = () => {
	const v = $("#viewer")
	v.hidden = !ui.viewer
	// Emptying on close stops a playing video's sound and lets the same item reopen fresh.
	if (!ui.viewer) return (v.innerHTML = ""), delete v.dataset.id
	const item = byId.get(ui.viewer)
	if (v.dataset.id !== item.id) {
		v.dataset.id = item.id
		v.innerHTML = `
			<button class="close" data-action="close-viewer" title="Close (Space or Esc)">✕</button>
			<div class="stage">${
				item.kind === "video"
					? `<img src="${src(item.view)}" alt="" /><video src="${src(item.proxy)}" autoplay playsinline></video>`
					: `<img src="${src(item.view)}" alt="" />${item.kind === "live" ? `<video class="live" src="${src(item.proxy)}" muted playsinline></video>` : ""}`
			}</div>
			${item.proxy ? trimPanel(item) : ""}
			<div class="caption"></div>`
		if (item.proxy) openClip(item)
	}
	const at = placement().get(item.id)
	const list = browsing()
	const n = list.indexOf(item.id)
	v.querySelector(".caption").innerHTML = `
		<b>${esc(item.filename)}</b>
		<span>${new Date(item.date).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
		<span>${item.width}×${item.height}${item.duration ? ` · ${clock(item.duration)}` : ""}</span>
		${n !== -1 ? `<span>${n + 1} / ${list.length}${ui.viewerFrame !== null ? ` in ${named(ui.viewerFrame)}` : ""}</span>` : ""}
		<span class="where ${at === undefined ? "" : "on"}">${at !== undefined ? `In ${named(at)}` : plan.excluded.includes(item.id) ? "Excluded" : "Unplaced"}</span>
		<span class="grow"></span>
		<label>Frame <input class="send" inputmode="numeric" placeholder="${pad(nextEmpty() + 1)}" size="3" /></label>
		<span class="hint">← → browse · ↵ next empty · B burst · X exclude · I O K clip · Space close</span>`
	renderTrim()
}

// Clip editor: the strip under the big view picks the part of a video or Live Photo's motion to use,
// and for a Live Photo whether to use the motion at all. Edits land on the item's entry in its frame
// or the burst, as trim { start, end } in seconds of the motion and still: true.

const MIN_CLIP = 0.2
let clip = null
const seconds = t => `${t.toFixed(1)}s`

const trimPanel = item => `
	<div class="trim">
		${
			item.kind === "live"
				? `<div class="segmented modes">
			<button data-mode="live" title="Use the motion (S)">Live</button><button data-mode="still" title="Use the still photo (S)">Still</button>
		</div>`
				: ""
		}
		<button class="play" data-action="toggle-play" title="Play or pause (K)">▶</button>
		<div class="track">
			<canvas></canvas>
			<div class="shade left"></div><div class="shade right"></div>
			<div class="range"><i class="handle in" title="Drag to set the start (I)"></i><i class="handle out" title="Drag to set the end (O)"></i></div>
			<div class="playhead"></div>
		</div>
		<span class="times"></span>
		<button data-action="reset-trim" title="Use the whole clip">Reset</button>
		<span class="note"></span>
	</div>`

const stageVideo = () => $("#viewer .stage video")

const openClip = item => {
	const c = (clip = { id: item.id, duration: item.duration, start: 0, end: item.duration, drag: null, moving: undefined })
	const track = $("#viewer .track")
	track.addEventListener("pointerdown", e => grab(e, c, track))
	if (item.kind === "video") stageVideo().loop = true
	filmstrip(c, track.querySelector("canvas"), src(item.proxy))
	const tick = () => {
		if (clip !== c || !stageVideo()) return
		const v = stageVideo()
		// Playback loops inside the clip, so what you see is what the rewind gets.
		if (c.moving && !c.drag && !v.paused && (v.currentTime >= c.end - 0.03 || v.currentTime < c.start - 0.25)) v.currentTime = c.start
		track.style.setProperty("--p", v.currentTime / c.duration)
		$("#viewer .play").textContent = v.paused ? "▶" : "❚❚"
		requestAnimationFrame(tick)
	}
	requestAnimationFrame(tick)
}

// Draws frames from the proxy across the track, so the handles have something to aim at.
const filmstrip = async (c, canvas, url) => {
	const v = Object.assign(document.createElement("video"), { src: url, muted: true, preload: "auto", playsInline: true })
	await new Promise(r => v.addEventListener("loadeddata", r, { once: true }))
	const dpr = devicePixelRatio || 1
	canvas.width = canvas.clientWidth * dpr
	canvas.height = canvas.clientHeight * dpr
	const ctx = canvas.getContext("2d")
	const n = Math.max(1, Math.round(canvas.width / ((canvas.height * v.videoWidth) / v.videoHeight)))
	const w = canvas.width / n
	for (let i = 0; i < n && clip === c; i++) {
		v.currentTime = ((i + 0.5) / n) * v.duration
		await new Promise(r => v.addEventListener("seeked", r, { once: true }))
		const scale = Math.max(w / v.videoWidth, canvas.height / v.videoHeight)
		const [dw, dh] = [v.videoWidth * scale, v.videoHeight * scale]
		ctx.save()
		ctx.beginPath()
		ctx.rect(i * w, 0, w, canvas.height)
		ctx.clip()
		ctx.drawImage(v, i * w + (w - dw) / 2, (canvas.height - dh) / 2, dw, dh)
		ctx.restore()
	}
	v.removeAttribute("src")
	v.load()
}

// Dragging a handle sets that end and scrubs to it; pressing anywhere else on the track scrubs.
const grab = (e, c, track) => {
	const v = stageVideo()
	if (!v || e.button !== 0) return
	e.preventDefault()
	const r = track.getBoundingClientRect()
	const at = x => Math.min(c.duration, Math.max(0, ((x - r.left) / r.width) * c.duration))
	const handle = e.target.closest(".handle")
	c.drag = handle ? (handle.classList.contains("in") ? "in" : "out") : "seek"
	const wasPlaying = !v.paused
	if (handle) v.pause()
	const move = ev => {
		const t = at(ev.clientX)
		if (c.drag === "in") v.currentTime = c.start = Math.min(t, c.end - MIN_CLIP)
		else if (c.drag === "out") v.currentTime = c.end = Math.max(t, c.start + MIN_CLIP)
		else v.currentTime = Math.min(Math.max(t, c.start), c.end)
		renderTrim()
	}
	const up = () => {
		track.removeEventListener("pointermove", move)
		const drag = c.drag
		c.drag = null
		if (drag === "seek") return
		setTrim(c.start, c.end)
		v.currentTime = c.start
		if (wasPlaying || c.moving) v.play().catch(() => {})
	}
	track.setPointerCapture(e.pointerId)
	track.addEventListener("pointermove", move)
	track.addEventListener("pointerup", up, { once: true })
	track.addEventListener("pointercancel", up, { once: true })
	move(e)
}

// Edits the viewed item's entry; an unplaced item has none, since trim belongs to a placement.
const editEntry = fn => {
	if (!entry(ui.viewer)) return toast("Place it in a frame or the burst first, then clip it.")
	mutate(() => fn(entry(ui.viewer)))
}
const setTrim = (start, end) =>
	editEntry(x => {
		const [a, b] = [Math.round(start * 100) / 100, Math.round(end * 100) / 100]
		if (a <= 0.05 && b >= clip.duration - 0.05) delete x.trim
		else x.trim = { start: a, end: b }
	})
const setStill = still => editEntry(x => (still ? (x.still = true) : delete x.still))

const renderTrim = () => {
	const panel = $("#viewer .trim")
	if (!panel || clip?.id !== ui.viewer) return
	const item = byId.get(clip.id)
	const x = entry(clip.id)
	// A video always uses its motion. A Live Photo does unless it is set to still, or not placed yet,
	// so triage still shows the photo first.
	const moving = item.kind === "video" || Boolean(x && !x.still)
	if (!clip.drag) {
		clip.start = x?.trim?.start ?? 0
		clip.end = x?.trim?.end ?? clip.duration
	}
	panel.classList.toggle("locked", !x)
	panel.classList.toggle("still", !moving)
	panel.querySelectorAll("[data-mode]").forEach(b => {
		b.classList.toggle("on", (b.dataset.mode === "still") === !moving)
		b.disabled = !x
	})
	const track = panel.querySelector(".track")
	track.style.setProperty("--a", clip.start / clip.duration)
	track.style.setProperty("--b", clip.end / clip.duration)
	panel.querySelector(".times").textContent = x
		? `${seconds(clip.start)} – ${seconds(clip.end)} · ${seconds(clip.end - clip.start)} of ${seconds(clip.duration)}`
		: seconds(clip.duration)
	panel.querySelector(".note").textContent = !x
		? `Place it in a frame or the burst to ${item.kind === "live" ? "choose still or live and " : ""}clip it`
		: moving
			? ""
			: "Using the still photo"
	const v = stageVideo()
	if (item.kind === "live" && moving !== clip.moving) {
		v.onended = null
		v.loop = moving
		if (moving) v.classList.add("on"), (v.currentTime = clip.start), v.play().catch(() => {})
		else if (clip.moving) v.pause(), v.classList.remove("on")
		// Unplaced, it behaves like before: the photo, with the motion played once on open.
		else if (!x) playLive()
	}
	clip.moving = moving
}

const togglePlay = () => {
	const v = stageVideo()
	if (!v) return
	if (!v.paused) return v.pause()
	if (byId.get(ui.viewer).kind === "live" && !clip?.moving) return playLive()
	if (v.currentTime >= clip.end - 0.05) v.currentTime = clip.start
	v.play().catch(() => {})
}
// I and O set the start or end at the playhead.
const markClip = side => {
	const v = stageVideo()
	if (!v || !clip) return
	if (!entry(ui.viewer)) return toast("Place it in a frame or the burst first, then clip it.")
	if (!clip.moving) return toast("It uses the still photo. Press S to use the Live motion and clip it.")
	const t = v.currentTime
	if (side === "in" ? t > clip.end - MIN_CLIP : t < clip.start + MIN_CLIP) return toast("The clip must keep at least 0.2s.")
	side === "in" ? setTrim(t, clip.end) : setTrim(clip.start, t)
}

// The big view opens and closes by morphing the thumbnail into place.
const hero = (id, frame) =>
	document.querySelector(`${frame !== null ? ".slot" : ".tile"}[data-id="${id}"] img`) ??
	document.querySelector(`.tile[data-id="${id}"] img, .slot[data-id="${id}"] img`)
const morph = (from, update) => {
	if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return update()
	let to
	// A transition cut short by a quick second key can leave its name behind, and names must be unique.
	document.querySelectorAll("img[style*='view-transition-name']").forEach(el => (el.style.viewTransitionName = ""))
	if (from) from.style.viewTransitionName = "hero"
	const t = document.startViewTransition(async () => {
		if (from) from.style.viewTransitionName = ""
		to = update()
		if (!to) return
		to.style.viewTransitionName = "hero"
		await to.decode().catch(() => {})
	})
	// A skipped transition rejects these, which is expected when keys come quickly.
	t.ready.catch(() => {})
	t.finished.catch(() => {}).finally(() => to && (to.style.viewTransitionName = ""))
}
// State changes before the transition starts, so a quick second Space always closes what the first opened.
const openViewer = (id, frame = null) => {
	ui.viewerFrame = frame
	const from = hero(id, frame)
	ui.viewer = id
	morph(from, () => (render(), $("#viewer .stage img")))
}
// Closing lands on the item you browsed to: it becomes the selection and scrolls into view.
const closeViewer = () => {
	const [id, frame] = [ui.viewer, ui.viewerFrame]
	ui.viewer = ui.viewerFrame = null
	if (frame === null && visible().some(i => i.id === id)) (ui.selected = new Set([id])), (ui.anchor = id)
	hero(id, frame)?.scrollIntoView({ block: "nearest" })
	morph($("#viewer .stage img"), () => (render(), hero(id, frame)))
}
// After placing or excluding in the viewer, show the next item, or the previous one at the end.
const step = act => {
	const list = browsing()
	const n = list.indexOf(ui.viewer)
	act()
	ui.viewer = list[n + 1] ?? (browsing().includes(ui.viewer) ? ui.viewer : (list[n - 1] ?? null))
	if (!ui.viewer) ui.viewerFrame = null
	render()
}

// Events

const ids = el => {
	const id = el.dataset.id
	return ui.selected.has(id) ? [...ui.selected] : [id]
}

const status = text => ($("#save").textContent = text)
let toastTimer
const toast = text => {
	$("#toast").textContent = text
	$("#toast").classList.add("show")
	clearTimeout(toastTimer)
	toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 4000)
}

document.addEventListener("click", e => {
	const t = e.target.closest("button, .tile, .card, .slot")
	if (!t) return

	if (t.dataset.filter) (ui.filter = t.dataset.filter), ui.selected.clear()
	else if (t.dataset.kind) ui.kind = t.dataset.kind
	else if (t.dataset.layout) return setLayout(t.dataset.layout)
	else if (t.dataset.main) return makeMain(Number(t.dataset.main))
	else if (t.dataset.unplace) return unplace([t.dataset.unplace])
	else if (t.dataset.mode) return setStill(t.dataset.mode === "still")
	else if (t.dataset.op) {
		if (t.dataset.op === "delete" && plan.frames[ui.frame].items.length && !confirm("Delete this frame? Its items go back to unplaced.")) return
		return frameOp(t.dataset.op, ui.frame)
	} else if (t.dataset.action) {
		const a = t.dataset.action
		if (a === "next-empty") return place([...ui.selected], nextEmpty())
		if (a === "burst") return place([...ui.selected], BURST)
		if (a === "exclude") return exclude([...ui.selected])
		if (a === "unplace") return unplace([...ui.selected])
		if (a === "clear") ui.selected.clear()
		if (a === "back") (ui.frame = null), (ui.playing = false)
		if (a === "prev") ui.frame--, (ui.bubble = 0)
		if (a === "next") ui.frame++, (ui.bubble = 0)
		if (a === "frame-play") ui.playing = !ui.playing
		if (a === "reset-composer") return resetComposer()
		if (a === "swap-main") return makeMain(ui.bubble + 1)
		if (a === "add-frame") return mutate(() => plan.frames.push({ title: "", notes: "", items: [] }))
		if (a === "remove-frame") {
			if (!blank(plan.frames.at(-1) ?? {})) return toast("The last frame has content. Delete it from its frame view instead.")
			return mutate(() => plan.frames.pop())
		}
		if (a === "prune") {
			const n = plan.frames.filter(blank).length
			if (!n) return toast("No empty frames to remove.")
			if (!confirm(`Remove ${n} empty frames? The rest keep their order.`)) return
			ui.frame = null
			return mutate(() => (plan.frames = plan.frames.filter(f => !blank(f))))
		}
		if (a === "play-live") return playLive()
		if (a === "toggle-play") return togglePlay()
		if (a === "reset-trim") return editEntry(x => delete x.trim)
		if (a === "close-viewer") return closeViewer()
		if (a === "sync") return sync()
	} else if (t.classList.contains("tile")) {
		const id = t.dataset.id
		const order = visible().map(i => i.id)
		// The second click of a double-click keeps the item selected for the viewer.
		if (e.detail > 1) ui.selected = new Set([id])
		else if (e.shiftKey && ui.anchor) {
			const [a, b] = [order.indexOf(ui.anchor), order.indexOf(id)].sort((x, y) => x - y)
			order.slice(a, b + 1).forEach(x => ui.selected.add(x))
		} else if (e.metaKey || e.ctrlKey) ui.selected.has(id) ? ui.selected.delete(id) : ui.selected.add(id)
		else ui.selected = ui.selected.size === 1 && ui.selected.has(id) ? new Set() : new Set([id])
		ui.anchor = id
		return renderSelection()
	} else if (t.classList.contains("card")) ui.frame = frameKey(t.dataset.frame)
	else return
	render()
})

document.addEventListener("dblclick", e => {
	const t = e.target.closest(".tile, .slot, #preview .cell, #preview .bubble")
	if (t?.dataset.id) openViewer(t.dataset.id, t.classList.contains("tile") ? null : ui.frame)
})

// Clicking anywhere but the picture or a control closes the viewer. Videos fill the whole stage, so the
// still's box (same aspect ratio) tells the picture apart from the letterbox around it.
$("#viewer").addEventListener("click", e => {
	if (e.target.closest("button, label, .trim")) return
	const r = $("#viewer .stage img")?.getBoundingClientRect()
	if (!r || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeViewer()
})

document.addEventListener("input", e => {
	if (e.target.id === "bubble-size") {
		const f = section(ui.frame)
		const { kind, bubbles } = resolveLayout(f, byId)
		const size = round3(Number(e.target.value) / 100)
		const bi = ui.bubble
		const el = $(`#preview .bubble[data-bubble="${bi}"]`)
		if (el) el.style.width = `${(size * 100).toFixed(2)}%`
		if (!e.target.dataset.dirty) remember(snapshot()), (e.target.dataset.dirty = "1")
		f.layout = { ...(f.layout ?? {}), kind, bubbles: bubbles.map((b, i) => (i === bi ? { ...b, size } : b)) }
		const card = $(`.card[data-frame="${ui.frame}"] .mosaic`)
		if (card) card.innerHTML = renderFrameCanvas(f, byId, src)
		save()
	}
	if (e.target.id === "title" || e.target.id === "notes") {
		// Typing is one undo step per field focus, not per keystroke.
		if (!e.target.dataset.dirty) remember(snapshot()), (e.target.dataset.dirty = "1")
		section(ui.frame)[e.target.id] = e.target.value
		if (e.target.id === "title") $(`.card[data-frame="${ui.frame}"] .meta span`).textContent = e.target.value
		save()
	}
})

document.addEventListener("focusout", e => delete e.target.dataset?.dirty)

$("#count").addEventListener("change", e => {
	const n = Math.min(500, Math.max(1, Math.floor(Number(e.target.value)) || 1))
	const frames = plan.frames
	if (n === frames.length) return
	// Shrinking only drops empty frames from the end, so content is never lost.
	const keep = Math.max(n, frames.findLastIndex(f => !blank(f)) + 1)
	if (keep > n) toast(`Frame ${keep} has content, so the board stops at ${keep}. Use Remove empty or delete frames first.`)
	mutate(() => {
		while (frames.length < n) frames.push({ title: "", notes: "", items: [] })
		frames.length = Math.max(keep, Math.min(frames.length, n))
		if (ui.frame >= frames.length) ui.frame = null
	})
})
$("#target").addEventListener("change", e => mutate(() => (plan.target = Math.max(1, Math.floor(Number(e.target.value)) || 1))))

const resize = px => document.documentElement.style.setProperty("--tile", `${px}px`)
$("#size").addEventListener("input", e => (resize(e.target.value), keepView()))

const playLive = () => {
	const v = $("#viewer video.live")
	if (!v) return
	if (clip?.moving) return (v.currentTime = clip.start), v.play().catch(() => {})
	v.currentTime = 0
	v.classList.add("on")
	v.play().catch(() => {})
	v.onended = () => v.classList.remove("on")
}

// Hovering a Live Photo or video plays its motion in place.
document.addEventListener("mouseover", e => {
	const t = e.target.closest(".tile, .slot")
	const item = t && byId.get(t.dataset.id)
	if (!item?.proxy || t.querySelector("video")) return
	// A placement set to the still doesn't move, and a clipped one loops just its clip.
	const x = entry(item.id)
	if (x?.still) return
	const v = Object.assign(document.createElement("video"), { src: src(item.proxy), muted: true, autoplay: true, loop: true, playsInline: true })
	if (x?.trim) {
		v.addEventListener("loadedmetadata", () => (v.currentTime = x.trim.start), { once: true })
		v.ontimeupdate = () => (v.currentTime >= x.trim.end || v.currentTime < x.trim.start - 0.25) && (v.currentTime = x.trim.start)
	}
	t.prepend(v)
	t.addEventListener("mouseleave", () => v.remove(), { once: true })
})

document.addEventListener("keydown", e => {
	const typing = e.target.matches("input:not(.send), textarea")
	if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.target.matches("input, textarea")) {
		e.preventDefault()
		return e.shiftKey ? restore(history.redo, history.undo) : restore(history.undo, history.redo)
	}
	// Esc leaves a field; Enter also leaves the number boxes, which applies them and gives ⌘Z back to the board.
	if (typing) return (e.key === "Escape" || (e.key === "Enter" && e.target.type === "number")) && e.target.blur()
	const target = ui.viewer ? [ui.viewer] : [...ui.selected]

	if (e.target.matches(".send")) {
		if (e.key === "Enter") {
			const n = e.target.value ? Number(e.target.value) : nextEmpty() + 1
			// Up to one past the end, so a typo like 800 can't add hundreds of frames.
			if (!Number.isInteger(n) || n < 1 || n > plan.frames.length + 1)
				return toast(`Type a frame from 1 to ${plan.frames.length + 1}. Add frames first to go further.`)
			if (ui.viewer) return step(() => place(target, n - 1))
			place(target, n - 1)
		}
		if (e.key === "Escape") e.target.blur()
		return
	}
	// ⌘, Ctrl and Option combos belong to the browser, apart from ⌘Z above and ⌘A below.
	if ((e.metaKey || e.ctrlKey || e.altKey) && !(e.key === "a" && !e.altKey && !ui.viewer)) return
	// A digit starts typing a frame number, in the viewer's box or the selection bar's.
	if (/^[0-9]$/.test(e.key) && target.length) return $(ui.viewer ? "#viewer .send" : "#selection .send").focus()
	if (ui.viewer) {
		const list = browsing()
		const n = list.indexOf(ui.viewer)
		if (e.key === "Escape" || e.key === " ") return e.preventDefault(), closeViewer()
		else if (e.key === "ArrowRight" && n < list.length - 1) ui.viewer = list[n + 1]
		else if (e.key === "ArrowLeft" && n > 0) ui.viewer = list[n - 1]
		else if (e.key.toLowerCase() === "l") return playLive()
		else if (e.key.toLowerCase() === "k") return togglePlay()
		else if (e.key.toLowerCase() === "i") return markClip("in")
		else if (e.key.toLowerCase() === "o") return markClip("out")
		else if (e.key.toLowerCase() === "s" && byId.get(ui.viewer).kind === "live") return setStill(!entry(ui.viewer)?.still)
		// Enter and X act and advance, as when sorting the Unplaced list one by one.
		else if (e.key === "Enter") return e.preventDefault(), step(() => place(target, nextEmpty()))
		else if (e.key.toLowerCase() === "b") return step(() => place(target, BURST))
		else if (e.key.toLowerCase() === "x") return step(() => exclude(target))
		else return
		return render()
	}
	if (e.key === "Escape") ui.frame !== null && !ui.selected.size ? (ui.frame = null) : ui.selected.clear()
	// ← and → step through frames while one is open.
	else if (e.key === "ArrowLeft" && ui.frame > 0) ui.frame--
	else if (e.key === "ArrowRight" && ui.frame !== null && ui.frame < plan.frames.length - 1) ui.frame++
	else if (e.key.toLowerCase() === "x" && target.length) return exclude(target)
	else if (e.key === "Enter" && target.length && !e.target.matches("button")) return place(target, nextEmpty())
	else if (e.key.toLowerCase() === "b" && target.length) return place(target, BURST)
	else if ((e.key === "Backspace" || e.key === "Delete") && target.length) return unplace(target)
	else if (e.key === "a" && (e.metaKey || e.ctrlKey)) e.preventDefault(), (ui.selected = new Set(visible().map(i => i.id)))
	else if (e.key === " " && ui.selected.size === 1 && !e.target.matches("button, input")) return e.preventDefault(), openViewer([...ui.selected][0])
	else return
	render()
})

// Drag and drop: library → frame card, frame slots → card / other slot / library.

let fromSlot, dragFrame = null
document.addEventListener("dragstart", e => {
	const card = e.target.closest(".card")
	if (card) {
		dragFrame = Number(card.dataset.frame)
		e.dataTransfer.setData("text/plain", "")
		e.dataTransfer.effectAllowed = "move"
		return
	}
	dragFrame = null
	const t = e.target.closest(".tile, .slot")
	if (!t?.dataset.id) return
	fromSlot = t.classList.contains("slot")
	const dragged = t.classList.contains("tile") ? ids(t) : [t.dataset.id]
	e.dataTransfer.setData("text/plain", JSON.stringify(dragged))
	e.dataTransfer.effectAllowed = "move"
	if (dragged.length > 1) {
		const ghost = Object.assign(document.createElement("div"), { className: "ghost", textContent: `${dragged.length} items` })
		document.body.append(ghost)
		e.dataTransfer.setDragImage(ghost, 20, 20)
		setTimeout(() => ghost.remove())
	}
})

document.addEventListener("dragend", () => ((dragFrame = null), unmark()))

// The burst card takes dropped items but not frames: it is not a frame and never moves.
const zone = e => e.target.closest(dragFrame === null ? ".card, .slot, #slots, #library" : ".card:not(.burst)")
// A frame dragged near a card's left or right edge goes into the gap there; anywhere else lands on the card.
const spot = (e, z) => {
	if (dragFrame === null) return "over"
	const r = z.getBoundingClientRect()
	const x = (e.clientX - r.left) / r.width
	return x < 0.25 ? "gap-before" : x > 0.75 ? "gap-after" : "over"
}
const marks = ["over", "gap-before", "gap-after"]
const unmark = () => document.querySelectorAll(".over, .gap-before, .gap-after").forEach(x => x.classList.remove(...marks))

document.addEventListener("dragover", e => {
	const z = zone(e)
	if (!z) return
	e.preventDefault()
	const s = spot(e, z)
	if (z.classList.contains(s)) return
	unmark()
	// No mark where dropping would change nothing, like the gaps either side of the dragged card.
	if (dragFrame === null || !noMove(dragFrame, Number(z.dataset.frame), s)) z.classList.add(s)
})
document.addEventListener("dragleave", e => {
	if (!e.relatedTarget || !zone(e)?.contains(e.relatedTarget)) zone(e)?.classList.remove(...marks)
})
document.addEventListener("drop", e => {
	const z = zone(e)
	unmark()
	if (!z) return
	e.preventDefault()
	if (dragFrame !== null) return moveFrame(dragFrame, Number(z.dataset.frame), spot(e, z))
	const dropped = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
	if (!dropped.length) return
	if (z.id === "library") return fromSlot && unplace(dropped)
	if (z.classList.contains("card")) return place(dropped, frameKey(z.dataset.frame))

	// Dropping on a slot inserts before it, counting only the items that stay in this frame.
	const frame = section(ui.frame)
	const before = z.classList.contains("slot") ? frame.items.slice(0, Number(z.dataset.index)).filter(x => !dropped.includes(x.id)).length : undefined
	assign(dropped, ui.frame, before)
	ui.selected.clear()
	render()
})

// The filter, tile size and open frame survive a reload. Storage can be unavailable, so it is best effort.
const keepView = () => {
	try {
		localStorage.setItem("organizer-view", JSON.stringify({ filter: ui.filter, kind: ui.kind, frame: ui.frame, size: $("#size").value }))
	} catch {}
}
try {
	const saved = JSON.parse(localStorage.getItem("organizer-view") ?? "{}")
	Object.assign(ui, { filter: saved.filter ?? ui.filter, kind: saved.kind ?? ui.kind, frame: saved.frame ?? null })
	if (saved.size) ($("#size").value = saved.size), resize(saved.size)
} catch {}

load()
