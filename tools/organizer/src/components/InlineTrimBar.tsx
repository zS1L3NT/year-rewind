import { Pause, Play, RotateCcw, Scissors, ZoomIn, ZoomOut } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { smoothSeek } from "@/lib/seek"
import type { FrameItem, LibraryItem } from "@/lib/types"
import { clamp, cn, mediaSrc, round2 } from "@/lib/utils"

const MIN_CLIP = 0.2
const ZOOM_STEPS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 20] as const

const niceZoomStepsFor = (duration: number) => {
	if (duration <= 0) return [1]
	const maxZ = Math.max(2, Math.min(20, Math.ceil(duration / 0.5)))
	const steps = ZOOM_STEPS.filter(z => z <= maxZ)
	return steps.length ? steps : [1]
}

// Default zoom so an existing trim spans at least ~33% of the track width (centered on the trim) using nice zoom numbers.
const computeInitialViewport = (duration: number, start: number, end: number, hasTrim: boolean) => {
	if (duration <= 0 || !hasTrim) return { zoom: 1, viewStart: 0 }
	const rangeLen = Math.max(MIN_CLIP, end - start)
	if (rangeLen / duration >= 0.33) return { zoom: 1, viewStart: 0 }
	const steps = niceZoomStepsFor(duration)
	const needed = (0.33 * duration) / rangeLen
	let chosen = steps[steps.length - 1]
	for (const z of steps) {
		if (z >= needed) {
			chosen = z
			break
		}
	}
	// Avoid zooming so tightly that the trimmed range overflows >85% of the visible window.
	while (chosen > 1 && (rangeLen * chosen) / duration > 0.85) {
		const idx = steps.indexOf(chosen)
		if (idx <= 0) break
		chosen = steps[idx - 1]
	}
	const span = duration / chosen
	const mid = (start + end) / 2
	const viewStart = chosen <= 1 ? 0 : clamp(mid - span / 2, 0, Math.max(0, duration - span))
	return { zoom: chosen, viewStart }
}

interface InlineTrimBarProps {
	item: LibraryItem
	entry: FrameItem | null
	videoEl: HTMLVideoElement | null
	/** When videoEl is an AI-interpolated preview (0..duration for the saved trim window), map seeks and playhead accordingly */
	interpDuration?: number
	title?: string
	compact?: boolean
	enableShortcuts?: boolean
	playing?: boolean
	disableAutoLoop?: boolean
	/** Trim lengths that play evenly at 60fps, marked on the strip from the in-point */
	evenLengths?: number[]
	/** The handles' range while they are dragged, then null */
	onDragRange?: (range: { start: number; end: number } | null) => void
	onTogglePlay?: () => void
	onPause?: () => void
	onSetTrim: (trim: { start: number; end: number } | undefined) => void
	onSetStill: (still: boolean) => void
}

