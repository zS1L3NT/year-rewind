import { ImageOff } from "lucide-react"
import { memo, useEffect, useRef, useState } from "react"
import { burstStillUrl } from "@/lib/burst"
import { computePanOverflow, layoutCapacity, resolveLayout } from "@/lib/layouts"
import { analyzeFrameTiming } from "@/lib/rewindTiming"
import type { BubbleConfig, Frame, FrameItem, LibraryItem } from "@/lib/types"
import { clamp, cn, exposureFilter, mediaSrc, round3 } from "@/lib/utils"

interface FrameCanvasProps {
	frame: Frame
	byId: Map<string, LibraryItem>
	interactive?: boolean
	playing?: boolean
	beatControlled?: boolean
	/** Beat whose per-clip speeds play while `beatControlled` */
	frameIdx?: number
	bubblePanMode?: boolean
	/** Render every slot as a still image (honoring `stillTime`), used by burst & closing cards */
	stillOnly?: boolean
	/** Container width/height ratio (default 9/16; burst cards pass 580/760) */
	aspectRatio?: number
	/** When `stillOnly` is active, mount a live paused <video> for this slot so StillFramePicker can scrub smoothly */
	scrubbingSlot?: number | null
	/** Initial time to seek the scrubbing video to on mount */
	scrubTime?: number | null
	onScrubVideoRef?: (el: HTMLVideoElement | null) => void
	selectedSlot?: number | null
	onSelectSlot?: (idx: number) => void
	onUpdateFocus?: (slotIdx: number, focus: { x: number; y: number } | undefined) => void
	onUpdateBubble?: (bubbleIdx: number, bubble: BubbleConfig, kind: string, allBubbles: BubbleConfig[], skipHistory?: boolean) => void
	onOpenViewer?: (itemId: string) => void
	/** Rendered interpolation previews by item id: one beat at 60fps, played instead of the trimmed proxy */
	interpolated?: Map<string, { src: string; duration: number }>
}

