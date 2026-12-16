import * as DialogPrimitive from "@radix-ui/react-dialog"
import { AlertTriangle, Crown, ExternalLink, Loader2, Pause, Play, RotateCcw, Sparkles, Volume2, VolumeX, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { frameIndexAtSongTime, MAIN_BEATS, RAPID_BEATS, REWIND_TOTAL_DURATION } from "@/lib/rewindTiming"
import { BURST, CLOSING, type FrameKey } from "@/lib/types"
import { clamp, pad } from "@/lib/utils"

interface RewindPreviewModalProps {
	open: boolean
	year: string
	startFrameIdx?: number
	/** Explicit song timestamp override (e.g. RAPID_BEATS[0] when opened from Burst Studio) */
	startTime?: number
	onClose: () => void
	onJumpToFrame: (key: FrameKey) => void
}

interface RewindIframeWindow extends Window {
	__timelines?: {
		main?: {
			seek: (t: number, suppressEvents?: boolean) => void
		}
	}
}

/**
 * Plays the REAL src/<year>/index.html 1080×1920 HyperFrames composition live in an iframe,
 * driven directly by /rewind-assets/audio.mp3 via __timelines.main.seek(t).
 * 100% pixel-identical to the exported video (Act 1 Apple Photos intro, Act 2 Liquid Glass + 6-band spectrum
 * + vertical portrait filmstrip + animated year rail, Act 3 burst, Act 4 4-frame closing stack).
 */
export function RewindPreviewModal({ open, year, startFrameIdx = 0, startTime, onClose, onJumpToFrame }: RewindPreviewModalProps) {
	const iframeRef = useRef<HTMLIFrameElement>(null)
	const stageWrapRef = useRef<HTMLDivElement>(null)
	const audioRef = useRef<HTMLAudioElement | null>(null)
	const trackRef = useRef<HTMLDivElement>(null)

	const [ready, setReady] = useState(false)
	const [loadError, setLoadError] = useState<string | null>(null)
	const [playing, setPlaying] = useState(false)
	const [muted, setMuted] = useState(false)
	const [time, setTime] = useState(0)
	const [stageDims, setStageDims] = useState({ w: 360, h: 640 })
	const [iframeNonce, setIframeNonce] = useState(0)

	// Measure available vertical space so the 1080×1920 iframe scales cleanly to exact 9:16.
	useEffect(() => {
		if (!open) return
		setReady(false)
		setLoadError(null)
		setIframeNonce(n => n + 1)
		const update = () => {
			const el = stageWrapRef.current
			if (!el) return
			const r = el.getBoundingClientRect()
			if (r.width <= 0 || r.height <= 0) return
			const h = Math.min(r.height, (r.width * 16) / 9)
			const w = (h * 9) / 16
			setStageDims({ w, h })
		}
		update()
		const raf = requestAnimationFrame(update)
		window.addEventListener("resize", update)
		return () => {
			cancelAnimationFrame(raf)
			window.removeEventListener("resize", update)
		}
	}, [open])

	const syncIframeToTime = (t: number, isPlaying: boolean) => {
		const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
		const tl = win?.__timelines?.main
		if (!tl) return
		// Pass suppressEvents = false so GSAP runs onUpdate (top pill title/date, 6-band spectrum, vertical filmstrip).
		tl.seek(t, false)

		// Sync active beat-frame videos in real time and pre-seek the next upcoming beat so cuts never flash black.
		const doc = iframeRef.current?.contentDocument
		if (!doc) return
		const videos = doc.querySelectorAll<HTMLVideoElement>("video.clip")
		videos.forEach(v => {
			const start = Number(v.dataset.start) || 0
			const dur = Number(v.dataset.duration) || 0.4
			const srcStart = Number(v.dataset.srcStart) || 0
			const speed = clamp(Number(v.dataset.speed) || 1, 0.25, 16)
			if (Math.abs(v.playbackRate - speed) > 0.01) v.playbackRate = speed
			const active = t >= start - 0.02 && t <= start + dur + 0.02
			const upcoming = t >= start - 0.9 && t < start - 0.02
			if (active) {
				const target = srcStart + Math.max(0, t - start) * speed
				if (!isPlaying || Math.abs(v.currentTime - target) > 0.18 * speed) {
					if (v.readyState >= 1) v.currentTime = Math.min(v.duration || target, target)
				}
				v.style.opacity = v.readyState >= 2 ? "1" : "0"
				if (isPlaying && v.paused) v.play().catch(() => {})
				if (!isPlaying && !v.paused) v.pause()
			} else if (upcoming) {
				if (!v.paused) v.pause()
				v.style.opacity = v.readyState >= 2 ? "1" : "0"
				if (v.readyState >= 1 && Math.abs(v.currentTime - srcStart) > 0.08) {
					v.currentTime = srcStart
				}
			} else {
				if (!v.paused) v.pause()
				v.style.opacity = v.readyState >= 2 ? "1" : "0"
			}
		})
	}

	// Detect as soon as __timelines.main is registered in the iframe (and report clearly if it fails to initialize).
	useEffect(() => {
		if (!open || ready) return
		const startedAt = Date.now()
		const id = setInterval(() => {
			const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
			if (win?.__timelines?.main) {
				setReady(true)
				setLoadError(null)
				clearInterval(id)
			} else if (Date.now() - startedAt > 8000) {
				setLoadError("Preview timeline did not initialize. Try reloading or restarting the organizer server.")
				clearInterval(id)
			}
		}, 60)
		return () => clearInterval(id)
	}, [open, ready, iframeNonce])

	// Start audio & rAF sync loop once the real index.html iframe finishes loading.
	useEffect(() => {
		if (!open || !ready) return
		const initialT =
			startTime !== undefined
				? clamp(startTime, 0, REWIND_TOTAL_DURATION)
				: startFrameIdx > 0 && startFrameIdx < MAIN_BEATS.length
					? MAIN_BEATS[startFrameIdx]
					: 0
		const audio = new Audio("/rewind-assets/audio.mp3")
		audio.currentTime = initialT
		audio.muted = muted
		audioRef.current = audio
		setTime(initialT)
		syncIframeToTime(initialT, false)

		audio
			.play()
			.then(() => setPlaying(true))
			.catch(() => setPlaying(false))

		let raf = 0
		const tick = () => {
			const a = audioRef.current
			if (a) {
				const cur = a.currentTime
				setTime(cur)
				syncIframeToTime(cur, !a.paused)
				if (a.ended) setPlaying(false)
			}
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)

		return () => {
			cancelAnimationFrame(raf)
			audio.pause()
			audioRef.current = null
			setPlaying(false)
		}
	}, [open, ready, startFrameIdx, startTime])

	useEffect(() => {
		if (audioRef.current) audioRef.current.muted = muted
	}, [muted])

	const togglePlay = () => {
		const a = audioRef.current
		if (!a) return
		if (a.paused) {
			if (a.currentTime >= REWIND_TOTAL_DURATION - 0.1) a.currentTime = 0
			a.play().then(() => setPlaying(true)).catch(() => {})
		} else {
			a.pause()
			setPlaying(false)
			syncIframeToTime(a.currentTime, false)
		}
	}

	const seekTo = (t: number) => {
		const clamped = clamp(t, 0, REWIND_TOTAL_DURATION)
		setTime(clamped)
		if (audioRef.current) audioRef.current.currentTime = clamped
		syncIframeToTime(clamped, playing)
	}

	const handleTrackDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !trackRef.current) return
		e.preventDefault()
		const rect = trackRef.current.getBoundingClientRect()
		const update = (cx: number) => seekTo(((cx - rect.left) / rect.width) * REWIND_TOTAL_DURATION)
		const onMove = (ev: PointerEvent) => update(ev.clientX)
		const onUp = () => trackRef.current?.removeEventListener("pointermove", onMove)
		trackRef.current.setPointerCapture(e.pointerId)
		trackRef.current.addEventListener("pointermove", onMove)
		trackRef.current.addEventListener("pointerup", onUp, { once: true })
		trackRef.current.addEventListener("pointercancel", onUp, { once: true })
		update(e.clientX)
	}

	const pos = frameIndexAtSongTime(time)
	const sectionLabel =
		pos.section === "intro"
			? "Act 1 · Apple Photos Intro"
			: pos.section === "main"
				? `Act 2 · Beat ${pad(pos.index + 1)} / ${MAIN_BEATS.length}`
				: pos.section === "burst"
					? `Act 3 · Burst ${pad(pos.index + 1)} / ${RAPID_BEATS.length}`
					: `Act 4 · Closing Stack ${pos.index + 1} / 4`

	const scale = stageDims.w / 1080

	return (
		<DialogPrimitive.Root open={open} onOpenChange={v => !v && onClose()}>
			<DialogPrimitive.Portal>
				<DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/92 backdrop-blur-md" />
				<DialogPrimitive.Content
					aria-describedby={undefined}
					className="fixed inset-0 z-50 flex flex-col items-center justify-between p-5 outline-none"
				>
					<DialogPrimitive.Title className="sr-only">Watch Rewind {year}</DialogPrimitive.Title>

					{/* Top Bar */}
					<div className="flex w-full max-w-2xl items-center justify-between gap-3">
						<div className="flex items-center gap-2.5">
							<span className="text-sm font-semibold text-foreground">Rewind {year} · Live Composition</span>
							<span className="rounded-full border border-primary/35 bg-primary/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-primary tabular-nums">
								{sectionLabel}
							</span>
						</div>
						<div className="flex items-center gap-1.5">
							{pos.section === "main" && (
								<Button
									variant="secondary"
									size="xs"
									onClick={() => {
										onJumpToFrame(pos.index)
										onClose()
									}}
								>
									<ExternalLink className="h-3 w-3" />
									Edit Frame {pad(pos.index + 1)}
								</Button>
							)}
							{pos.section === "burst" && (
								<Button
									variant="secondary"
									size="xs"
									onClick={() => {
										onJumpToFrame(BURST)
										onClose()
									}}
								>
									<Sparkles className="h-3 w-3 text-sky-400" />
									Edit Burst
								</Button>
							)}
							{pos.section === "outro" && (
								<Button
									variant="secondary"
									size="xs"
									onClick={() => {
										onJumpToFrame(CLOSING)
										onClose()
									}}
								>
									<Crown className="h-3 w-3 text-pink-400" />
									Edit Closing Stack
								</Button>
							)}
							<Button variant="secondary" size="icon-sm" onClick={onClose} aria-label="Close preview">
								<X className="h-4 w-4" />
							</Button>
						</div>
					</div>

					{/* Native 1080×1920 iframe running the real src/<year>/index.html */}
					<div ref={stageWrapRef} className="my-3 flex min-h-0 w-full flex-1 items-center justify-center">
						<div
							style={{ width: stageDims.w, height: stageDims.h }}
							className="relative overflow-hidden rounded-2xl bg-black shadow-[0_24px_80px_rgba(0,0,0,0.85)] ring-1 ring-white/15"
						>
							{!ready && (
								<div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black p-6 text-center text-xs text-muted-foreground">
									{loadError ? (
										<>
											<AlertTriangle className="h-5 w-5 text-warning" />
											<p className="max-w-[240px] text-foreground">{loadError}</p>
											<Button
												variant="secondary"
												size="xs"
												onClick={() => {
													setLoadError(null)
													setIframeNonce(n => n + 1)
												}}
											>
												<RotateCcw className="h-3 w-3" />
												Retry
											</Button>
										</>
									) : (
										<div className="flex items-center gap-2">
											<Loader2 className="h-4 w-4 animate-spin text-primary" />
											<span>Loading {year} composition…</span>
										</div>
									)}
								</div>
							)}
							<iframe
								key={iframeNonce}
								ref={iframeRef}
								src={`/rewind-preview/?v=${iframeNonce}`}
								title={`Rewind ${year} live preview`}
								onLoad={() => {
									const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
									if (win?.__timelines?.main) {
										setReady(true)
										setLoadError(null)
									} else {
										setLoadError("Preview failed to load manifest.js. Restart the organizer server and retry.")
									}
								}}
								style={{
									width: 1080,
									height: 1920,
									transform: `scale(${scale})`,
									transformOrigin: "top left",
									border: 0,
									pointerEvents: "none"
								}}
							/>
						</div>
					</div>

					{/* Bottom Song Timeline Transport */}
					<div className="flex w-full max-w-2xl items-center gap-2.5 rounded-2xl border border-border bg-card/90 px-3.5 py-2.5 shadow-2xl backdrop-blur-md">
						<Button variant="default" size="icon-sm" disabled={!ready} onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
							{playing ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
						</Button>
						<Button variant="ghost" size="icon-sm" disabled={!ready} onClick={() => seekTo(0)} title="Restart from 0.0s (Act 1 Intro)" aria-label="Restart">
							<RotateCcw className="h-3.5 w-3.5" />
						</Button>
						<span className="w-10 font-mono text-xs text-foreground tabular-nums">{time.toFixed(1)}s</span>

						<div
							ref={trackRef}
							onPointerDown={handleTrackDown}
							className="relative flex h-6 flex-1 cursor-pointer items-center select-none touch-none"
						>
							<div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-800">
								<div
									className="absolute inset-y-0 bg-zinc-700/70"
									style={{
										left: `${(MAIN_BEATS[0] / REWIND_TOTAL_DURATION) * 100}%`,
										width: `${((RAPID_BEATS[0] - MAIN_BEATS[0]) / REWIND_TOTAL_DURATION) * 100}%`
									}}
								/>
								<div
									className="absolute inset-y-0 bg-sky-500/35"
									style={{
										left: `${(RAPID_BEATS[0] / REWIND_TOTAL_DURATION) * 100}%`,
										width: `${((REWIND_TOTAL_DURATION - RAPID_BEATS[0]) / REWIND_TOTAL_DURATION) * 100}%`
									}}
								/>
								<div className="relative h-full bg-primary" style={{ width: `${(time / REWIND_TOTAL_DURATION) * 100}%` }} />
							</div>
							<div
								className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border border-primary bg-zinc-100 shadow"
								style={{ left: `${(time / REWIND_TOTAL_DURATION) * 100}%` }}
							/>
						</div>

						<span className="w-10 text-right font-mono text-xs text-muted-foreground tabular-nums">
							{REWIND_TOTAL_DURATION.toFixed(1)}s
						</span>
						<Button variant="ghost" size="icon-sm" onClick={() => setMuted(m => !m)} aria-label={muted ? "Unmute" : "Mute"}>
							{muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
						</Button>
					</div>
				</DialogPrimitive.Content>
			</DialogPrimitive.Portal>
		</DialogPrimitive.Root>
	)
}