export function InlineTrimBar({
	item,
	entry,
	videoEl,
	interpDuration,
	title,
	compact = false,
	enableShortcuts = true,
	playing,
	disableAutoLoop = false,
	evenLengths,
	onDragRange,
	onTogglePlay,
	onPause,
	onSetTrim,
	onSetStill
}: InlineTrimBarProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null)
	const trackRef = useRef<HTMLDivElement>(null)
	const minimapRef = useRef<HTMLDivElement>(null)

	const duration = item.duration ?? 0
	const isLive = item.kind === "live"
	const moving = item.kind === "video" || Boolean(entry && !entry.still)
	const locked = !entry

	const savedStart = entry?.trim?.start ?? 0
	const savedEnd = entry?.trim?.end ?? duration
	const savedSpan = Math.max(0.05, savedEnd - savedStart)

	const videoElRef = useRef<HTMLVideoElement | null>(videoEl)
	videoElRef.current = videoEl
	const interpDurationRef = useRef<number | undefined>(interpDuration)
	interpDurationRef.current = interpDuration

	const toVideoTime = useCallback(
		(clipT: number) => {
			const idur = interpDurationRef.current
			if (!idur) return clipT
			const maxT = idur > 0.02 ? idur - 0.01 : idur
			return clamp(((clipT - savedStart) / savedSpan) * idur, 0, maxT)
		},
		[savedStart, savedSpan]
	)
	const fromVideoTime = useCallback(
		(vidT: number) => {
			const idur = interpDurationRef.current
			if (!idur) return vidT
			return clamp(savedStart + (vidT / idur) * savedSpan, savedStart, savedEnd)
		},
		[savedStart, savedEnd, savedSpan]
	)

	const [dragRange, setDragRange] = useState<{ start: number; end: number } | null>(null)
	useEffect(() => {
		onDragRange?.(dragRange)
	}, [dragRange, onDragRange])
	useEffect(() => () => onDragRange?.(null), [onDragRange])
	const [playhead, setPlayhead] = useState(savedStart)
	const playheadRef = useRef(playhead)
	playheadRef.current = playhead
	const scrubbingRef = useRef(false)
	const [paused, setPaused] = useState(true)

	// Fine-grain timeline zoom & viewport state [viewStart, viewStart + viewSpan].
	const zoomSteps = niceZoomStepsFor(duration)
	const maxZoom = zoomSteps[zoomSteps.length - 1]
	const initialView = computeInitialViewport(duration, savedStart, savedEnd, Boolean(entry?.trim))
	const [zoom, setZoom] = useState(initialView.zoom)
	const [viewStart, setViewStart] = useState(initialView.viewStart)
	const [filmRange, setFilmRange] = useState<{ start: number; end: number }>({
		start: initialView.viewStart,
		end: initialView.viewStart + (duration > 0 ? duration / initialView.zoom : 0)
	})
	const [renderedRange, setRenderedRange] = useState<{ start: number; end: number }>({
		start: initialView.viewStart,
		end: initialView.viewStart + (duration > 0 ? duration / initialView.zoom : 0)
	})

	const start = dragRange?.start ?? savedStart
	const end = dragRange?.end ?? savedEnd
	const viewSpan = duration > 0 ? duration / zoom : 1
	const clampedViewStart = duration > 0 ? clamp(viewStart, 0, Math.max(0, duration - viewSpan)) : 0
	const viewEnd = clampedViewStart + viewSpan

	// Compute smart default zoom when switching clips (existing trims auto-zoom to >= 33% width).
	const initTrimRef = useRef({ savedStart, savedEnd, hasTrim: Boolean(entry?.trim) })
	initTrimRef.current = { savedStart, savedEnd, hasTrim: Boolean(entry?.trim) }
	useEffect(() => {
		const { savedStart: s, savedEnd: e, hasTrim } = initTrimRef.current
		const next = computeInitialViewport(duration, s, e, hasTrim)
		const nextSpan = duration > 0 ? duration / next.zoom : 0
		setZoom(next.zoom)
		setViewStart(next.viewStart)
		setDragRange(null)
		setPlayhead(s)
		setFilmRange({ start: next.viewStart, end: next.viewStart + nextSpan })
		setRenderedRange({ start: next.viewStart, end: next.viewStart + nextSpan })
	}, [item.id, duration])

	// Debounce filmstrip re-extraction when zoomed/panning so thumbnails refresh cleanly without thrashing.
	useEffect(() => {
		if (duration <= 0) return
		const timer = setTimeout(() => {
			setFilmRange(prev =>
				Math.abs(prev.start - clampedViewStart) < 0.01 && Math.abs(prev.end - viewEnd) < 0.01
					? prev
					: { start: clampedViewStart, end: viewEnd }
			)
		}, 140)
		return () => clearTimeout(timer)
	}, [clampedViewStart, viewEnd, duration])

	const applyZoom = useCallback(
		(nextZoomRaw: number, anchorTime?: number) => {
			if (duration <= 0) return
			const clamped = clamp(nextZoomRaw, 1, maxZoom)
			// Snap pinch/continuous zoom cleanly to 0.5x increments below 3x and integer steps above.
			const nice = clamped <= 1.05 ? 1 : clamped < 3 ? Math.round(clamped * 2) / 2 : Math.round(clamped)
			const nextZoom = clamp(nice, 1, maxZoom)
			const nextSpan = duration / nextZoom
			const anchor = anchorTime ?? clamp((start + end) / 2, 0, duration)
			const ratio = viewSpan > 0 ? clamp((anchor - clampedViewStart) / viewSpan, 0, 1) : 0.5
			const nextStart = nextZoom <= 1 ? 0 : clamp(anchor - ratio * nextSpan, 0, Math.max(0, duration - nextSpan))
			setZoom(nextZoom)
			setViewStart(nextStart)
		},
		[duration, maxZoom, start, end, viewSpan, clampedViewStart]
	)

	const stepZoom = useCallback(
		(dir: 1 | -1) => {
			const next =
				dir > 0
					? (zoomSteps.find(z => z > zoom + 0.01) ?? maxZoom)
					: ([...zoomSteps].reverse().find(z => z < zoom - 0.01) ?? 1)
			const anchor = playhead >= clampedViewStart && playhead <= viewEnd ? playhead : (start + end) / 2
			applyZoom(next, anchor)
		},
		[zoomSteps, maxZoom, zoom, playhead, clampedViewStart, viewEnd, start, end, applyZoom]
	)

	const commitTrim = useCallback(
		(a: number, b: number) => {
			const ra = round2(a)
			const rb = round2(b)
			if (ra <= 0.05 && rb >= duration - 0.05) onSetTrim(undefined)
			else onSetTrim({ start: ra, end: rb })
		},
		[duration, onSetTrim]
	)

	const togglePlay = useCallback(() => {
		if (onTogglePlay) {
			onTogglePlay()
			return
		}
		if (!videoEl) return
		if (!videoEl.paused) {
			videoEl.pause()
			return
		}
		if (videoEl.currentTime >= end - 0.05 || videoEl.currentTime < start) videoEl.currentTime = start
		videoEl.play().catch(() => {})
	}, [onTogglePlay, videoEl, start, end])

	// Unified K (play/pause), I (set in), O (set out), S (Live/Still) shortcuts driving the active video.
	useEffect(() => {
		if (!enableShortcuts) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true']")) return
			const key = e.key.toLowerCase()
			if (key === "s" && isLive && !locked) {
				e.preventDefault()
				onSetStill(moving)
				return
			}
			if (!moving || !videoEl) return
			if (key === "k") {
				e.preventDefault()
				togglePlay()
			} else if (key === "i" && !locked) {
				e.preventDefault()
				const t = fromVideoTime(videoEl.currentTime)
				if (t > end - MIN_CLIP) toast("Clip must be at least 0.2s long")
				else commitTrim(t, end)
			} else if (key === "o" && !locked) {
				e.preventDefault()
				const t = fromVideoTime(videoEl.currentTime)
				if (t < start + MIN_CLIP) toast("Clip must be at least 0.2s long")
				else commitTrim(start, t)
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [enableShortcuts, isLive, locked, moving, videoEl, start, end, togglePlay, commitTrim, onSetStill, fromVideoTime])

	// Native wheel listener on track for pinch/Cmd-scroll zoom & horizontal pan when zoomed.
	const pinchRawRef = useRef(zoom)
	const wheelRef = useRef({ moving, zoom, maxZoom, duration, clampedViewStart, viewSpan, applyZoom })
	wheelRef.current = { moving, zoom, maxZoom, duration, clampedViewStart, viewSpan, applyZoom }
	useEffect(() => {
		const el = trackRef.current
		if (!el) return
		let pinchResetTimer: ReturnType<typeof setTimeout> | null = null
		const onWheel = (e: WheelEvent) => {
			const { moving: isMoving, zoom: curZoom, maxZoom: maxZ, duration: dur, clampedViewStart: vs, viewSpan: span, applyZoom: setZ } =
				wheelRef.current
			if (!isMoving || dur <= 0) return
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault()
				const rect = el.getBoundingClientRect()
				const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
				const anchor = vs + ratio * span
				if (!pinchResetTimer) pinchRawRef.current = curZoom
				pinchRawRef.current = clamp(pinchRawRef.current * Math.exp(-e.deltaY * 0.01), 1, maxZ)
				setZ(pinchRawRef.current, anchor)
				if (pinchResetTimer) clearTimeout(pinchResetTimer)
				pinchResetTimer = setTimeout(() => {
					pinchResetTimer = null
				}, 220)
				return
			}
			if (curZoom > 1) {
				const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0
				if (delta !== 0) {
					e.preventDefault()
					const rect = el.getBoundingClientRect()
					const dt = (delta / Math.max(1, rect.width)) * span
					setViewStart(clamp(vs + dt, 0, Math.max(0, dur - span)))
				}
			}
		}
		el.addEventListener("wheel", onWheel, { passive: false })
		return () => {
			el.removeEventListener("wheel", onWheel)
			if (pinchResetTimer) clearTimeout(pinchResetTimer)
		}
	}, [])

	// Generate video filmstrip frames for the active [filmRange.start, filmRange.end] window.
	useEffect(() => {
		const canvas = canvasRef.current
		if (!canvas || !item.proxy || !moving || duration <= 0) return
		let cancelled = false
		const fStart = clamp(filmRange.start, 0, duration)
		const fEnd = clamp(filmRange.end, fStart + 0.05, duration)
		const fSpan = Math.max(0.05, fEnd - fStart)

		const v = Object.assign(document.createElement("video"), {
			src: mediaSrc(item.proxy),
			muted: true,
			preload: "auto",
			playsInline: true
		})

		const run = async () => {
			await new Promise<void>(r => v.addEventListener("loadeddata", () => r(), { once: true }))
			if (cancelled || !canvas.clientWidth || !canvas.clientHeight || !v.videoWidth || !v.videoHeight) return
			const dpr = window.devicePixelRatio || 1
			canvas.width = Math.round(canvas.clientWidth * dpr)
			canvas.height = Math.round(canvas.clientHeight * dpr)
			const ctx = canvas.getContext("2d")
			if (!ctx) return
			const n = Math.max(1, Math.min(18, Math.round(canvas.width / ((canvas.height * v.videoWidth) / v.videoHeight))))
			const w = canvas.width / n
			for (let i = 0; i < n && !cancelled; i++) {
				v.currentTime = clamp(fStart + ((i + 0.5) / n) * fSpan, 0, Math.max(0, v.duration - 0.01))
				await new Promise<void>(r => v.addEventListener("seeked", () => r(), { once: true }))
				if (cancelled) break
				const scale = Math.max(w / v.videoWidth, canvas.height / v.videoHeight)
				const dw = v.videoWidth * scale
				const dh = v.videoHeight * scale
				ctx.save()
				ctx.beginPath()
				ctx.rect(i * w, 0, w, canvas.height)
				ctx.clip()
				ctx.drawImage(v, i * w + (w - dw) / 2, (canvas.height - dh) / 2, dw, dh)
				ctx.restore()
			}
			if (!cancelled) setRenderedRange({ start: fStart, end: fEnd })
			v.removeAttribute("src")
			v.load()
		}

		run().catch(() => {})
		return () => {
			cancelled = true
			v.removeAttribute("src")
			v.load()
		}
	}, [item.id, item.proxy, moving, compact, duration, filmRange.start, filmRange.end])

	// Preserve playhead position when toggling between AI interpolated preview and Original proxy while paused.
	useEffect(() => {
		if (!videoEl || !duration || !videoEl.paused) return
		const target = toVideoTime(playheadRef.current)
		const seekNow = () => {
			if (Math.abs(videoEl.currentTime - target) > 0.005) videoEl.currentTime = target
		}
		if (videoEl.readyState >= 1) seekNow()
		else videoEl.addEventListener("loadedmetadata", seekNow, { once: true })
		return () => videoEl.removeEventListener("loadedmetadata", seekNow)
	}, [videoEl, interpDuration, duration, toVideoTime])

	// Sync playhead and loop inside [start, end] (skipping auto-loop when the master beat clock or interpolated preview owns looping)
	useEffect(() => {
		if (!videoEl || !duration) return
		let raf = 0
		const tick = () => {
			if (moving && !dragRange && !disableAutoLoop && !interpDuration && !videoEl.paused) {
				if (videoEl.currentTime >= end - 0.02 || videoEl.currentTime < start - 0.25) {
					videoEl.currentTime = start
				}
			}
			if (!dragRange && !scrubbingRef.current && videoEl.readyState >= 1 && !videoEl.seeking) {
				setPlayhead(fromVideoTime(videoEl.currentTime))
			}
			setPaused(videoEl.paused)
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => cancelAnimationFrame(raf)
	}, [videoEl, duration, moving, dragRange, disableAutoLoop, interpDuration, start, end, fromVideoTime])

	const handleTrackPointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !trackRef.current || !duration) return
		e.preventDefault()
		const track = trackRef.current
		const rect = track.getBoundingClientRect()

		const target = e.target as HTMLElement
		const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle as "in" | "out" | "move" | undefined
		const mode = !locked && handle ? handle : "seek"
		const wasPlaying = playing ?? (videoEl ? !videoEl.paused : false)
		scrubbingRef.current = true
		if (mode !== "seek") {
			onPause?.()
			videoEl?.pause()
		} else {
			// Pause the underlying video while scrubbing so playback looping never fights the playhead at the end edge.
			videoEl?.pause()
		}

		let curStart = start
		let curEnd = end
		let curViewStart = clampedViewStart
		let lastT = start
		const origLen = curEnd - curStart
		const downTime = clamp(curViewStart + ((e.clientX - rect.left) / rect.width) * viewSpan, 0, duration)
		const moveOffset = downTime - curStart

		const toTime = (clientX: number) => clamp(curViewStart + ((clientX - rect.left) / rect.width) * viewSpan, 0, duration)

		const updateAt = (clientX: number) => {
			const rawTime = curViewStart + ((clientX - rect.left) / rect.width) * viewSpan
			// Gently pan viewport when dragging handles past the zoomed edge.
			if (zoom > 1 && mode !== "seek") {
				if (rawTime < curViewStart) {
					curViewStart = clamp(rawTime, 0, Math.max(0, duration - viewSpan))
					setViewStart(curViewStart)
				} else if (rawTime > curViewStart + viewSpan) {
					curViewStart = clamp(rawTime - viewSpan, 0, Math.max(0, duration - viewSpan))
					setViewStart(curViewStart)
				}
			}
			const t = toTime(clientX)
			lastT = t
			const liveVideo = videoElRef.current
			if (mode === "in") {
				curStart = Math.min(t, curEnd - MIN_CLIP)
				setDragRange({ start: curStart, end: curEnd })
				if (liveVideo && !interpDurationRef.current) smoothSeek(liveVideo, curStart)
				setPlayhead(curStart)
			} else if (mode === "out") {
				curEnd = Math.max(t, curStart + MIN_CLIP)
				setDragRange({ start: curStart, end: curEnd })
				if (liveVideo && !interpDurationRef.current) smoothSeek(liveVideo, curEnd)
				setPlayhead(curEnd)
			} else if (mode === "move") {
				curStart = clamp(t - moveOffset, 0, Math.max(0, duration - origLen))
				curEnd = curStart + origLen
				setDragRange({ start: curStart, end: curEnd })
				if (liveVideo && !interpDurationRef.current) smoothSeek(liveVideo, curStart)
				setPlayhead(curStart)
			} else {
				// Scrub freely across the clip to preview any frame; pause if scrubbing outside the active trim range.
				if (t < curStart || t > curEnd) onPause?.()
				if (liveVideo) smoothSeek(liveVideo, toVideoTime(t))
				setPlayhead(t)
			}
		}

		const onMove = (ev: PointerEvent) => updateAt(ev.clientX)
		const onUp = () => {
			track.removeEventListener("pointermove", onMove)
			scrubbingRef.current = false
			setDragRange(null)
			const liveVideo = videoElRef.current
			if (mode !== "seek") {
				commitTrim(curStart, curEnd)
				if (liveVideo) {
					liveVideo.currentTime = interpDurationRef.current ? 0 : curStart
					if (wasPlaying) {
						if (onTogglePlay && !playing) onTogglePlay()
						else liveVideo.play().catch(() => {})
					}
				}
			} else if (wasPlaying && lastT >= curStart && lastT <= curEnd) {
				liveVideo?.play().catch(() => {})
			}
		}

		track.setPointerCapture(e.pointerId)
		track.addEventListener("pointermove", onMove)
		track.addEventListener("pointerup", onUp, { once: true })
		track.addEventListener("pointercancel", onUp, { once: true })
		updateAt(e.clientX)
	}

	const handleMinimapPointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !minimapRef.current || duration <= 0 || zoom <= 1) return
		e.preventDefault()
		const bar = minimapRef.current
		const rect = bar.getBoundingClientRect()
		const clickT = clamp(((e.clientX - rect.left) / rect.width) * duration, 0, duration)
		const inThumb = clickT >= clampedViewStart && clickT <= viewEnd
		const grabOffset = inThumb ? clickT - clampedViewStart : viewSpan / 2

		const updateAt = (clientX: number) => {
			const t = clamp(((clientX - rect.left) / rect.width) * duration, 0, duration)
			setViewStart(clamp(t - grabOffset, 0, Math.max(0, duration - viewSpan)))
		}
		const onMove = (ev: PointerEvent) => updateAt(ev.clientX)
		const onUp = () => bar.removeEventListener("pointermove", onMove)
		bar.setPointerCapture(e.pointerId)
		bar.addEventListener("pointermove", onMove)
		bar.addEventListener("pointerup", onUp, { once: true })
		bar.addEventListener("pointercancel", onUp, { once: true })
		updateAt(e.clientX)
	}

	const aPct = duration > 0 ? ((start - clampedViewStart) / viewSpan) * 100 : 0
	const bPct = duration > 0 ? ((end - clampedViewStart) / viewSpan) * 100 : 100
	const pPct = duration > 0 ? ((playhead - clampedViewStart) / viewSpan) * 100 : 0
	const clampedAPct = clamp(aPct, 0, 100)
	const clampedBPct = clamp(bPct, 0, 100)
	const selectionVisible = bPct > 0 && aPct < 100
	const showInHandle = aPct >= -1 && aPct <= 101
	const showOutHandle = bPct >= -1 && bPct <= 101
	const showPlayhead = pPct >= 0 && pPct <= 100
	const hasCustomTrim = Boolean(entry?.trim)
	const trimLen = Math.max(0, end - start)

	// Project the currently rendered filmstrip canvas smoothly during zoom/pan before the debounced re-decode completes.
	const renderedSpan = Math.max(0.05, renderedRange.end - renderedRange.start)
	const canvasWidthPct = viewSpan > 0 ? (renderedSpan / viewSpan) * 100 : 100
	const canvasLeftPct = viewSpan > 0 ? ((renderedRange.start - clampedViewStart) / viewSpan) * 100 : 0

	const showReset = moving && !locked && hasCustomTrim

	return (
		<div className={cn("flex flex-col", !compact && "w-full")}>
			<div className="flex min-h-5 flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					{title && (
						<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
							<Scissors className="h-3.5 w-3.5 text-muted-foreground" />
							{title}
						</span>
					)}
					{isLive && (
						<div role="group" aria-label="Live Photo mode" className="inline-flex rounded-md border border-border bg-background p-0.5">
							<button
								type="button"
								aria-pressed={moving}
								disabled={locked}
								onClick={() => onSetStill(false)}
								title="Use Live motion (S)"
								className={cn(
									"pressable rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer disabled:opacity-40",
									moving ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
								)}
							>
								Live
							</button>
							<button
								type="button"
								aria-pressed={!moving}
								disabled={locked}
								onClick={() => onSetStill(true)}
								title="Use still photo (S)"
								className={cn(
									"pressable rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer disabled:opacity-40",
									!moving ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
								)}
							>
								Still
							</button>
						</div>
					)}
				</div>

				<div className="flex items-center gap-1.5">
					<button
						type="button"
						disabled={!showReset}
						tabIndex={showReset ? 0 : -1}
						aria-hidden={!showReset}
						onClick={() => {
							onSetTrim(undefined)
							applyZoom(1)
						}}
						title="Reset clip to full duration"
						className={cn(
							"inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-opacity duration-150 hover:bg-accent hover:text-foreground cursor-pointer",
							showReset ? "opacity-100" : "pointer-events-none opacity-0"
						)}
					>
						<RotateCcw className="h-2.5 w-2.5" />
						Reset
					</button>
					<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
						{locked ? (
							`${duration.toFixed(2)}s · Place to trim`
						) : !moving ? (
							"Still"
						) : (
							<span className="text-foreground">{trimLen.toFixed(2)}s</span>
						)}
					</span>
				</div>
			</div>

			<div className={cn("collapse-panel", moving ? "mt-2" : "mt-0")} data-open={moving} aria-hidden={!moving}>
				<div className="collapse-inner">
					<div className="flex items-center gap-1.5 py-0.5">
						<Button
							variant="secondary"
							size="icon-sm"
							onClick={togglePlay}
							aria-label={(playing !== undefined ? !playing : paused) ? "Play clip" : "Pause clip"}
							title="Play or pause (K)"
							className="shrink-0"
						>
							{(playing !== undefined ? !playing : paused) ? (
								<Play className="h-3.5 w-3.5 fill-current" />
							) : (
								<Pause className="h-3.5 w-3.5 fill-current" />
							)}
						</Button>

						{/* Outer px-3 gutter gives in/out handles room outside the selection so they never overlap even at <= 1s */}
						<div className="relative flex-1 px-3">
							<div
								ref={trackRef}
								onPointerDown={handleTrackPointerDown}
								className={cn(
									"relative w-full select-none touch-none cursor-pointer",
									compact ? "h-10" : "h-12"
								)}
							>
								{/* Clipped filmstrip + masks + playhead */}
								<div className="pointer-events-none absolute inset-0 overflow-hidden rounded-md border border-border/70 bg-black">
									<canvas
										ref={canvasRef}
										style={{
											width: `${canvasWidthPct}%`,
											left: `${canvasLeftPct}%`
										}}
										className="absolute inset-y-0 block h-full max-w-none"
									/>

									{!locked && (
										<>
											<div className="absolute inset-y-0 left-0 bg-black/65" style={{ width: `${clampedAPct}%` }} />
											<div className="absolute inset-y-0 right-0 bg-black/65" style={{ width: `${100 - clampedBPct}%` }} />
											{evenLengths?.map(d => {
												const t = start + d
												if (t > duration + 0.005 || t < clampedViewStart || t > viewEnd) return null
												return (
													<div
														key={d}
														className={cn(
															"absolute bottom-0 z-[1] h-2 w-0.5 -translate-x-1/2 rounded-t-sm",
															Math.abs(end - t) < 0.015 ? "bg-emerald-300" : "bg-emerald-400/60"
														)}
														style={{ left: `${((t - clampedViewStart) / viewSpan) * 100}%` }}
													/>
												)
											})}
										</>
									)}

									{showPlayhead && (
										<div
											className="absolute inset-y-0 z-[2] w-0.5 -translate-x-1/2 bg-white shadow-[0_0_4px_rgba(0,0,0,0.9)]"
											style={{ left: `${pPct}%` }}
										/>
									)}
								</div>

								{/* Unclipped trim border & outer handles so <= 1s selections stay crisp and easy to grab */}
								{!locked && selectionVisible && (
									<div
										className="pointer-events-none absolute inset-y-0 z-[3] border-y-2 border-primary"
										style={{ left: `${clampedAPct}%`, right: `${100 - clampedBPct}%` }}
									>
										{/* Top grab strip lets you slide a trimmed window without changing its length */}
										{hasCustomTrim && (
											<div
												data-handle="move"
												title="Drag to slide trimmed window"
												className="pointer-events-auto absolute -top-0.5 inset-x-0 h-2 cursor-grab active:cursor-grabbing"
											/>
										)}
										{showInHandle && (
											<div
												data-handle="in"
												role="slider"
												tabIndex={0}
												aria-label="Trim start"
												aria-valuemin={0}
												aria-valuemax={round2(end - MIN_CLIP)}
												aria-valuenow={round2(start)}
												title="Drag to set start (I)"
												onKeyDown={e => {
													const step = zoom >= 4 ? 0.02 : 0.1
													if (e.key === "ArrowLeft") {
														e.preventDefault()
														commitTrim(clamp(start - step, 0, end - MIN_CLIP), end)
													} else if (e.key === "ArrowRight") {
														e.preventDefault()
														commitTrim(clamp(start + step, 0, end - MIN_CLIP), end)
													}
												}}
												className="pointer-events-auto absolute -inset-y-0.5 -left-3 flex w-3 cursor-ew-resize items-center justify-center rounded-l bg-primary shadow outline-none focus-visible:ring-2 focus-visible:ring-white"
											>
												<div className="h-4 w-0.5 rounded-full bg-black/60" />
											</div>
										)}
										{showOutHandle && (
											<div
												data-handle="out"
												role="slider"
												tabIndex={0}
												aria-label="Trim end"
												aria-valuemin={round2(start + MIN_CLIP)}
												aria-valuemax={round2(duration)}
												aria-valuenow={round2(end)}
												title="Drag to set end (O)"
												onKeyDown={e => {
													const step = zoom >= 4 ? 0.02 : 0.1
													if (e.key === "ArrowLeft") {
														e.preventDefault()
														commitTrim(start, clamp(end - step, start + MIN_CLIP, duration))
													} else if (e.key === "ArrowRight") {
														e.preventDefault()
														commitTrim(start, clamp(end + step, start + MIN_CLIP, duration))
													}
												}}
												className="pointer-events-auto absolute -inset-y-0.5 -right-3 flex w-3 cursor-ew-resize items-center justify-center rounded-r bg-primary shadow outline-none focus-visible:ring-2 focus-visible:ring-white"
											>
												<div className="h-4 w-0.5 rounded-full bg-black/60" />
											</div>
										)}
									</div>
								)}
							</div>
						</div>
					</div>

					{/* Always-visible timeline overview / pan slider so zooming never shifts layout */}
					{duration > 0 && (
						<div className="mt-1.5 flex items-center gap-2 pl-9 pr-3">
							<span className="min-w-[34px] font-mono text-[9px] text-muted-foreground tabular-nums">
								{clampedViewStart.toFixed(2)}s
							</span>
							<div
								ref={minimapRef}
								onPointerDown={handleMinimapPointerDown}
								title={zoom > 1 ? "Drag to pan zoomed timeline" : "Zoom in to pan across the clip"}
								className={cn(
									"relative h-2.5 flex-1 overflow-hidden rounded-full border border-border/70 bg-zinc-900 select-none touch-none",
									zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default"
								)}
							>
								{/* Trimmed range indicator */}
								<div
									className="pointer-events-none absolute inset-y-0 bg-primary/40"
									style={{
										left: `${(start / duration) * 100}%`,
										width: `${((end - start) / duration) * 100}%`
									}}
								/>
								{/* Active viewport thumb */}
								<div
									className={cn(
										"pointer-events-none absolute inset-y-0 rounded-full border transition-colors duration-150",
										zoom > 1 ? "border-zinc-200/80 bg-zinc-200/20" : "border-zinc-500/40 bg-zinc-400/10"
									)}
									style={{
										left: `${(clampedViewStart / duration) * 100}%`,
										width: `${Math.max(6, (viewSpan / duration) * 100)}%`
									}}
								/>
							</div>
							<span className="min-w-[34px] text-right font-mono text-[9px] text-muted-foreground tabular-nums">
								{viewEnd.toFixed(2)}s
							</span>
						</div>
					)}

					{!locked && (
						<div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground tabular-nums">
							<span className="min-w-[82px]">Playhead {playhead.toFixed(2)}s</span>
							{duration > 0 && (
								<div className="flex items-center gap-0.5 rounded-md border border-border/80 bg-card/80 px-1 py-0.5">
									<button
										type="button"
										disabled={zoom <= 1}
										onClick={() => stepZoom(-1)}
										aria-label="Zoom out trim bar"
										title="Zoom out trimmer"
										className="flex h-4 w-4 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-default"
									>
										<ZoomOut className="h-2.5 w-2.5" />
									</button>
									<button
										type="button"
										onClick={() => (zoom > 1 ? applyZoom(1) : stepZoom(1))}
										title={zoom > 1 ? "Reset trimmer zoom to 1×" : "Zoom in trimmer for fine-grain trimming (or pinch / ⌘+scroll)"}
										className="min-w-[28px] px-1 text-center font-mono text-[10px] text-foreground hover:text-primary cursor-pointer"
									>
										{zoom >= 10 ? Math.round(zoom) : Number(zoom.toFixed(1))}×
									</button>
									<button
										type="button"
										disabled={zoom >= maxZoom}
										onClick={() => stepZoom(1)}
										aria-label="Zoom in trim bar"
										title="Zoom in trimmer (or pinch / ⌘+scroll)"
										className="flex h-4 w-4 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer disabled:cursor-default"
									>
										<ZoomIn className="h-2.5 w-2.5" />
									</button>
								</div>
							)}
							<span className="text-foreground/75">
								K · I · O{isLive ? " · S" : ""}
							</span>
						</div>
					)}
				</div>
			</div>
		</div>
	)
}