const mediaStyle = (item: FrameItem): React.CSSProperties => {
	const fx = (item.focus?.x ?? 0.5) * 100
	const fy = (item.focus?.y ?? 0.5) * 100
	const zoom = item.zoom && item.zoom > 1 ? item.zoom : 1
	const pos = `${fx.toFixed(2)}% ${fy.toFixed(2)}%`
	return {
		objectPosition: pos,
		transformOrigin: pos,
		transform: zoom > 1 ? `scale(${zoom})` : undefined,
		filter: exposureFilter(item.exposure)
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

function SafeMediaImage({
	item,
	entry,
	stillOnly,
	interactive,
	style
}: {
	item: LibraryItem
	entry: FrameItem
	stillOnly: boolean
	interactive: boolean
	style: React.CSSProperties
}) {
	const primary = stillOnly ? burstStillUrl(item, entry, interactive) : mediaSrc(interactive ? item.view : item.thumb)
	const fallback = mediaSrc(item.thumb)
	const [srcUrl, setSrcUrl] = useState(primary)
	const [broken, setBroken] = useState(false)

	useEffect(() => {
		setSrcUrl(primary)
		setBroken(false)
	}, [primary])

	if (broken) {
		return (
			<div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-900 p-2 text-center text-muted-foreground">
				<ImageOff className="h-4 w-4 opacity-70" />
				<span className="max-w-full truncate text-[10px]">Preview unavailable</span>
				<span className="max-w-full truncate font-mono text-[9px] opacity-60">{item.filename}</span>
			</div>
		)
	}

	return (
		<img
			src={srcUrl}
			style={style}
			loading={interactive ? "eager" : "lazy"}
			draggable={false}
			alt=""
			onError={() => {
				if (srcUrl !== fallback) setSrcUrl(fallback)
				else setBroken(true)
			}}
			className="pointer-events-none absolute inset-0 block h-full w-full object-cover select-none"
		/>
	)
}

// Outer-corner radius classes so the inset selection ring smoothly follows #studio-canvas's rounded-2xl corners.
const outerCornerClass = (base: string, idx: number) => {
	if (base === "full") return idx === 0 ? "rounded-2xl" : ""
	if (base === "stack-2") return idx === 0 ? "rounded-t-2xl" : "rounded-b-2xl"
	if (base === "cols-2") return idx === 0 ? "rounded-l-2xl" : "rounded-r-2xl"
	if (base === "rows-3" || base === "sandwich") return idx === 0 ? "rounded-t-2xl" : idx === 2 ? "rounded-b-2xl" : ""
	if (base === "cols-3") return idx === 0 ? "rounded-l-2xl" : idx === 2 ? "rounded-r-2xl" : ""
	if (base === "h-top") return idx === 0 ? "rounded-t-2xl" : idx === 1 ? "rounded-bl-2xl" : "rounded-br-2xl"
	if (base === "h-bottom") return idx === 0 ? "rounded-tl-2xl" : idx === 1 ? "rounded-tr-2xl" : "rounded-b-2xl"
	if (base === "v-left") return idx === 0 ? "rounded-l-2xl" : idx === 1 ? "rounded-tr-2xl" : "rounded-br-2xl"
	if (base === "v-right") return idx === 0 ? "rounded-tl-2xl" : idx === 1 ? "rounded-bl-2xl" : "rounded-r-2xl"
	if (base === "grid-2x2") return ["rounded-tl-2xl", "rounded-tr-2xl", "rounded-bl-2xl", "rounded-br-2xl"][idx] ?? ""
	if (base === "h-top-l") return idx === 0 ? "rounded-t-2xl" : idx === 2 ? "rounded-bl-2xl" : idx === 3 ? "rounded-br-2xl" : ""
	if (base === "h-top-r") return idx === 0 ? "rounded-t-2xl" : idx === 1 ? "rounded-bl-2xl" : idx === 3 ? "rounded-br-2xl" : ""
	if (base === "h-bottom-l") return idx === 0 ? "rounded-tl-2xl" : idx === 1 ? "rounded-tr-2xl" : idx === 3 ? "rounded-b-2xl" : ""
	if (base === "rows-4") return idx === 0 ? "rounded-t-2xl" : idx === 3 ? "rounded-b-2xl" : ""
	if (base === "cols-3-2") return idx === 0 ? "rounded-tl-2xl" : idx === 2 ? "rounded-bl-2xl" : idx === 3 ? "rounded-tr-2xl" : idx === 4 ? "rounded-br-2xl" : ""
	if (base === "cols-2-3") return idx === 0 ? "rounded-tl-2xl" : idx === 1 ? "rounded-bl-2xl" : idx === 2 ? "rounded-tr-2xl" : idx === 4 ? "rounded-br-2xl" : ""
	if (base === "h-top-4") return idx === 0 ? "rounded-t-2xl" : idx === 3 ? "rounded-bl-2xl" : idx === 4 ? "rounded-br-2xl" : ""
	if (base === "h-bottom-4") return idx === 0 ? "rounded-tl-2xl" : idx === 1 ? "rounded-tr-2xl" : idx === 4 ? "rounded-b-2xl" : ""
	if (base === "grid-2x3") return idx === 0 ? "rounded-tl-2xl" : idx === 1 ? "rounded-tr-2xl" : idx === 4 ? "rounded-bl-2xl" : idx === 5 ? "rounded-br-2xl" : ""
	if (base === "grid-3x2") return idx === 0 ? "rounded-tl-2xl" : idx === 2 ? "rounded-tr-2xl" : idx === 3 ? "rounded-bl-2xl" : idx === 5 ? "rounded-br-2xl" : ""
	return ""
}

function FrameCanvasInner({
	frame,
	byId,
	interactive = false,
	playing = false,
	beatControlled = false,
	frameIdx,
	bubblePanMode = false,
	stillOnly = false,
	aspectRatio = 9 / 16,
	scrubbingSlot = null,
	scrubTime = null,
	onScrubVideoRef,
	selectedSlot = null,
	onSelectSlot,
	onUpdateFocus,
	onUpdateBubble,
	onOpenViewer,
	interpolated
}: FrameCanvasProps) {
	const containerRef = useRef<HTMLDivElement>(null)
	const [draggingSlot, setDraggingSlot] = useState<number | null>(null)
	const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({ x: false, y: false })

	const shown = frame.items.filter(x => byId.has(x.id))
	const { kind, base, cellCount, bubbles } = resolveLayout(frame, byId)
	const hasBubbles = bubbles.length > 0
	// In beat mode every clip plays at the speed that fits its trim into the beat; otherwise in real time.
	const beatSpeeds = new Map(
		beatControlled && frameIdx !== undefined ? analyzeFrameTiming(frame, byId, frameIdx).clips.map(c => [c.id, c.finalBeatSpeed]) : []
	)

	// Non-passive native wheel listener for smooth bubble resizing with normalized magnitude and grouped Undo.
	const wheelStateRef = useRef({ interactive, bubbles, kind, cellCount, aspectRatio, onSelectSlot, onUpdateBubble })
	wheelStateRef.current = { interactive, bubbles, kind, cellCount, aspectRatio, onSelectSlot, onUpdateBubble }
	const wheelGestureRef = useRef<{ active: boolean; timer: ReturnType<typeof setTimeout> | null }>({ active: false, timer: null })

	useEffect(() => {
		const el = containerRef.current
		if (!el || !interactive) return
		const onWheel = (e: WheelEvent) => {
			const { bubbles: curBubbles, kind: curKind, cellCount: curCells, aspectRatio: ar, onSelectSlot: sel, onUpdateBubble: upd } = wheelStateRef.current
			const bubbleEl = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-bubble]")
			if (!bubbleEl || !upd) return
			// Ignore pure horizontal scrolls (deltaY === 0) so trackpad horizontal gestures never shrink bubbles.
			if (e.deltaY === 0) return
			e.preventDefault()
			const bi = Number(bubbleEl.dataset.bubble)
			sel?.(curCells + bi)
			const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1
			const delta = clamp(-e.deltaY * scale * 0.0005, -0.025, 0.025)
			if (Math.abs(delta) < 0.0005) return
			const skipHistory = wheelGestureRef.current.active
			wheelGestureRef.current.active = true
			if (wheelGestureRef.current.timer) clearTimeout(wheelGestureRef.current.timer)
			wheelGestureRef.current.timer = setTimeout(() => {
				wheelGestureRef.current.active = false
			}, 450)
			const next = clampBubble({ ...curBubbles[bi], size: curBubbles[bi].size + delta }, ar)
			upd(bi, next, curKind, curBubbles, skipHistory)
		}
		el.addEventListener("wheel", onWheel, { passive: false })
		return () => {
			el.removeEventListener("wheel", onWheel)
			if (wheelGestureRef.current.timer) clearTimeout(wheelGestureRef.current.timer)
		}
	}, [interactive])

	// Sync play/pause, per-clip playbackRate (data-speed), & trim looping on all mounted videos inside the 9:16 stage.
	useEffect(() => {
		if (!interactive || stillOnly || !containerRef.current) return
		const videos = containerRef.current.querySelectorAll("video")
		const cleanups: (() => void)[] = []
		videos.forEach(v => {
			const start = Number(v.dataset.start) || 0
			const end = Number(v.dataset.end) || 0
			const speed = Number(v.dataset.speed) || 1
			v.playbackRate = clamp(speed, 0.25, 16)
			const onLoaded = () => {
				v.playbackRate = clamp(speed, 0.25, 16)
				if (start > 0 && v.currentTime < start) v.currentTime = start
			}
			const onTime = () => {
				if (v.paused || end <= start) return
				if (beatControlled) {
					// In beat mode, hold on the final frame until the master beat loop restarts all clips together.
					if (v.currentTime >= end - 0.02) {
						v.pause()
						v.currentTime = Math.max(start, end - 0.02)
					}
					return
				}
				if (v.currentTime >= end - 0.02 || v.currentTime < start - 0.25) v.currentTime = start
			}
			v.addEventListener("loadedmetadata", onLoaded, { once: true })
			v.addEventListener("timeupdate", onTime)
			if (playing) {
				if (v.readyState >= 1 && (v.currentTime < start || (end > start && v.currentTime >= end - 0.05))) {
					v.currentTime = start
				}
				v.play().catch(() => {})
			} else {
				v.pause()
			}
			cleanups.push(() => {
				v.removeEventListener("loadedmetadata", onLoaded)
				v.removeEventListener("timeupdate", onTime)
			})
		})
		return () => cleanups.forEach(fn => fn())
	}, [interactive, playing, beatControlled, frameIdx, frame, interpolated])

	if (!shown.length) return null

	const handlePointerDown = (e: React.PointerEvent) => {
		if (!interactive || e.button !== 0 || !containerRef.current) return
		const target = e.target as HTMLElement
		const bubbleEl = target.closest<HTMLElement>("[data-bubble]")
		const cellEl = target.closest<HTMLElement>("[data-cell]")
		if (!cellEl) return

		const slotIdx = Number(cellEl.dataset.cell)
		onSelectSlot?.(slotIdx)

		const isBubbleMove = Boolean(bubbleEl) && !e.shiftKey && !bubblePanMode
		const stageRect = containerRef.current.getBoundingClientRect()
		const startX = e.clientX
		const startY = e.clientY
		const pointerId = e.pointerId
		let moved = false
		let captured = false

		const ensureCapture = () => {
			if (!captured && containerRef.current) {
				try {
					containerRef.current.setPointerCapture(pointerId)
					captured = true
				} catch {}
			}
		}

		if (isBubbleMove && bubbleEl) {
			const bi = Number(bubbleEl.dataset.bubble)
			const orig = { ...bubbles[bi] }
			let cur = { ...orig }

			const onMove = (ev: PointerEvent) => {
				const dxPx = ev.clientX - startX
				const dyPx = ev.clientY - startY
				if (!moved && Math.hypot(dxPx, dyPx) < 3) return
				if (!moved) {
					moved = true
					ensureCapture()
					setDraggingSlot(slotIdx)
				}

				const clamped = clampBubble({
					...orig,
					x: orig.x + dxPx / stageRect.width,
					y: orig.y + dyPx / stageRect.height
				}, aspectRatio)
				let nx = clamped.x
				let ny = clamped.y

				const snapX = Math.abs(nx - 0.5) < 0.018
				const snapY = Math.abs(ny - 0.5) < 0.018
				if (snapX) nx = 0.5
				if (snapY) ny = 0.5
				setSnapGuides({ x: snapX, y: snapY })

				cur = { ...clamped, x: round3(nx), y: round3(ny) }
				bubbleEl.style.left = `${(cur.x * 100).toFixed(2)}%`
				bubbleEl.style.top = `${(cur.y * 100).toFixed(2)}%`
			}

			const onUp = () => {
				window.removeEventListener("pointermove", onMove)
				window.removeEventListener("pointerup", onUp)
				window.removeEventListener("pointercancel", onUp)
				if (captured && containerRef.current?.hasPointerCapture(pointerId)) {
					containerRef.current.releasePointerCapture(pointerId)
				}
				setDraggingSlot(null)
				setSnapGuides({ x: false, y: false })
				if (moved) onUpdateBubble?.(bi, cur, kind, bubbles)
			}

			window.addEventListener("pointermove", onMove)
			window.addEventListener("pointerup", onUp)
			window.addEventListener("pointercancel", onUp)
			return
		}

		// 1:1 exact pixel drag-to-pan crop inside a cell (or Shift-drag / Pan-mode inside a bubble).
		const itemEntry = shown[slotIdx]
		const libItem = itemEntry ? byId.get(itemEntry.id) : undefined
		if (!itemEntry || !libItem) return

		const cRect = cellEl.getBoundingClientRect()
		const imgEl = cellEl.querySelector("img")
		const mediaW = imgEl?.naturalWidth || libItem.width
		const mediaH = imgEl?.naturalHeight || libItem.height
		const zoom = itemEntry.zoom && itemEntry.zoom > 1 ? itemEntry.zoom : 1
		const { overflowX, overflowY } = computePanOverflow(cRect.width, cRect.height, mediaW, mediaH, zoom)

		const orig = { x: itemEntry.focus?.x ?? 0.5, y: itemEntry.focus?.y ?? 0.5 }
		let cur = { ...orig }
		const mediaEls = [...cellEl.querySelectorAll<HTMLElement>("img, video")]
		let rafId = 0
		let pendingEv: PointerEvent | null = null

		const applyDragTransform = (ev: PointerEvent) => {
			const dx = ev.clientX - startX
			const dy = ev.clientY - startY
			const nextX = overflowX > 0.5 ? round3(clamp(orig.x - dx / overflowX, 0, 1)) : orig.x
			const nextY = overflowY > 0.5 ? round3(clamp(orig.y - dy / overflowY, 0, 1)) : orig.y
			cur = { x: nextX, y: nextY }

			// GPU compositor translate3d avoids re-rasterizing H.264 video frames on every pointermove.
			const tx = -(cur.x - orig.x) * overflowX
			const ty = -(cur.y - orig.y) * overflowY
			const transform = zoom > 1 ? `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${zoom})` : `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`
			for (const el of mediaEls) {
				el.style.willChange = "transform"
				el.style.transform = transform
			}
		}

		const onMove = (ev: PointerEvent) => {
			const dx = ev.clientX - startX
			const dy = ev.clientY - startY
			if (!moved && Math.hypot(dx, dy) < 3) return
			if (!moved) {
				moved = true
				ensureCapture()
				setDraggingSlot(slotIdx)
			}
			pendingEv = ev
			if (!rafId) {
				rafId = requestAnimationFrame(() => {
					rafId = 0
					if (pendingEv) applyDragTransform(pendingEv)
				})
			}
		}

		const onUp = () => {
			window.removeEventListener("pointermove", onMove)
			window.removeEventListener("pointerup", onUp)
			window.removeEventListener("pointercancel", onUp)
			if (rafId) cancelAnimationFrame(rafId)
			if (captured && containerRef.current?.hasPointerCapture(pointerId)) {
				containerRef.current.releasePointerCapture(pointerId)
			}
			// Commit final object-position and clear temporary drag translate before React re-renders.
			const pos = `${(cur.x * 100).toFixed(2)}% ${(cur.y * 100).toFixed(2)}%`
			for (const el of mediaEls) {
				el.style.willChange = ""
				el.style.objectPosition = pos
				el.style.transformOrigin = pos
				el.style.transform = zoom > 1 ? `scale(${zoom})` : ""
			}
			setDraggingSlot(null)
			if (!moved) return
			if (Math.abs(cur.x - 0.5) < 0.015 && Math.abs(cur.y - 0.5) < 0.015) onUpdateFocus?.(slotIdx, undefined)
			else onUpdateFocus?.(slotIdx, cur)
		}

		window.addEventListener("pointermove", onMove)
		window.addEventListener("pointerup", onUp)
		window.addEventListener("pointercancel", onUp)
	}

	const renderMedia = (x: FrameItem, m: LibraryItem, slotIdx: number) => {
		const style = mediaStyle(x)
		const showScrubVideo = stillOnly && interactive && scrubbingSlot === slotIdx && Boolean(m.proxy)
		const showVideo = !stillOnly && interactive && Boolean(m.proxy) && !x.still
		const interp = interpolated?.get(x.id)
		return (
			<>
				<SafeMediaImage item={m} entry={x} stillOnly={stillOnly} interactive={interactive} style={style} />
				{showScrubVideo && m.proxy && (
					<video
						key={`scrub-${x.id}`}
						ref={onScrubVideoRef}
						data-slot={slotIdx}
						src={mediaSrc(m.proxy)}
						style={style}
						preload="auto"
						muted
						playsInline
						onLoadedMetadata={e => {
							const targetT = scrubTime ?? x.stillTime ?? 0
							if (targetT > 0) e.currentTarget.currentTime = Math.min(e.currentTarget.duration || targetT, targetT)
						}}
						className="pointer-events-none absolute inset-0 z-[1] block h-full w-full object-cover"
					/>
				)}
				{showVideo && m.proxy && interp && (
					<video
						key={interp.src}
						data-slot={slotIdx}
						data-interp
						src={mediaSrc(interp.src)}
						data-start={0}
						data-end={interp.duration}
						data-speed={1}
						style={style}
						preload="auto"
						muted
						loop={!beatControlled}
						playsInline
						className="pointer-events-none absolute inset-0 z-[1] block h-full w-full object-cover"
					/>
				)}
				{showVideo && m.proxy && !interp && (
					<video
						key={`proxy-${x.id}`}
						data-slot={slotIdx}
						src={mediaSrc(m.proxy)}
						data-start={x.trim?.start ?? 0}
						data-end={x.trim?.end ?? m.duration ?? 0}
						data-speed={beatSpeeds.get(x.id) ?? 1}
						style={style}
						preload="auto"
						muted
						loop={!beatControlled}
						playsInline
						className="pointer-events-none absolute inset-0 z-[1] block h-full w-full object-cover"
					/>
				)}
			</>
		)
	}

	const renderCell = (idx: number) => {
		const x = shown[idx]
		if (!x) return null
		const m = byId.get(x.id)
		if (!m) return null
		const isSelected = interactive && selectedSlot === idx
		const isDragging = interactive && draggingSlot === idx
		return (
			<div
				key={x.id}
				data-cell={idx}
				data-id={x.id}
				onDoubleClick={() => interactive && onOpenViewer?.(x.id)}
				className={cn(
					"relative h-full w-full overflow-hidden bg-zinc-950 select-none",
					interactive && "cursor-grab active:cursor-grabbing"
				)}
			>
				{renderMedia(x, m, idx)}
				{interactive && (
					<span
						className={cn(
							"pointer-events-none absolute z-[4] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums backdrop-blur-sm transition-colors",
							idx === 0 ? "left-2 top-2 rounded-[8px]" : "left-1.5 top-1.5 rounded-[5px]",
							isSelected ? "bg-primary text-primary-foreground shadow" : "bg-black/60 text-white/90"
						)}
					>
						{cellCount === 1 && hasBubbles && idx === 0 ? "Main" : idx + 1}
					</span>
				)}
				{isDragging && (
					<div className="pointer-events-none absolute inset-0 z-[3] grid grid-cols-3 grid-rows-3">
						{Array.from({ length: 9 }).map((_, gi) => (
							<div key={gi} className="border border-white/25" />
						))}
					</div>
				)}
				{isSelected && (
					<div
						className={cn(
							"pointer-events-none absolute inset-0 z-[4] ring-2 ring-inset ring-primary shadow-[inset_0_0_0_1px_rgba(0,0,0,0.4)]",
							outerCornerClass(base, idx)
						)}
					/>
				)}
			</div>
		)
	}

	const renderBaseGrid = () => {
		if (base === "h-top") {
			return (
				<div className="comp comp-h-top">
					{renderCell(0)}
					<div className="sub-2c">
						{renderCell(1)}
						{renderCell(2)}
					</div>
				</div>
			)
		}
		if (base === "h-bottom") {
			return (
				<div className="comp comp-h-bottom">
					<div className="sub-2c">
						{renderCell(0)}
						{renderCell(1)}
					</div>
					{renderCell(2)}
				</div>
			)
		}
		if (base === "v-left") {
			return (
				<div className="comp comp-2c">
					{renderCell(0)}
					<div className="sub-2r">
						{renderCell(1)}
						{renderCell(2)}
					</div>
				</div>
			)
		}
		if (base === "v-right") {
			return (
				<div className="comp comp-2c">
					<div className="sub-2r">
						{renderCell(0)}
						{renderCell(1)}
					</div>
					{renderCell(2)}
				</div>
			)
		}
		if (base === "h-top-l") {
			return (
				<div className="comp comp-h-top-l">
					{renderCell(0)}
					<div className="sub-2c">
						<div className="sub-2r">
							{renderCell(1)}
							{renderCell(2)}
						</div>
						{renderCell(3)}
					</div>
				</div>
			)
		}
		if (base === "h-top-r") {
			return (
				<div className="comp comp-h-top-l">
					{renderCell(0)}
					<div className="sub-2c">
						{renderCell(1)}
						<div className="sub-2r">
							{renderCell(2)}
							{renderCell(3)}
						</div>
					</div>
				</div>
			)
		}
		if (base === "h-bottom-l") {
			return (
				<div className="comp comp-h-bottom-l">
					<div className="sub-2c">
						{renderCell(0)}
						<div className="sub-2r">
							{renderCell(1)}
							{renderCell(2)}
						</div>
					</div>
					{renderCell(3)}
				</div>
			)
		}
		if (base === "cols-3-2") {
			return (
				<div className="comp comp-2c">
					<div className="sub-3r">
						{renderCell(0)}
						{renderCell(1)}
						{renderCell(2)}
					</div>
					<div className="sub-2r">
						{renderCell(3)}
						{renderCell(4)}
					</div>
				</div>
			)
		}
		if (base === "cols-2-3") {
			return (
				<div className="comp comp-2c">
					<div className="sub-2r">
						{renderCell(0)}
						{renderCell(1)}
					</div>
					<div className="sub-3r">
						{renderCell(2)}
						{renderCell(3)}
						{renderCell(4)}
					</div>
				</div>
			)
		}
		if (base === "h-top-4") {
			return (
				<div className="comp comp-h-top-4">
					{renderCell(0)}
					<div className="sub-2x2">
						{renderCell(1)}
						{renderCell(2)}
						{renderCell(3)}
						{renderCell(4)}
					</div>
				</div>
			)
		}
		if (base === "h-bottom-4") {
			return (
				<div className="comp comp-h-bottom-4">
					<div className="sub-2x2">
						{renderCell(0)}
						{renderCell(1)}
						{renderCell(2)}
						{renderCell(3)}
					</div>
					{renderCell(4)}
				</div>
			)
		}

		const limit = layoutCapacity(kind)
		return (
			<div className={`comp comp-${base}`}>
				{shown.slice(0, cellCount).map((_, idx) => renderCell(idx))}
				{!interactive && shown.length > limit && (
					<span className="absolute bottom-1 right-1 z-[4] rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
						+{shown.length - limit}
					</span>
				)}
			</div>
		)
	}

	const renderBubbles = () =>
		bubbles.map((b, bi) => {
			const slotIdx = cellCount + bi
			const x = shown[slotIdx]
			const m = x ? byId.get(x.id) : undefined
			if (!x || !m) return null
			const isSelected = interactive && selectedSlot === slotIdx
			const clamped = clampBubble(b, aspectRatio)
			return (
				<div
					key={x.id}
					data-bubble={bi}
					data-cell={slotIdx}
					data-id={x.id}
					onDoubleClick={ev => {
						ev.stopPropagation()
						if (interactive) onOpenViewer?.(x.id)
					}}
					style={{
						left: `${(clamped.x * 100).toFixed(2)}%`,
						top: `${(clamped.y * 100).toFixed(2)}%`,
						width: `${(clamped.size * 100).toFixed(2)}%`
					}}
					className={cn(
						"absolute z-[5] aspect-square -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full bg-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.55)] select-none",
						interactive ? (bubblePanMode ? "cursor-grab border-[2.5px]" : "cursor-move border-[2.5px]") : "border-[1.5px]",
						isSelected ? "border-primary ring-2 ring-primary/40" : "border-white/90"
					)}
				>
					{renderMedia(x, m, slotIdx)}
					{interactive && (
						<span
							className={cn(
								"pointer-events-none absolute bottom-1.5 left-1/2 z-[4] -translate-x-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums backdrop-blur-sm",
								isSelected ? "bg-primary text-primary-foreground" : "bg-black/65 text-white"
							)}
						>
							B{bi + 1}
						</span>
					)}
				</div>
			)
		})

	return (
		<div
			ref={containerRef}
			onPointerDown={handlePointerDown}
			style={{ ["--gap" as string]: interactive ? "3px" : "2px" }}
			className="relative h-full w-full touch-none select-none overflow-hidden bg-black"
		>
			{renderBaseGrid()}
			{hasBubbles && renderBubbles()}

			{interactive && snapGuides.x && (
				<div className="pointer-events-none absolute inset-y-0 left-1/2 z-10 w-px bg-primary/90 shadow-[0_0_6px_rgba(255,159,10,0.8)]" />
			)}
			{interactive && snapGuides.y && (
				<div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-px bg-primary/90 shadow-[0_0_6px_rgba(255,159,10,0.8)]" />
			)}
		</div>
	)
}

export const FrameCanvas = memo(
	FrameCanvasInner,
	(prev, next) =>
		prev.frame.items === next.frame.items &&
		prev.frame.layout === next.frame.layout &&
		prev.byId === next.byId &&
		prev.interactive === next.interactive &&
		prev.stillOnly === next.stillOnly &&
		prev.aspectRatio === next.aspectRatio &&
		(!next.interactive ||
			(prev.playing === next.playing &&
				prev.beatControlled === next.beatControlled &&
				prev.frameIdx === next.frameIdx &&
				prev.bubblePanMode === next.bubblePanMode &&
				prev.scrubbingSlot === next.scrubbingSlot &&
				prev.scrubTime === next.scrubTime &&
				prev.selectedSlot === next.selectedSlot &&
				prev.interpolated === next.interpolated))
)
