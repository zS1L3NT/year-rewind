import { Crosshair, Minus, Pause, Play, Plus, Repeat, RotateCcw, Trash2, Volume2, VolumeX } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { INTRO_CUES, introScrollTotalDistance, introScrollYAt, LIB_ROW_HEIGHT } from "@/lib/intro"
import type { IntroScrollFlick } from "@/lib/types"
import { clamp, cn, round2 } from "@/lib/utils"

export const INTRO_TIMELINE_MAX = round2(INTRO_CUES.mainBeat2)
export const INTRO_SCROLL_LOOP_END = round2(INTRO_CUES.tabSwitch + 0.35)

const MAX_FLICKS = 8
const MIN_FLICK_DUR = 0.1
const MAX_FLICK_DUR = 3.0
const MAX_FLICK_DIST = 2500
const WAVEFORM_BUCKETS = 150

const FLICK_COLORS = [
	{ bar: "bg-sky-500/30 border-sky-400/75 text-sky-100", selected: "ring-2 ring-sky-300", fill: "rgba(56, 189, 248, 0.35)", dot: "bg-sky-400" },
	{ bar: "bg-violet-500/30 border-violet-400/75 text-violet-100", selected: "ring-2 ring-violet-300", fill: "rgba(167, 139, 250, 0.35)", dot: "bg-violet-400" },
	{ bar: "bg-emerald-500/30 border-emerald-400/75 text-emerald-100", selected: "ring-2 ring-emerald-300", fill: "rgba(52, 211, 153, 0.35)", dot: "bg-emerald-400" },
	{ bar: "bg-amber-500/30 border-amber-400/75 text-amber-100", selected: "ring-2 ring-amber-300", fill: "rgba(251, 191, 36, 0.35)", dot: "bg-amber-400" },
	{ bar: "bg-rose-500/30 border-rose-400/75 text-rose-100", selected: "ring-2 ring-rose-300", fill: "rgba(251, 113, 133, 0.35)", dot: "bg-rose-400" },
	{ bar: "bg-cyan-500/30 border-cyan-400/75 text-cyan-100", selected: "ring-2 ring-cyan-300", fill: "rgba(34, 211, 238, 0.35)", dot: "bg-cyan-400" }
] as const

// Velocity shape of power3.out (derivative proportional to (1 - p)^2): fast impulse at left, smooth coast to right.
const VELOCITY_CURVE_PATH = (() => {
	const steps = 24
	const pts: string[] = ["M 0 100"]
	for (let i = 0; i <= steps; i++) {
		const p = i / steps
		const x = (p * 100).toFixed(2)
		const y = (100 - (1 - p) ** 2 * 88).toFixed(2)
		pts.push(`L ${x} ${y}`)
	}
	pts.push("L 100 100 Z")
	return pts.join(" ")
})()

interface IntroScrollTimingEditorProps {
	flicks: IntroScrollFlick[]
	isDefault: boolean
	playTime: number
	playing: boolean
	loop: boolean
	loopScope: "scroll" | "full"
	muted: boolean
	onTogglePlay: () => void
	onRestart: () => void
	onSeek: (t: number) => void
	onToggleLoop: () => void
	onLoopScopeChange: (scope: "scroll" | "full") => void
	onToggleMute: () => void
	onChangeFlicks: (next: IntroScrollFlick[], skipHistory?: boolean) => void
	onReset: () => void
}

let cachedWaveform: number[] | null = null

const loadIntroWaveform = async (): Promise<number[]> => {
	if (cachedWaveform) return cachedWaveform
	const res = await fetch("/rewind-assets/audio.mp3")
	if (!res.ok) return []
	const buf = await res.arrayBuffer()
	const ctx = new AudioContext()
	try {
		const audio = await ctx.decodeAudioData(buf)
		const ch = audio.getChannelData(0)
		const totalSamples = Math.min(ch.length, Math.floor(INTRO_TIMELINE_MAX * audio.sampleRate))
		if (totalSamples <= 0) return []
		const perBucket = Math.max(1, Math.floor(totalSamples / WAVEFORM_BUCKETS))
		const raw: number[] = []
		let peakMax = 0.001
		for (let i = 0; i < WAVEFORM_BUCKETS; i++) {
			const start = i * perBucket
			const end = Math.min(totalSamples, start + perBucket)
			let max = 0
			for (let s = start; s < end; s += 2) {
				const v = Math.abs(ch[s])
				if (v > max) max = v
			}
			raw.push(max)
			if (max > peakMax) peakMax = max
		}
		cachedWaveform = raw.map(v => Math.max(0.06, v / peakMax))
		return cachedWaveform
	} finally {
		void ctx.close()
	}
}

