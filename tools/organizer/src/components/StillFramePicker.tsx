import { ChevronLeft, ChevronRight, Film, Pause, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { smoothSeek } from "@/lib/seek"
import type { FrameItem, LibraryItem } from "@/lib/types"
import { clamp, cn, mediaSrc, round3 } from "@/lib/utils"

const ZOOM_STEPS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 20] as const

const zoomStepsFor = (duration: number) => {
	if (duration <= 0) return [1]
	const maxZ = Math.max(2, Math.min(20, Math.ceil(duration / 1.5)))
	const steps = ZOOM_STEPS.filter(z => z <= maxZ)
	return steps.length ? steps : [1]
}

interface StillFramePickerProps {
	item: LibraryItem
	entry: FrameItem
	videoEl: HTMLVideoElement | null
	onSetStillTime: (stillTime: number | undefined) => void
}

/**
 * Picks a single still frame from a video or Live Photo motion clip for use in still-image burst/closing cards.
 * Live Photos toggle between their original high-res photo still (`stillTime === undefined`) and a scrubbed
 * motion frame; videos scrub anywhere from 0s..duration with filmstrip thumbnails, timeline zoom, and +/-1 frame step.
 */
export function StillFramePicker({ item, entry, videoEl, onSetStillTime }: StillFramePickerProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null)
	const trackRef = useRef<HTMLDivElement>(null)
	const minimapRef = useRef<HTMLDivElement>(null)

	const duration = item.duration ?? 0
	const isLive = item.kind === "live"
	const usingVideoFrame = item.kind === "video" || entry.stillTime !== undefined
	const savedTime = entry.stillTime ?? 0

	const [scrubTime, setScrubTime] = useState<number | null>(null)
	const [playing, setPlaying] = useState(false)
	const [zoom, setZoom] = useState(1)
	const [viewStart, setViewStart] = useState(0)
	const [filmRange, setFilmRange] = useState({ start: 0, end: duration })
	const [renderedRange, setRenderedRange] = useState({ start: 0, end: duration })

	const currentTime = scrubTime ?? savedTime
	const zoomSteps = zoomStepsFor(duration)
	const maxZoom = zoomSteps[zoomSteps.length - 1]
	const viewSpan = duration > 0 ? duration / zoom : 1
	const clampedViewStart = duration > 0 ? clamp(viewStart, 0, Math.max(0, duration - viewSpan)) : 0
	const viewEnd = clampedViewStart + viewSpan

	// Reset viewport when switching items
	useEffect(() => {
		setScrubTime(null)
		setPlaying(false)
		setZoom(1)
		setViewStart(0)
		setFilmRange({ start: 0, end: duration })
		setRenderedRange({ start: 0, end: duration })
	}, [item.id, duration])

	// Sync external video element to savedTime when switching or committing
	useEffect(() => {
		if (!videoEl || !usingVideoFrame || playing || scrubTime !== null) return
		const target = clamp(savedTime, 0, Math.max(0, duration - 0.03))
		if (videoEl.readyState >= 1) {
			if (Math.abs(videoEl.currentTime - target) > 0.004) smoothSeek(videoEl, target)
			return
		}
		const onLoaded = () => smoothSeek(videoEl, target)
		videoEl.addEventListener("loadedmetadata", onLoaded, { once: true })
		return () => videoEl.removeEventListener("loadedmetadata", onLoaded)
	}, [videoEl, usingVideoFrame, savedTime, duration, playing, scrubTime])

	// While playing, mirror video currentTime into scrubTime so the playhead glides live
	useEffect(() => {
		if (!videoEl || !playing) return
		let raf = 0
		const tick = () => {
			if (videoEl.paused || videoEl.ended) {
				setPlaying(false)
				const finalT = round3(clamp(videoEl.currentTime, 0, Math.max(0, duration - 0.02)))
				setScrubTime(null)
				onSetStillTime(item.kind === "video" && finalT <= 0.01 ? undefined : finalT)
				return
			}
			setScrubTime(videoEl.currentTime)
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => cancelAnimationFrame(raf)
	}, [videoEl, playing, duration, item.kind, onSetStillTime])

	// Debounced filmstrip decode for [clampedViewStart, viewEnd]
	useEffect(() => {
		if (duration <= 0 || !usingVideoFrame) return
		const timer = setTimeout(() => {
			setFilmRange(prev =>
				Math.abs(prev.start - clampedViewStart) < 0.01 && Math.abs(prev.end - viewEnd) < 0.01
					? prev
					: { start: clampedViewStart, end: viewEnd }
			)
		}, 140)
		return () => clearTimeout(timer)
	}, [clampedViewStart, viewEnd, duration, usingVideoFrame])

	useEffect(() => {
		const canvas = canvasRef.current
		if (!canvas || !item.proxy || !usingVideoFrame || duration <= 0) return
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
			const n = Math.max(1, Math.min(16, Math.round(canvas.width / ((canvas.height * v.videoWidth) / v.videoHeight))))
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
	}, [item.id, item.proxy, usingVideoFrame, duration, filmRange.start, filmRange.end])

	const commitTime = useCallback(
		(rawT: number) => {
			const maxT = Math.max(0, duration - 0.02)
			const clamped = round3(clamp(rawT, 0, maxT))
			if (videoEl) smoothSeek(videoEl, clamped)
			if (item.kind === "video" && clamped <= 0.01) onSetStillTime(undefined)
			else onSetStillTime(clamped)
		},
		[duration, videoEl, item.kind, onSetStillTime]
	)

	const stepFrame = useCallback(
		(delta: -1 | 1) => {
			if (playing && videoEl) {
				videoEl.pause()
				setPlaying(false)
			}
			const times = item.frameTimes
			if (times && times.length > 1) {
				let best = 0
				let bestDist = Infinity
				for (let i = 0; i < times.length; i++) {
					const d = Math.abs(times[i] - currentTime)
					if (d < bestDist) {
						bestDist = d
						best = i
					}
				}
				const next = clamp(best + delta, 0, times.length - 1)
				setScrubTime(null)
				commitTime(times[next])
				return
			}
			const stepSec = 1 / (item.fps || 30)
			setScrubTime(null)
			commitTime(currentTime + delta * stepSec)
		},
		[playing, videoEl, item.frameTimes, item.fps, currentTime, commitTime]
	)

	const togglePlay = () => {
		if (!videoEl) return
		if (playing || !videoEl.paused) {
			videoEl.pause()
			setPlaying(false)
			const finalT = round3(clamp(videoEl.currentTime, 0, Math.max(0, duration - 0.02)))
			setScrubTime(null)
			commitTime(finalT)
		} else {
			if (videoEl.currentTime >= duration - 0.06) videoEl.currentTime = 0
			videoEl.play().then(() => setPlaying(true)).catch(() => {})
		}
	}

	const applyZoom = (nextZoom: number) => {
		if (duration <= 0) return
		const z = clamp(nextZoom, 1, maxZoom)
		const span = duration / z
		const nextStart = z <= 1 ? 0 : clamp(currentTime - span / 2, 0, Math.max(0, duration - span))
		setZoom(z)
		setViewStart(nextStart)
	}

	const stepZoom = (dir: -1 | 1) => {
		const next =
			dir > 0
				? (zoomSteps.find(z => z > zoom + 0.01) ?? maxZoom)
				: ([...zoomSteps].reverse().find(z => z < zoom - 0.01) ?? 1)
		applyZoom(next)
	}

	const handleTrackDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !trackRef.current || duration <= 0) return
		e.preventDefault()
		if (playing && videoEl) {
			videoEl.pause()
			setPlaying(false)
		}
		const track = trackRef.current
		const rect = track.getBoundingClientRect()
		let latest = currentTime
		const updateAt = (clientX: number) => {
			latest = clamp(clampedViewStart + ((clientX - rect.left) / rect.width) * viewSpan, 0, Math.max(0, duration - 0.02))
			setScrubTime(latest)
			if (videoEl) smoothSeek(videoEl, latest)
		}
		const onMove = (ev: PointerEvent) => updateAt(ev.clientX)
		const onUp = () => {
			track.removeEventListener("pointermove", onMove)
			setScrubTime(null)
			commitTime(latest)
		}
		track.setPointerCapture(e.pointerId)
		track.addEventListener("pointermove", onMove)
		track.addEventListener("pointerup", onUp, { once: true })
		track.addEventListener("pointercancel", onUp, { once: true })
		updateAt(e.clientX)
	}

	const handleMinimapDown = (e: React.PointerEvent) => {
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

	const pPct = duration > 0 ? ((currentTime - clampedViewStart) / viewSpan) * 100 : 0
	const showPlayhead = pPct >= 0 && pPct <= 100
	const renderedSpan = Math.max(0.05, renderedRange.end - renderedRange.start)
	const canvasWidthPct = viewSpan > 0 ? (renderedSpan / viewSpan) * 100 : 100
	const canvasLeftPct = viewSpan > 0 ? ((renderedRange.start - clampedViewStart) / viewSpan) * 100 : 0
	const canReset = entry.stillTime !== undefined

	return (
		<div className="space-y-2 border-t border-border/70 pt-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
						<Film className="h-3.5 w-3.5 text-muted-foreground" />
						Still Frame
					</span>
					{isLive && (
						<div role="group" aria-label="Live Photo still source" className="inline-flex rounded-md border border-border bg-card p-0.5">
							<button
								type="button"
								aria-pressed={!usingVideoFrame}
								onClick={() => {
									if (playing && videoEl) {
										videoEl.pause()
										setPlaying(false)
									}
									setScrubTime(null)
									onSetStillTime(undefined)
								}}
								className={cn(
									"pressable rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer",
									!usingVideoFrame ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
								)}
							>
								Photo Still
							</button>
							<button
								type="button"
								aria-pressed={usingVideoFrame}
								onClick={() => {
									if (entry.stillTime === undefined) {
										onSetStillTime(round3(clamp(duration * 0.5, 0, Math.max(0, duration - 0.02))))
									}
								}}
								className={cn(
									"pressable rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer",
									usingVideoFrame ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
								)}
							>
								Live Frame
							</button>
						</div>
					)}
				</div>

				<div className="flex items-center gap-1.5">
					{canReset && (
						<button
							type="button"
							onClick={() => {
								if (playing && videoEl) {
									videoEl.pause()
									setPlaying(false)
								}
								setScrubTime(null)
								onSetStillTime(undefined)
							}}
							className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
						>
							<RotateCcw className="h-2.5 w-2.5" />
							{isLive ? "Photo" : "0.00s"}
						</button>
					)}
					<span className="font-mono text-[11px] text-foreground tabular-nums">
						{usingVideoFrame ? `${currentTime.toFixed(2)}s` : "Original Still"}
						{usingVideoFrame && duration > 0 ? <span className="text-muted-foreground"> / {duration.toFixed(2)}s</span> : null}
					</span>
				</div>
			</div>

			{usingVideoFrame && duration > 0 && (
				<div className="space-y-1.5">
					<div className="flex items-center gap-1.5">
						<Button
							variant="secondary"
							size="icon-xs"
							onClick={togglePlay}
							aria-label={playing ? "Pause and capture frame" : "Play clip to find frame"}
							title={playing ? "Pause to lock this frame" : "Play clip"}
							className="h-8 w-8 shrink-0"
						>
							{playing ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
						</Button>

						<div
							ref={trackRef}
							onPointerDown={handleTrackDown}
							className="relative h-9 flex-1 cursor-ew-resize select-none touch-none overflow-hidden rounded-md border border-border/80 bg-black"
						>
							<canvas
								ref={canvasRef}
								style={{ width: `${canvasWidthPct}%`, left: `${canvasLeftPct}%` }}
								className="pointer-events-none absolute inset-y-0 block h-full max-w-none"
							/>
							{showPlayhead && (
								<div
									className="pointer-events-none absolute inset-y-0 z-[2] w-0.5 -translate-x-1/2 bg-primary shadow-[0_0_8px_rgba(255,159,10,0.95)]"
									style={{ left: `${pPct}%` }}
								>
									<div className="absolute -top-0.5 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 bg-primary" />
								</div>
							)}
						</div>

						<div className="flex shrink-0 items-center gap-0.5">
							<Button
								variant="secondary"
								size="icon-xs"
								onClick={() => stepFrame(-1)}
								aria-label="Previous frame"
								title="Step back 1 frame"
								className="h-8 w-6"
							>
								<ChevronLeft className="h-3.5 w-3.5" />
							</Button>
							<Button
								variant="secondary"
								size="icon-xs"
								onClick={() => stepFrame(1)}
								aria-label="Next frame"
								title="Step forward 1 frame"
								className="h-8 w-6"
							>
								<ChevronRight className="h-3.5 w-3.5" />
							</Button>
						</div>
					</div>

					{/* Minimap & timeline zoom for long videos */}
					{duration > 4 && (
						<div className="flex items-center gap-2">
							<div
								ref={minimapRef}
								onPointerDown={handleMinimapDown}
								className={cn(
									"relative h-2 flex-1 overflow-hidden rounded-full border border-border/70 bg-zinc-900 select-none touch-none",
									zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default"
								)}
							>
								<div
									className="pointer-events-none absolute inset-y-0 w-1 -translate-x-1/2 bg-primary"
									style={{ left: `${(currentTime / duration) * 100}%` }}
								/>
								<div
									className={cn(
										"pointer-events-none absolute inset-y-0 rounded-full border",
										zoom > 1 ? "border-zinc-200/80 bg-zinc-200/20" : "border-zinc-600/40 bg-zinc-500/10"
									)}
									style={{
										left: `${(clampedViewStart / duration) * 100}%`,
										width: `${Math.max(8, (viewSpan / duration) * 100)}%`
									}}
								/>
							</div>

							<div className="flex items-center gap-0.5 rounded-md border border-border/80 bg-card px-1 py-0.5">
								<button
									type="button"
									disabled={zoom <= 1}
									onClick={() => stepZoom(-1)}
									aria-label="Zoom out filmstrip"
									className="flex h-4 w-4 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer"
								>
									<ZoomOut className="h-2.5 w-2.5" />
								</button>
								<button
									type="button"
									onClick={() => (zoom > 1 ? applyZoom(1) : stepZoom(1))}
									className="min-w-[26px] px-0.5 text-center font-mono text-[10px] text-foreground hover:text-primary cursor-pointer"
								>
									{zoom >= 10 ? Math.round(zoom) : Number(zoom.toFixed(1))}×
								</button>
								<button
									type="button"
									disabled={zoom >= maxZoom}
									onClick={() => stepZoom(1)}
									aria-label="Zoom in filmstrip"
									className="flex h-4 w-4 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 cursor-pointer"
								>
									<ZoomIn className="h-2.5 w-2.5" />
								</button>
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	)
}
