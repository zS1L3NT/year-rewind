import * as DialogPrimitive from "@radix-ui/react-dialog"
import { AlertTriangle, Crown, ExternalLink, Loader2, Pause, Play, RotateCcw, Sparkles, Volume2, VolumeX, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { frameIndexAtSongTime, MAIN_BEATS, RAPID_BEATS, REWIND_TOTAL_DURATION } from "@/lib/rewindTiming"
import { smoothSeek } from "@/lib/seek"
import { BURST, CLOSING, type FrameKey } from "@/lib/types"
import { clamp, pad } from "@/lib/utils"

interface RewindPreviewModalProps {
	version: string
	open: boolean
	year: string
	startFrameIdx?: number
	/** Explicit song timestamp override (e.g. RAPID_BEATS[0] when opened from Burst Studio) */
	startTime?: number
	onClose: () => void
	onJumpToFrame: (key: FrameKey) => void
}

interface RewindIframeWindow extends Window {
	previewError?: string
	__timelines?: {
		main?: {
			seek: (t: number, suppressEvents?: boolean) => void
		}
	}
}

const PRELOAD_VIDEO_LIMIT = 6
const PRELOAD_VIDEO_WINDOW_SEC = 8
const PRELOAD_VIDEO_CONCURRENCY = 4
const PRELOAD_MAX_WAIT_MS = 4500
const UPCOMING_LOOKAHEAD_SEC = 8
const START_LEAD_IN_SEC = 1

const waitForEvent = (target: EventTarget, events: string[], timeoutMs: number, signal: AbortSignal) =>
	new Promise<void>(resolve => {
		if (signal.aborted) {
			resolve()
			return
		}
		const done = () => {
			window.clearTimeout(timer)
			signal.removeEventListener("abort", done)
			for (const ev of events) target.removeEventListener(ev, done)
			resolve()
		}
		const timer = window.setTimeout(done, timeoutMs)
		signal.addEventListener("abort", done, { once: true })
		for (const ev of events) target.addEventListener(ev, done, { once: true })
	})

const waitFrames = (count: number, signal: AbortSignal) =>
	new Promise<void>(resolve => {
		if (signal.aborted || count <= 0) {
			resolve()
			return
		}
		let remaining = count
		let raf = 0
		const onAbort = () => {
			cancelAnimationFrame(raf)
			resolve()
		}
		const step = () => {
			if (signal.aborted) return
			remaining -= 1
			if (remaining <= 0) {
				signal.removeEventListener("abort", onAbort)
				resolve()
			} else {
				raf = requestAnimationFrame(step)
			}
		}
		signal.addEventListener("abort", onAbort, { once: true })
		raf = requestAnimationFrame(step)
	})

const preloadAudio = async (audio: HTMLAudioElement, initialT: number, signal: AbortSignal) => {
	if (audio.readyState < 3) {
		await waitForEvent(audio, ["canplaythrough", "canplay", "error"], 5000, signal)
	}
	if (!signal.aborted && initialT > 0 && audio.readyState >= 1 && Math.abs(audio.currentTime - initialT) > 0.05) {
		audio.currentTime = initialT
		await waitForEvent(audio, ["seeked", "error"], 1500, signal)
	}
}

const preloadImage = async (img: HTMLImageElement, signal: AbortSignal) => {
	if (!img.complete) {
		await waitForEvent(img, ["load", "error"], 3000, signal)
	}
	if (!signal.aborted && img.naturalWidth > 0 && typeof img.decode === "function") {
		await Promise.race([
			img.decode().catch(() => {}),
			waitForEvent(img, ["error"], 1500, signal)
		])
	}
}

const preloadVideo = async (video: HTMLVideoElement, initialT: number, signal: AbortSignal) => {
	if (video.preload !== "auto") {
		video.preload = "auto"
		if (video.readyState === 0) video.load()
	}
	if (video.readyState < 1) {
		await waitForEvent(video, ["loadedmetadata", "loadeddata", "canplay", "error"], 2500, signal)
	}
	if (signal.aborted) return
	const start = Number(video.dataset.start) || 0
	const dur = Number(video.dataset.duration) || 0.4
	const srcStart = Number(video.dataset.srcStart) || 0
	const speed = clamp(Number(video.dataset.speed) || 1, 0.25, 16)
	const active = initialT >= start && initialT < start + dur
	const target = active ? srcStart + Math.max(0, initialT - start) * speed : srcStart
	if (video.readyState >= 1) {
		const maxTime = video.duration > 0.02 ? video.duration - 0.01 : video.duration || target
		const clamped = Math.max(0, Math.min(maxTime, target))
		if (Math.abs(video.currentTime - clamped) > 0.05) {
			video.currentTime = clamped
			await waitForEvent(video, ["seeked", "canplay", "error"], 1500, signal)
		}
	}
	if (!signal.aborted && video.readyState < 2) {
		await waitForEvent(video, ["loadeddata", "canplay", "error"], 1500, signal)
	}
}

const selectImmediateImages = (doc: Document | null | undefined, initialT: number): HTMLImageElement[] => {
	if (!doc) return []
	const from = (selector: string, limit?: number) => {
		const all = Array.from(doc.querySelectorAll<HTMLImageElement>(selector)).filter(img => Boolean(img.getAttribute("src")))
		return limit ? all.slice(0, limit) : all
	}
	if (initialT < MAIN_BEATS[0]) {
		return [
			...from("#libGrid img", 45),
			...from("#collectionsScreen img"),
			...from("#heroAlbumCard img"),
			...from("#introHeaderActions img")
		]
	}
	if (initialT < RAPID_BEATS[0]) {
		const startIdx = Math.max(0, MAIN_BEATS.findIndex(t => t >= initialT) - 1)
		const stageFrames = Array.from(doc.querySelectorAll<HTMLElement>("#photoStage > .beat-frame"))
		const nearby = stageFrames.slice(Math.max(0, startIdx - 1), startIdx + 8).flatMap(el => Array.from(el.querySelectorAll<HTMLImageElement>("img")))
		return nearby.filter(img => Boolean(img.getAttribute("src")))
	}
	return [...from("#burstLayer img", 24), ...from("#closingLayer img")]
}

const preloadPreviewMedia = async (
	doc: Document | null | undefined,
	audio: HTMLAudioElement,
	initialT: number,
	signal: AbortSignal,
	onProgress: (loaded: number, total: number) => void
) => {
	const images = selectImmediateImages(doc, initialT)
	const videos = doc
		? Array.from(doc.querySelectorAll<HTMLVideoElement>("video.clip"))
				.filter(v => {
					const start = Number(v.dataset.start) || 0
					const dur = Number(v.dataset.duration) || 0.4
					return start + dur >= initialT - 0.1 && start <= initialT + PRELOAD_VIDEO_WINDOW_SEC
				})
				.sort((a, b) => (Number(a.dataset.start) || 0) - (Number(b.dataset.start) || 0))
				.slice(0, PRELOAD_VIDEO_LIMIT)
		: []

	const total = 1 + images.length + videos.length
	let loaded = 0
	let flushRaf = 0
	const flush = () => {
		flushRaf = 0
		if (!signal.aborted) onProgress(loaded, total)
	}
	const bump = () => {
		loaded += 1
		if (!flushRaf && !signal.aborted) flushRaf = requestAnimationFrame(flush)
	}
	onProgress(0, total)

	const capController = new AbortController()
	const onExternalAbort = () => capController.abort()
	signal.addEventListener("abort", onExternalAbort, { once: true })
	const capTimer = window.setTimeout(() => capController.abort(), PRELOAD_MAX_WAIT_MS)

	let videoCursor = 0
	const runVideoWorker = async () => {
		while (!capController.signal.aborted && videoCursor < videos.length) {
			const v = videos[videoCursor++]
			await preloadVideo(v, initialT, capController.signal)
			bump()
		}
	}

	try {
		await Promise.all([
			preloadAudio(audio, initialT, capController.signal).then(bump),
			...images.map(img => preloadImage(img, capController.signal).then(bump)),
			...Array.from({ length: Math.min(PRELOAD_VIDEO_CONCURRENCY, videos.length) }, runVideoWorker)
		])
	} finally {
		window.clearTimeout(capTimer)
		signal.removeEventListener("abort", onExternalAbort)
		if (flushRaf) cancelAnimationFrame(flushRaf)
		if (!signal.aborted) onProgress(loaded, total)
	}
}

/**
 * Plays the REAL src/<year>/index.html 1080×1920 HyperFrames composition live in an iframe,
 * driven directly by /rewind-assets/audio.mp3 via __timelines.main.seek(t).
 * Uses the full export manifest (Act 1 Apple Photos intro, Act 2 Liquid Glass + 6-band spectrum
 * + vertical portrait filmstrip + animated year rail, Act 3 burst, Act 4 4-frame closing stack).
 */
export function RewindPreviewModal({ version, open, year, startFrameIdx = 0, startTime, onClose, onJumpToFrame }: RewindPreviewModalProps) {
	const iframeRef = useRef<HTMLIFrameElement>(null)
	const stageWrapRef = useRef<HTMLDivElement>(null)
	const audioRef = useRef<HTMLAudioElement | null>(null)
	const trackRef = useRef<HTMLDivElement>(null)
	const mutedRef = useRef(false)
	const skipPreloadRef = useRef<(() => void) | null>(null)
	const cachedVideosRef = useRef<
		{ doc: Document; list: { el: HTMLVideoElement; start: number; dur: number; srcStart: number; speed: number }[]; maxEnd: number } | null
	>(null)
	const videosAllPausedRef = useRef(false)

	const [iframeReady, setIframeReady] = useState(false)
	const [ready, setReady] = useState(false)
	const [loadProgress, setLoadProgress] = useState({ loaded: 0, total: 0 })
	const [loadError, setLoadError] = useState<string | null>(null)
	const [playing, setPlaying] = useState(false)
	const [muted, setMuted] = useState(false)
	const [time, setTime] = useState(0)
	const [stageDims, setStageDims] = useState({ w: 360, h: 640 })
	const [iframeNonce, setIframeNonce] = useState(0)

	// Measure available vertical space so the 1080×1920 iframe scales cleanly to exact 9:16.
	useEffect(() => {
		if (!open) return
		setIframeReady(false)
		setReady(false)
		setLoadProgress({ loaded: 0, total: 0 })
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

		// Sync active beat-frame videos in real time and pre-seek upcoming beats so cuts never flash black.
		const doc = iframeRef.current?.contentDocument
		if (!doc) return
		let cache = cachedVideosRef.current
		if (!cache || cache.doc !== doc) {
			const list = Array.from(doc.querySelectorAll<HTMLVideoElement>("video.clip")).map(el => ({
				el,
				start: Number(el.dataset.start) || 0,
				dur: Number(el.dataset.duration) || 0.4,
				srcStart: Number(el.dataset.srcStart) || 0,
				speed: clamp(Number(el.dataset.speed) || 1, 0.25, 16)
			}))
			const maxEnd = list.reduce((m, item) => Math.max(m, item.start + item.dur), 0)
			cache = { doc, list, maxEnd }
			cachedVideosRef.current = cache
			videosAllPausedRef.current = false
		}
		if (t > cache.maxEnd + 0.5 && videosAllPausedRef.current) return
		let anyPlaying = false
		for (const { el: v, start, dur, srcStart, speed } of cache.list) {
			if (Math.abs(v.playbackRate - speed) > 0.01) v.playbackRate = speed
			const active = t >= start && t < start + dur
			const upcoming = t >= start - UPCOMING_LOOKAHEAD_SEC && t < start
			if (active || upcoming) {
				if (v.preload !== "auto") {
					v.preload = "auto"
					if (v.readyState === 0) v.load()
				}
			}
			if (active) {
				const target = srcStart + Math.max(0, t - start) * speed
				if (!isPlaying) {
					smoothSeek(v, target)
				} else if (!v.seeking && Math.abs(v.currentTime - target) > Math.max(0.18, 0.12 * speed)) {
					smoothSeek(v, target)
				}
				v.style.opacity = v.readyState >= 2 ? "1" : "0"
				if (isPlaying && v.paused && v.readyState >= 2) v.play().catch(() => {})
				if (!isPlaying && !v.paused) v.pause()
				if (!v.paused) anyPlaying = true
			} else if (upcoming) {
				if (!v.paused) v.pause()
				v.style.opacity = v.readyState >= 2 ? "1" : "0"
				if (v.readyState >= 1 && !v.seeking && Math.abs(v.currentTime - srcStart) > 0.004) {
					smoothSeek(v, srcStart)
				}
			} else {
				if (!v.paused) v.pause()
				v.style.opacity = v.readyState >= 2 ? "1" : "0"
			}
		}
		videosAllPausedRef.current = !anyPlaying
	}

	// Detect as soon as __timelines.main is registered in the iframe (and report clearly if it fails to initialize).
	useEffect(() => {
		if (!open || iframeReady) return
		const id = setInterval(() => {
			const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
			if (win?.__timelines?.main) {
				setIframeReady(true)
				setLoadError(null)
				clearInterval(id)
			} else if (win?.previewError) {
				setLoadError(win.previewError)
				clearInterval(id)
			}
		}, 60)
		return () => clearInterval(id)
	}, [open, iframeReady, iframeNonce])

	// Preload audio, images, and upcoming videos before starting playback so frames don't flash black or de-sync.
	useEffect(() => {
		if (!open || !iframeReady) return
		let closed = false
		let raf = 0
		const preloadAbort = new AbortController()
		const closeAbort = new AbortController()
		skipPreloadRef.current = () => preloadAbort.abort()

		const targetT =
			startTime !== undefined
				? clamp(startTime, 0, REWIND_TOTAL_DURATION)
				: startFrameIdx > 0 && startFrameIdx < MAIN_BEATS.length
					? MAIN_BEATS[startFrameIdx]
					: 0
		const initialT = clamp(targetT - START_LEAD_IN_SEC, 0, REWIND_TOTAL_DURATION)

		const audio = new Audio("/rewind-assets/audio.mp3")
		audio.preload = "auto"
		audio.muted = mutedRef.current
		audioRef.current = audio
		setReady(false)
		setTime(initialT)
		syncIframeToTime(initialT, false)

		void (async () => {
			await preloadPreviewMedia(
				iframeRef.current?.contentDocument,
				audio,
				initialT,
				preloadAbort.signal,
				(loaded, total) => setLoadProgress({ loaded, total })
			)
			if (closed) return

			// Ensure the initial frame is positioned and audio starts immediately as the loading overlay clears.
			if (audio.readyState >= 1 && Math.abs(audio.currentTime - initialT) > 0.05) {
				audio.currentTime = initialT
			}
			syncIframeToTime(initialT, false)
			await waitFrames(1, closeAbort.signal)
			if (closed) return

			const started = await audio.play().then(() => true, () => false)
			if (closed) return

			skipPreloadRef.current = null
			setPlaying(started)
			setReady(true)

			let lastSyncedTime = -1
			let lastIsPlaying = false
			const tick = () => {
				if (closed) return
				const a = audioRef.current
				if (a) {
					const cur = a.currentTime
					const nowPlaying = !a.paused && !a.ended
					const endedTransition = a.ended && lastIsPlaying
					if (nowPlaying || Math.abs(cur - lastSyncedTime) > 0.001 || nowPlaying !== lastIsPlaying) {
						lastSyncedTime = cur
						lastIsPlaying = nowPlaying
						setTime(cur)
						syncIframeToTime(cur, nowPlaying)
					}
					if (endedTransition) setPlaying(false)
				}
				raf = requestAnimationFrame(tick)
			}
			raf = requestAnimationFrame(tick)
		})()

		return () => {
			closed = true
			skipPreloadRef.current = null
			preloadAbort.abort()
			closeAbort.abort()
			cancelAnimationFrame(raf)
			audio.pause()
			audioRef.current = null
			setPlaying(false)
		}
	}, [open, iframeReady, startFrameIdx, startTime])

	useEffect(() => {
		mutedRef.current = muted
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
	const loadPct = loadProgress.total > 0 ? Math.min(100, Math.round((loadProgress.loaded / loadProgress.total) * 100)) : 0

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
													setIframeReady(false)
													setReady(false)
													setLoadError(null)
													setIframeNonce(n => n + 1)
												}}
											>
												<RotateCcw className="h-3 w-3" />
												Retry
											</Button>
										</>
									) : iframeReady ? (
										<>
											<div className="flex items-center gap-2 text-foreground">
												<Loader2 className="h-4 w-4 animate-spin text-primary" />
												<span className="font-medium tabular-nums">
													Buffering preview… {loadProgress.total > 0 ? `${loadPct}%` : ""}
												</span>
											</div>
											<div className="h-1.5 w-44 overflow-hidden rounded-full bg-zinc-800">
												<div
													className="h-full rounded-full bg-primary transition-[width] duration-150"
													style={{ width: `${loadPct}%` }}
												/>
											</div>
											<p className="max-w-[220px] text-[11px] text-muted-foreground">
												Preloading frames & audio for smooth playback
											</p>
											<Button
												variant="ghost"
												size="xs"
												className="mt-1 text-muted-foreground hover:text-foreground"
												onClick={() => skipPreloadRef.current?.()}
											>
												<Play className="h-3 w-3 fill-current" />
												Play now
											</Button>
										</>
									) : (
										<div className="flex items-center gap-2">
											<Loader2 className="h-4 w-4 animate-spin text-primary" />
											<span>Preparing {year} preview…</span>
										</div>
									)}
								</div>
							)}
							<iframe
								key={iframeNonce}
								ref={iframeRef}
								src={`/rewind-preview/?v=${iframeNonce}&version=${encodeURIComponent(version)}`}
								title={`Rewind ${year} live preview`}
								onLoad={() => {
									const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
									if (win?.__timelines?.main) {
										setIframeReady(true)
										setLoadError(null)
									} else {
										setLoadError(win?.previewError ?? "Preview failed to load manifest.js. Restart the organizer server and retry.")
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