const makeNextFlick = (existing: IntroScrollFlick[], playTime: number): IntroScrollFlick => {
	if (existing.length === 0) {
		return { start: 0.4, duration: 1.2, distance: 1200 }
	}
	const lastEnd = existing.reduce((m, f) => Math.max(m, f.start + f.duration), 0)
	const candidateStart = lastEnd < INTRO_CUES.tabSwitch - 0.35 ? lastEnd + 0.05 : clamp(playTime, 0, INTRO_CUES.tabSwitch - 0.45)
	const start = round2(clamp(candidateStart, 0, INTRO_CUES.tabSwitch - 0.25))
	const avail = INTRO_CUES.tabSwitch - start - 0.08
	const duration = round2(clamp(avail > 0.3 ? Math.min(avail, 0.9) : 0.65, MIN_FLICK_DUR, MAX_FLICK_DUR))
	return { start, duration, distance: 600 }
}

export function IntroScrollTimingEditor({
	flicks,
	isDefault,
	playTime,
	playing,
	loop,
	loopScope,
	muted,
	onTogglePlay,
	onRestart,
	onSeek,
	onToggleLoop,
	onLoopScopeChange,
	onToggleMute,
	onChangeFlicks,
	onReset
}: IntroScrollTimingEditorProps) {
	const [selectedIdx, setSelectedIdx] = useState<number | null>(flicks.length > 0 ? 0 : null)
	const [waveform, setWaveform] = useState<number[]>(cachedWaveform ?? [])

	const trackRef = useRef<HTMLDivElement>(null)
	const sliderCommittedRef = useRef(false)

	useEffect(() => {
		if (cachedWaveform) return
		let cancelled = false
		void loadIntroWaveform()
			.then(peaks => {
				if (!cancelled && peaks.length) setWaveform(peaks)
			})
			.catch(() => {})
		return () => {
			cancelled = true
		}
	}, [])

	useEffect(() => {
		if (selectedIdx !== null && selectedIdx >= flicks.length) {
			setSelectedIdx(flicks.length > 0 ? flicks.length - 1 : null)
		}
	}, [flicks.length, selectedIdx])

	const loopEnd = loopScope === "scroll" ? INTRO_SCROLL_LOOP_END : INTRO_TIMELINE_MAX
	const totalDistance = useMemo(() => introScrollTotalDistance(flicks), [flicks])
	const lastEnd = useMemo(() => flicks.reduce((m, f) => Math.max(m, f.start + f.duration), 0), [flicks])
	const pastTab = lastEnd > INTRO_CUES.tabSwitch + 0.12

	// Cumulative scroll position path for the mini position graph (only recomputed when flicks change)
	const scrollPath = useMemo(() => {
		const samples = 120
		const maxScroll = Math.max(2000, totalDistance, 1)
		const linePts: string[] = []
		for (let i = 0; i <= samples; i++) {
			const t = (i / samples) * INTRO_TIMELINE_MAX
			const scrolled = -introScrollYAt(flicks, t)
			const x = (i / samples) * 100
			const y = 6 + (scrolled / maxScroll) * 86
			linePts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`)
		}
		const line = linePts.join(" ")
		const area = `${line} L 100 96 L 0 96 Z`
		return { line, area, maxScroll }
	}, [flicks, totalDistance])
	const curY = 6 + (-introScrollYAt(flicks, playTime) / scrollPath.maxScroll) * 86

	const waveformSvg = useMemo(
		() =>
			waveform.length > 0 ? (
				<svg
					viewBox={`0 0 ${WAVEFORM_BUCKETS} 100`}
					preserveAspectRatio="none"
					className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
				>
					{waveform.map((amp, i) => {
						const h = Math.max(4, amp * 86)
						return (
							<rect
								key={i}
								x={i + 0.15}
								y={(100 - h) / 2}
								width={0.68}
								height={h}
								rx={0.3}
								fill="currentColor"
								className="text-zinc-400"
							/>
						)
					})}
				</svg>
			) : null,
		[waveform]
	)

	const pct = (t: number) => `${clamp((t / INTRO_TIMELINE_MAX) * 100, 0, 100).toFixed(3)}%`

	const updateFlick = (idx: number, patch: Partial<IntroScrollFlick>, skipHistory = false) => {
		const next = flicks.map((f, i) => {
			if (i !== idx) return f
			return {
				start: round2(clamp(patch.start ?? f.start, 0, INTRO_TIMELINE_MAX - MIN_FLICK_DUR)),
				duration: round2(clamp(patch.duration ?? f.duration, MIN_FLICK_DUR, MAX_FLICK_DUR)),
				distance: Math.round(clamp(patch.distance ?? f.distance, 0, MAX_FLICK_DIST))
			}
		})
		onChangeFlicks(next, skipHistory)
	}

	const addFlick = () => {
		if (flicks.length >= MAX_FLICKS) return
		const next = [...flicks, makeNextFlick(flicks, playTime)]
		onChangeFlicks(next, false)
		setSelectedIdx(next.length - 1)
	}

	const removeFlick = (idx: number) => {
		const next = flicks.filter((_, i) => i !== idx)
		onChangeFlicks(next, false)
		setSelectedIdx(prev => (prev === null ? null : prev === idx ? (next.length ? Math.min(idx, next.length - 1) : null) : prev > idx ? prev - 1 : prev))
	}

	const setFlickCount = (target: number) => {
		const count = clamp(target, 0, MAX_FLICKS)
		if (count === flicks.length) return
		if (count < flicks.length) {
			onChangeFlicks(flicks.slice(0, count), false)
			return
		}
		const next = [...flicks]
		while (next.length < count) next.push(makeNextFlick(next, playTime))
		onChangeFlicks(next, false)
		setSelectedIdx(next.length - 1)
	}

	const handleTrackScrub = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0 || !trackRef.current) return
		e.preventDefault()
		const rect = trackRef.current.getBoundingClientRect()
		const seekFromX = (cx: number) => onSeek(round2(clamp(((cx - rect.left) / rect.width) * INTRO_TIMELINE_MAX, 0, INTRO_TIMELINE_MAX)))
		const onMove = (ev: PointerEvent) => seekFromX(ev.clientX)
		const onUp = () => {
			window.removeEventListener("pointermove", onMove)
			window.removeEventListener("pointerup", onUp)
			window.removeEventListener("pointercancel", onUp)
		}
		window.addEventListener("pointermove", onMove)
		window.addEventListener("pointerup", onUp)
		window.addEventListener("pointercancel", onUp)
		seekFromX(e.clientX)
	}

	const handleBarDrag = (e: React.PointerEvent, idx: number, kind: "move" | "left" | "right") => {
		if (e.button !== 0 || !trackRef.current) return
		e.stopPropagation()
		e.preventDefault()
		setSelectedIdx(idx)

		const rect = trackRef.current.getBoundingClientRect()
		const startX = e.clientX
		const orig = flicks[idx]
		let committed = false

		const onMove = (ev: PointerEvent) => {
			const dt = ((ev.clientX - startX) / rect.width) * INTRO_TIMELINE_MAX
			let start = orig.start
			let duration = orig.duration
			if (kind === "move") {
				start = round2(clamp(orig.start + dt, 0, INTRO_TIMELINE_MAX - orig.duration))
			} else if (kind === "right") {
				duration = round2(clamp(orig.duration + dt, MIN_FLICK_DUR, Math.min(MAX_FLICK_DUR, INTRO_TIMELINE_MAX - orig.start)))
			} else {
				const origEnd = orig.start + orig.duration
				const nextStart = round2(clamp(orig.start + dt, 0, origEnd - MIN_FLICK_DUR))
				const nextDur = round2(clamp(origEnd - nextStart, MIN_FLICK_DUR, MAX_FLICK_DUR))
				start = round2(origEnd - nextDur)
				duration = nextDur
			}
			const skipHistory = committed
			committed = true
			const next = flicks.map((f, i) => (i === idx ? { ...f, start, duration } : f))
			onChangeFlicks(next, skipHistory)
		}
		const onUp = () => {
			window.removeEventListener("pointermove", onMove)
			window.removeEventListener("pointerup", onUp)
			window.removeEventListener("pointercancel", onUp)
		}
		window.addEventListener("pointermove", onMove)
		window.addEventListener("pointerup", onUp)
		window.addEventListener("pointercancel", onUp)
	}

	const trackLaneHeight = flicks.length <= 2 ? 32 : flicks.length <= 4 ? 24 : 20
	const trackHeight = Math.max(88, 22 + flicks.length * (trackLaneHeight + 6))

	return (
		<div className="flex flex-col gap-4">
			{/* Transport & Playback */}
			<section className="rounded-2xl border border-border/80 bg-card/60 p-3.5 space-y-3">
				<div className="flex items-center gap-1.5">
					<Button variant="default" size="icon-sm" onClick={onTogglePlay} aria-label={playing ? "Pause" : "Play"}>
						{playing ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
					</Button>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button variant="ghost" size="icon-sm" onClick={onRestart} aria-label="Restart from 0.00s">
								<RotateCcw className="h-3.5 w-3.5" />
							</Button>
						</TooltipTrigger>
						<TooltipContent>Restart (0.00s)</TooltipContent>
					</Tooltip>

					<div className="ml-1 font-mono text-xs tabular-nums">
						<span className="font-semibold text-foreground">{playTime.toFixed(2)}s</span>
						<span className="text-muted-foreground"> / {loopEnd.toFixed(2)}s</span>
					</div>

					<div className="ml-auto flex items-center gap-1">
						<div className="inline-flex items-center rounded-md border border-border bg-background p-0.5 text-[11px]">
							<button
								type="button"
								onClick={() => onLoopScopeChange("scroll")}
								className={cn(
									"rounded px-2 py-0.5 font-medium transition-colors cursor-pointer",
									loopScope === "scroll" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
								)}
							>
								Scroll
							</button>
							<button
								type="button"
								onClick={() => onLoopScopeChange("full")}
								className={cn(
									"rounded px-2 py-0.5 font-medium transition-colors cursor-pointer",
									loopScope === "full" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
								)}
							>
								Full
							</button>
						</div>

						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant={loop ? "secondary" : "ghost"}
									size="icon-sm"
									onClick={onToggleLoop}
									aria-label="Toggle loop"
								>
									<Repeat className={cn("h-3.5 w-3.5", loop && "text-primary")} />
								</Button>
							</TooltipTrigger>
							<TooltipContent>{loop ? "Looping on" : "Looping off"}</TooltipContent>
						</Tooltip>

						<Button variant="ghost" size="icon-sm" onClick={onToggleMute} aria-label={muted ? "Unmute" : "Mute"}>
							{muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
						</Button>
					</div>
				</div>

				{/* Interactive Audio-Waveform + Flick Timeline */}
				<div className="select-none space-y-1">
					{/* Time Ruler */}
					<div
						ref={trackRef}
						onPointerDown={handleTrackScrub}
						className="relative h-5 cursor-pointer text-[10px] font-mono text-muted-foreground tabular-nums"
					>
						{[0, 1, 2, 3, 4, 5].map(sec => (
							<span
								key={sec}
								style={{ left: pct(sec) }}
								className={cn("absolute top-0.5", sec > 0 && "-translate-x-1/2")}
							>
								{sec}s
							</span>
						))}
						<span
							style={{ left: pct(INTRO_CUES.tabSwitch) }}
							className="absolute top-0.5 -translate-x-1/2 rounded bg-amber-500/15 px-1 text-[9px] font-medium text-amber-300"
						>
							Tab
						</span>
						<span
							style={{ left: pct(INTRO_CUES.albumZoom) }}
							className="absolute top-0.5 -translate-x-1/2 rounded bg-violet-500/15 px-1 text-[9px] font-medium text-violet-300"
						>
							F1
						</span>
					</div>

					{/* Waveform + Draggable Flick Bars */}
					<div
						onPointerDown={handleTrackScrub}
						style={{ height: trackHeight }}
						className="relative overflow-hidden rounded-xl border border-border/80 bg-zinc-950/90 cursor-pointer touch-none"
					>
						{/* Audio Waveform */}
						{waveformSvg}

						{/* Dim area outside loop range */}
						{loop && loopEnd < INTRO_TIMELINE_MAX - 0.05 && (
							<div
								style={{ left: pct(loopEnd), right: 0 }}
								className="pointer-events-none absolute inset-y-0 border-l border-white/25 bg-black/45"
							/>
						)}

						{/* Cue markers */}
						<div
							style={{ left: pct(INTRO_CUES.tabSwitch) }}
							title={`Collections tab switch (${INTRO_CUES.tabSwitch.toFixed(2)}s)`}
							className="pointer-events-none absolute inset-y-0 w-px border-l border-dashed border-amber-400/70"
						/>
						<div
							style={{ left: pct(INTRO_CUES.albumZoom) }}
							title={`Frame 1 zoom (${INTRO_CUES.albumZoom.toFixed(2)}s)`}
							className="pointer-events-none absolute inset-y-0 w-px border-l border-dashed border-violet-400/70"
						/>

						{/* Flick Bars */}
						{flicks.map((f, idx) => {
							const color = FLICK_COLORS[idx % FLICK_COLORS.length]
							const left = clamp((f.start / INTRO_TIMELINE_MAX) * 100, 0, 100)
							const width = clamp((f.duration / INTRO_TIMELINE_MAX) * 100, 1.5, 100 - left)
							const top = 11 + idx * (trackLaneHeight + 6)
							const isSelected = selectedIdx === idx
							return (
								<div
									key={idx}
									onPointerDown={e => handleBarDrag(e, idx, "move")}
									style={{
										left: `${left}%`,
										width: `${width}%`,
										top,
										height: trackLaneHeight
									}}
									title={`Flick ${idx + 1}: ${f.start.toFixed(2)}s → ${(f.start + f.duration).toFixed(2)}s (${f.distance}px). Drag to move, drag edges to resize.`}
									className={cn(
										"group absolute flex items-center overflow-hidden rounded-md border backdrop-blur-[1px] cursor-grab active:cursor-grabbing",
										color.bar,
										isSelected && color.selected
									)}
								>
									{/* Deceleration velocity profile */}
									<svg
										viewBox="0 0 100 100"
										preserveAspectRatio="none"
										className="pointer-events-none absolute inset-0 h-full w-full"
									>
										<path d={VELOCITY_CURVE_PATH} fill={color.fill} />
									</svg>

									{/* Left resize handle */}
									<div
										onPointerDown={e => handleBarDrag(e, idx, "left")}
										className="absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize hover:bg-white/30"
									/>

									<span className="relative z-[1] truncate px-2 font-mono text-[10px] font-semibold drop-shadow-sm tabular-nums">
										#{idx + 1} · {f.distance}px
									</span>

									{/* Right resize handle */}
									<div
										onPointerDown={e => handleBarDrag(e, idx, "right")}
										className="absolute inset-y-0 right-0 z-10 w-2 cursor-ew-resize hover:bg-white/30"
									/>
								</div>
							)
						})}

						{flicks.length === 0 && (
							<div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">
								No scroll flicks — grid stays static
							</div>
						)}

						{/* Playhead */}
						<div
							style={{ left: pct(playTime) }}
							className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-primary shadow-[0_0_8px_rgba(255,255,255,0.6)]"
						/>
					</div>

					{/* Mini Cumulative Scroll Position Graph */}
					<div
						onPointerDown={handleTrackScrub}
						className="relative h-9 overflow-hidden rounded-lg border border-border/60 bg-zinc-950/75 cursor-pointer touch-none"
					>
						<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none h-full w-full">
							<path d={scrollPath.area} fill="rgba(56, 189, 248, 0.14)" />
							<path d={scrollPath.line} fill="none" stroke="rgba(56, 189, 248, 0.85)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
						</svg>
						<div
							style={{ left: pct(INTRO_CUES.tabSwitch) }}
							className="pointer-events-none absolute inset-y-0 w-px border-l border-dashed border-amber-400/50"
						/>
						<div
							style={{ left: pct(playTime) }}
							className="pointer-events-none absolute inset-y-0 w-px bg-primary/80"
						/>
						<div
							style={{ left: pct(playTime), top: `${curY}%` }}
							className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-primary"
						/>
						<span className="pointer-events-none absolute left-1.5 top-0.5 font-mono text-[9px] text-muted-foreground/80">
							0px
						</span>
						<span className="pointer-events-none absolute bottom-0.5 right-1.5 font-mono text-[9px] text-muted-foreground/80 tabular-nums">
							{Math.round(scrollPath.maxScroll)}px
						</span>
					</div>
				</div>
			</section>

			{/* Flick Count, Summary & Per-Flick Controls */}
			<section className="rounded-2xl border border-border/80 bg-card/60 p-3.5 space-y-3">
				<div className="flex items-center justify-between gap-2">
					<div>
						<h2 className="text-xs font-semibold text-foreground">Scroll Flicks</h2>
						<p className="text-[11px] text-muted-foreground tabular-nums">
							{totalDistance.toLocaleString()} px · {(totalDistance / LIB_ROW_HEIGHT).toFixed(1)} rows
							{flicks.length > 0 && (
								<>
									{" · "}
									<span className={cn(pastTab && "text-amber-400")}>
										ends {lastEnd.toFixed(2)}s
										{pastTab ? " (past Tab)" : ""}
									</span>
								</>
							)}
						</p>
					</div>

					<div className="flex items-center gap-1.5">
						{!isDefault && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant="ghost" size="xs" onClick={onReset}>
										<RotateCcw className="h-3 w-3" />
										<span>Reset</span>
									</Button>
								</TooltipTrigger>
								<TooltipContent>Restore default 2-flick scroll</TooltipContent>
							</Tooltip>
						)}

						{/* Scroll Count Stepper */}
						<div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5">
							<Button
								variant="ghost"
								size="icon-xs"
								disabled={flicks.length <= 0}
								onClick={() => setFlickCount(flicks.length - 1)}
								aria-label="Decrease scroll count"
							>
								<Minus className="h-3 w-3" />
							</Button>
							<span className="min-w-[26px] text-center font-mono text-xs font-semibold tabular-nums">
								{flicks.length}
							</span>
							<Button
								variant="ghost"
								size="icon-xs"
								disabled={flicks.length >= MAX_FLICKS}
								onClick={() => setFlickCount(flicks.length + 1)}
								aria-label="Increase scroll count"
							>
								<Plus className="h-3 w-3" />
							</Button>
						</div>
					</div>
				</div>

				{/* Individual Flick Cards */}
				<div className="space-y-2.5">
					{flicks.map((f, idx) => {
						const color = FLICK_COLORS[idx % FLICK_COLORS.length]
						const isSelected = selectedIdx === idx
						const end = f.start + f.duration
						return (
							<div
								key={idx}
								onClick={() => setSelectedIdx(idx)}
								className={cn(
									"rounded-xl border p-2.5 space-y-2 transition-colors",
									isSelected
										? "border-primary/70 bg-primary/[0.06]"
										: "border-border/70 bg-background/60 hover:border-border"
								)}
							>
								<div className="flex items-center justify-between gap-2">
									<div className="flex items-center gap-2">
										<span className={cn("h-2 w-2 rounded-full", color.dot)} />
										<span className="text-xs font-semibold text-foreground">Flick {idx + 1}</span>
										<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
											{f.start.toFixed(2)}s → {end.toFixed(2)}s
										</span>
									</div>

									<div className="flex items-center gap-0.5">
										<Tooltip>
											<TooltipTrigger asChild>
												<Button
													variant="ghost"
													size="icon-xs"
													onClick={e => {
														e.stopPropagation()
														updateFlick(idx, { start: playTime }, false)
													}}
													aria-label="Set start to current playhead"
												>
													<Crosshair className="h-3 w-3" />
												</Button>
											</TooltipTrigger>
											<TooltipContent>Start at playhead ({playTime.toFixed(2)}s)</TooltipContent>
										</Tooltip>
										<Tooltip>
											<TooltipTrigger asChild>
												<Button
													variant="ghost"
													size="icon-xs"
													onClick={e => {
														e.stopPropagation()
														removeFlick(idx)
													}}
													aria-label={`Remove Flick ${idx + 1}`}
												>
													<Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
												</Button>
											</TooltipTrigger>
											<TooltipContent>Remove flick</TooltipContent>
										</Tooltip>
									</div>
								</div>

								<div className="space-y-1.5 text-[11px]">
									{/* Start */}
									<div className="flex items-center gap-2">
										<span className="w-14 text-muted-foreground">Start</span>
										<Slider
											min={0}
											max={round2(INTRO_CUES.tabSwitch + 0.3)}
											step={0.01}
											value={[f.start]}
											onPointerDown={() => {
												sliderCommittedRef.current = false
											}}
											onValueChange={([v]) => {
												const skip = sliderCommittedRef.current
												sliderCommittedRef.current = true
												updateFlick(idx, { start: v }, skip)
											}}
											className="flex-1"
										/>
										<div className="flex items-center gap-0.5">
											<input
												type="number"
												step={0.05}
												min={0}
												max={INTRO_TIMELINE_MAX}
												value={f.start}
												aria-label={`Flick ${idx + 1} start seconds`}
												onChange={e => {
													const n = Number(e.target.value)
													if (Number.isFinite(n)) updateFlick(idx, { start: n }, false)
												}}
												className="w-14 rounded border border-border bg-background px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums focus:border-primary focus:outline-none"
											/>
											<span className="w-3 text-[10px] text-muted-foreground">s</span>
										</div>
									</div>

									{/* Duration */}
									<div className="flex items-center gap-2">
										<span className="w-14 text-muted-foreground">Duration</span>
										<Slider
											min={MIN_FLICK_DUR}
											max={MAX_FLICK_DUR}
											step={0.01}
											value={[f.duration]}
											onPointerDown={() => {
												sliderCommittedRef.current = false
											}}
											onValueChange={([v]) => {
												const skip = sliderCommittedRef.current
												sliderCommittedRef.current = true
												updateFlick(idx, { duration: v }, skip)
											}}
											className="flex-1"
										/>
										<div className="flex items-center gap-0.5">
											<input
												type="number"
												step={0.05}
												min={MIN_FLICK_DUR}
												max={MAX_FLICK_DUR}
												value={f.duration}
												aria-label={`Flick ${idx + 1} duration seconds`}
												onChange={e => {
													const n = Number(e.target.value)
													if (Number.isFinite(n)) updateFlick(idx, { duration: n }, false)
												}}
												className="w-14 rounded border border-border bg-background px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums focus:border-primary focus:outline-none"
											/>
											<span className="w-3 text-[10px] text-muted-foreground">s</span>
										</div>
									</div>

									{/* Scroll Amount */}
									<div className="flex items-center gap-2">
										<span className="w-14 text-muted-foreground">Amount</span>
										<Slider
											min={0}
											max={MAX_FLICK_DIST}
											step={10}
											value={[f.distance]}
											onPointerDown={() => {
												sliderCommittedRef.current = false
											}}
											onValueChange={([v]) => {
												const skip = sliderCommittedRef.current
												sliderCommittedRef.current = true
												updateFlick(idx, { distance: v }, skip)
											}}
											className="flex-1"
										/>
										<div className="flex items-center gap-0.5">
											<input
												type="number"
												step={20}
												min={0}
												max={MAX_FLICK_DIST}
												value={f.distance}
												aria-label={`Flick ${idx + 1} scroll pixels`}
												onChange={e => {
													const n = Number(e.target.value)
													if (Number.isFinite(n)) updateFlick(idx, { distance: n }, false)
												}}
												className="w-14 rounded border border-border bg-background px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums focus:border-primary focus:outline-none"
											/>
											<span className="w-3 text-[10px] text-muted-foreground">px</span>
										</div>
									</div>
								</div>
							</div>
						)
					})}

					{flicks.length < MAX_FLICKS && (
						<Button variant="secondary" size="sm" onClick={addFlick} className="w-full">
							<Plus className="h-3.5 w-3.5" />
							<span>Add scroll flick</span>
						</Button>
					)}
				</div>
			</section>
		</div>
	)
}
