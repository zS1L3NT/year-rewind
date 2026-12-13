import { AlignCenterHorizontal, Pause, Play, RotateCcw, Route, Shuffle, Sparkles } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
	BURST_CARD_H,
	BURST_CARD_W,
	BURST_CLOSING_TARGET,
	BURST_MAIN_TARGET,
	BURST_PATTERNS,
	burstCardAsFrame,
	clampBurstPlacement,
	CLOSING_POSES,
	getBurstPattern,
	resolveAllBurstPlacements,
	STAGE_H,
	STAGE_W
} from "@/lib/burst"
import { OUTRO_BEATS, RAPID_BEATS, REWIND_TOTAL_DURATION } from "@/lib/rewindTiming"
import type { BurstPatternId, BurstPlacement, Frame, LibraryItem, NormalizedBurst } from "@/lib/types"
import { clamp, cn, pad } from "@/lib/utils"
import { FrameCanvas } from "./FrameCanvas"

export type BurstSelection = { group: "main" | "closing"; idx: number }

const ALL_STEP_BEATS = [...RAPID_BEATS, ...OUTRO_BEATS] as const
const TOTAL_STEPS = BURST_MAIN_TARGET + BURST_CLOSING_TARGET

function PatternMiniGlyph({ patternId, seed, active }: { patternId: BurstPatternId; seed?: number; active: boolean }) {
	const spots = getBurstPattern(patternId, patternId === "random" ? seed : undefined).spots
	const points = spots.map(s => `${(s.x * 24).toFixed(1)},${(s.y * 42).toFixed(1)}`).join(" ")
	return (
		<svg viewBox="0 0 24 42" className="h-8 w-[18px] shrink-0 overflow-visible rounded-[3px] bg-black/70 ring-1 ring-white/10">
			<polyline
				points={points}
				fill="none"
				stroke={active ? "rgba(255,159,10,0.5)" : "rgba(255,255,255,0.22)"}
				strokeWidth="1"
				strokeLinejoin="round"
			/>
			{spots.map((s, i) => (
				<circle
					key={i}
					cx={s.x * 24}
					cy={s.y * 42}
					r={i === 0 || i === spots.length - 1 ? 1.7 : 1}
					fill={
						i === 0
							? "#38bdf8"
							: i === spots.length - 1
								? "#ff9f0a"
								: active
									? "rgba(255,255,255,0.88)"
									: "rgba(255,255,255,0.48)"
					}
				/>
			))}
		</svg>
	)
}

interface BurstPatternPanelProps {
	burst: NormalizedBurst
	selection: BurstSelection | null
	onSelectPattern: (pattern: BurstPatternId) => void
	onShuffleRandom: () => void
	onUpdatePlacement: (idx: number, placement: BurstPlacement | undefined, skipHistory?: boolean) => void
	onResetAllPlacements: () => void
	onOpenStage?: () => void
}

/**
 * Pattern presets + selected burst card placement micro-controls, styled identically
 * to FrameEditor's Zone 2 Inspector cards.
 */
export function BurstPatternPanel({
	burst,
	selection,
	onSelectPattern,
	onShuffleRandom,
	onUpdatePlacement,
	onResetAllPlacements,
	onOpenStage
}: BurstPatternPanelProps) {
	const sliderDraggingRef = useRef(false)
	const hasAnyCustom = burst.frames.some(c => Boolean(c.placement))
	const allPlacements = resolveAllBurstPlacements(burst)
	const selectedMainIdx = selection?.group === "main" && selection.idx < Math.min(BURST_MAIN_TARGET, burst.frames.length) ? selection.idx : null
	const selectedCard = selectedMainIdx !== null ? burst.frames[selectedMainIdx] : undefined
	const selectedPlacement = selectedMainIdx !== null ? allPlacements[selectedMainIdx] : null

	return (
		<div className="space-y-3 rounded-xl border border-border bg-background/80 p-3">
			<div className="flex items-center justify-between gap-2">
				<span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
					<Sparkles className="h-3 w-3 text-sky-400" />
					Burst Pattern
				</span>
				<div className="flex items-center gap-1.5">
					{burst.pattern === "random" && (
						<button
							type="button"
							onClick={onShuffleRandom}
							title="Roll a fresh coverage-seeking random layout (keeps manually placed cards locked)"
							className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-foreground hover:border-primary/60 hover:text-primary cursor-pointer"
						>
							<Shuffle className="h-2.5 w-2.5" />
							Shuffle
						</button>
					)}
					{hasAnyCustom && (
						<button
							type="button"
							onClick={onResetAllPlacements}
							className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
						>
							<RotateCcw className="h-2.5 w-2.5" />
							Reset
						</button>
					)}
					{onOpenStage && (
						<button
							type="button"
							onClick={onOpenStage}
							className="rounded px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 cursor-pointer"
						>
							Edit on 9:16 →
						</button>
					)}
				</div>
			</div>

			<div className="grid grid-cols-3 gap-1.5">
				{BURST_PATTERNS.map(p => {
					const active = burst.pattern === p.id
					return (
						<button
							key={p.id}
							type="button"
							title={p.id === "random" && active ? "Click again to shuffle a fresh random fill" : p.description}
							aria-pressed={active}
							onClick={() => (p.id === "random" && active ? onShuffleRandom() : onSelectPattern(p.id))}
							className={cn(
								"pressable flex flex-col items-center gap-1 rounded-lg border px-1.5 py-1.5 text-center cursor-pointer",
								active
									? "border-primary bg-primary/12 text-primary"
									: "border-border bg-card/60 text-muted-foreground hover:border-zinc-600 hover:text-foreground"
							)}
						>
							<PatternMiniGlyph patternId={p.id} seed={burst.patternSeed} active={active} />
							<span className="w-full truncate text-[10px] font-medium leading-tight">{p.label}</span>
						</button>
					)
				})}
			</div>

			{selectedMainIdx !== null && selectedPlacement && (
				<div className="space-y-2.5 border-t border-border/70 pt-3">
					<div className="flex items-center justify-between gap-2">
						<span className="text-[11px] font-semibold text-foreground tabular-nums">
							Card #{pad(selectedMainIdx + 1)} Position{" "}
							<span className="font-mono text-[10px] font-normal text-muted-foreground">
								({Math.round(selectedPlacement.x * 100)}%, {Math.round(selectedPlacement.y * 100)}%)
							</span>
						</span>
						<div className="flex items-center gap-1">
							<button
								type="button"
								onClick={() => onUpdatePlacement(selectedMainIdx, clampBurstPlacement({ ...selectedPlacement, x: 0.5, y: 0.5 }))}
								className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
							>
								<AlignCenterHorizontal className="h-2.5 w-2.5" />
								Center
							</button>
							{selectedCard?.placement && (
								<button
									type="button"
									onClick={() => onUpdatePlacement(selectedMainIdx, undefined)}
									className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
								>
									<RotateCcw className="h-2.5 w-2.5" />
									Reset
								</button>
							)}
						</div>
					</div>

					<div className="grid grid-cols-2 gap-3">
						<div className="space-y-1.5">
							<div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
								<span>Tilt</span>
								<span className="font-mono text-foreground">{selectedPlacement.r}°</span>
							</div>
							<Slider
								aria-label="Card rotation"
								min={-30}
								max={30}
								step={1}
								value={[Math.round(selectedPlacement.r)]}
								onValueChange={([r]) => {
									const skip = sliderDraggingRef.current
									sliderDraggingRef.current = true
									onUpdatePlacement(selectedMainIdx, clampBurstPlacement({ ...selectedPlacement, r }), skip)
								}}
								onValueCommit={() => {
									sliderDraggingRef.current = false
								}}
							/>
						</div>
						<div className="space-y-1.5">
							<div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
								<span>Size</span>
								<span className="font-mono text-foreground">{Math.round((selectedPlacement.scale ?? 1) * 100)}%</span>
							</div>
							<Slider
								aria-label="Card scale"
								min={60}
								max={135}
								step={2}
								value={[Math.round((selectedPlacement.scale ?? 1) * 100)]}
								onValueChange={([pct]) => {
									const skip = sliderDraggingRef.current
									sliderDraggingRef.current = true
									onUpdatePlacement(selectedMainIdx, clampBurstPlacement({ ...selectedPlacement, scale: pct / 100 }), skip)
								}}
								onValueCommit={() => {
									sliderDraggingRef.current = false
								}}
							/>
						</div>
					</div>
				</div>
			)}
		</div>
	)
}

interface BurstStageCanvasProps {
	burst: NormalizedBurst
	year: string
	byId: Map<string, LibraryItem>
	backdropFrame?: Frame
	selection: BurstSelection | null
	modalOverlayOpen?: boolean
	onSelect: (sel: BurstSelection) => void
	onInspectCard: (sel: BurstSelection) => void
	onUpdatePlacement: (idx: number, placement: BurstPlacement | undefined, skipHistory?: boolean) => void
}

/**
 * Full-height Zone 3 interactive 9:16 1080×1920 Burst Stage:
 * drag cards directly on the frame, preview the 2026 halfway fade-in & Closing 4 top overlay,
 * and play/scrub the 28-beat Act 3 + Act 4 sequence synced with the real song.
 */
export function BurstStageCanvas({
	burst,
	year,
	byId,
	backdropFrame,
	selection,
	modalOverlayOpen = false,
	onSelect,
	onInspectCard,
	onUpdatePlacement
}: BurstStageCanvasProps) {
	const stageWrapRef = useRef<HTMLDivElement>(null)
	const stageBoxRef = useRef<HTMLDivElement>(null)
	const audioRef = useRef<HTMLAudioElement | null>(null)

	const [stageDims, setStageDims] = useState({ w: 320, h: 568 })
	const [step, setStep] = useState(TOTAL_STEPS - 1)
	const [playing, setPlaying] = useState(false)
	const [showPath, setShowPath] = useState(false)
	const [draggingIdx, setDraggingIdx] = useState<number | null>(null)
	const [dragOverride, setDragOverride] = useState<{ idx: number; placement: BurstPlacement } | null>(null)
	const [snapGuides, setSnapGuides] = useState({ x: false, y: false })

	useEffect(() => {
		const el = stageWrapRef.current
		if (!el) return
		const update = () => {
			const r = el.getBoundingClientRect()
			if (r.width <= 0 || r.height <= 0) return
			const h = Math.min(r.height, (r.width * 16) / 9)
			const w = (h * 9) / 16
			setStageDims({ w: Math.max(120, Math.floor(w)), h: Math.max(213, Math.floor(h)) })
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		return () => ro.disconnect()
	}, [])

	// K toggles playback when on the 9:16 stage (matching Main Timeline Editor)
	useEffect(() => {
		if (modalOverlayOpen) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true']")) return
			if (e.key.toLowerCase() === "k") {
				e.preventDefault()
				setPlaying(p => !p)
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [modalOverlayOpen])

	useEffect(() => {
		if (!playing) {
			audioRef.current?.pause()
			return
		}
		const audio = audioRef.current ?? new Audio("/rewind-assets/audio.mp3")
		audioRef.current = audio
		const startStep = step >= TOTAL_STEPS - 1 ? 0 : step
		audio.currentTime = ALL_STEP_BEATS[startStep]
		audio.play().catch(() => setPlaying(false))

		let raf = 0
		const tick = () => {
			if (audio.paused || audio.ended || audio.currentTime >= REWIND_TOTAL_DURATION - 0.03) {
				audio.pause()
				setPlaying(false)
				setStep(TOTAL_STEPS - 1)
				return
			}
			const t = audio.currentTime
			let activeIdx = 0
			for (let i = ALL_STEP_BEATS.length - 1; i >= 0; i--) {
				if (t >= ALL_STEP_BEATS[i] - 0.01) {
					activeIdx = i
					break
				}
			}
			setStep(activeIdx)
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => {
			cancelAnimationFrame(raf)
			audio.pause()
		}
	}, [playing])

	useEffect(
		() => () => {
			audioRef.current?.pause()
			audioRef.current = null
		},
		[]
	)

	// Reveal the selected card at its beat step when user picks a card in the left rail
	useEffect(() => {
		if (playing || !selection) return
		if (selection.group === "main" && selection.idx < BURST_MAIN_TARGET) {
			if (step < selection.idx || step >= BURST_MAIN_TARGET) setStep(selection.idx)
		} else if (selection.group === "closing" && selection.idx < BURST_CLOSING_TARGET) {
			setStep(BURST_MAIN_TARGET + selection.idx)
		}
	}, [selection?.group, selection?.idx])

	const selectedMainIdx = selection?.group === "main" && selection.idx < BURST_MAIN_TARGET ? selection.idx : null
	const visibleBurstCount = Math.min(BURST_MAIN_TARGET, step + 1)
	const visibleClosingCount = step >= BURST_MAIN_TARGET ? Math.min(BURST_CLOSING_TARGET, step - BURST_MAIN_TARGET + 1) : 0

	const burstStartT = RAPID_BEATS[0]
	const halfBurstDur = (OUTRO_BEATS[0] - burstStartT) * 0.5
	const currentBeatT = ALL_STEP_BEATS[clamp(step, 0, ALL_STEP_BEATS.length - 1)]
	const yearOpacity = clamp((currentBeatT - burstStartT) / Math.max(0.01, halfBurstDur), 0, 1)

	const baseResolvedSpots = resolveAllBurstPlacements(burst)

	const handleCardPointerDown = (e: React.PointerEvent, idx: number) => {
		if (e.button !== 0 || !stageBoxRef.current) return
		e.preventDefault()
		e.stopPropagation()
		if (playing) setPlaying(false)
		onSelect({ group: "main", idx })

		const rect = stageBoxRef.current.getBoundingClientRect()
		const orig = baseResolvedSpots[idx]
		const startX = e.clientX
		const startY = e.clientY
		let moved = false
		let latest = orig

		const onMove = (ev: PointerEvent) => {
			const dx = ev.clientX - startX
			const dy = ev.clientY - startY
			if (!moved && Math.hypot(dx, dy) < 3) return
			if (!moved) {
				moved = true
				setDraggingIdx(idx)
			}
			let nx = clamp(orig.x + dx / rect.width, 0.08, 0.92)
			let ny = clamp(orig.y + dy / rect.height, 0.08, 0.92)
			const sx = Math.abs(nx - 0.5) < 0.02
			const sy = Math.abs(ny - 0.5) < 0.02
			if (sx) nx = 0.5
			if (sy) ny = 0.5
			setSnapGuides({ x: sx, y: sy })
			latest = clampBurstPlacement({ ...orig, x: nx, y: ny })
			setDragOverride({ idx, placement: latest })
		}

		const onUp = () => {
			window.removeEventListener("pointermove", onMove)
			window.removeEventListener("pointerup", onUp)
			window.removeEventListener("pointercancel", onUp)
			setDraggingIdx(null)
			setDragOverride(null)
			setSnapGuides({ x: false, y: false })
			if (moved && idx < burst.frames.length) onUpdatePlacement(idx, latest)
		}

		window.addEventListener("pointermove", onMove)
		window.addEventListener("pointerup", onUp)
		window.addEventListener("pointercancel", onUp)
	}

	const cardWidthPct = (BURST_CARD_W / STAGE_W) * 100
	const cardHeightPct = (BURST_CARD_H / STAGE_H) * 100
	const stageScale = stageDims.w / STAGE_W

	const resolvedSpots = baseResolvedSpots.map((spot, i) => (dragOverride?.idx === i ? dragOverride.placement : spot))

	return (
		<>
			<div ref={stageWrapRef} className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
				<div
					ref={stageBoxRef}
					style={{ width: stageDims.w, height: stageDims.h }}
					className="relative overflow-hidden rounded-2xl bg-black shadow-[0_24px_80px_rgba(0,0,0,0.75)] ring-1 ring-white/15 select-none"
				>
					{backdropFrame && backdropFrame.items.length > 0 && (
						<div className="pointer-events-none absolute inset-0">
							<FrameCanvas frame={backdropFrame} byId={byId} stillOnly />
						</div>
					)}

					{Array.from({ length: visibleBurstCount }, (_, i) => {
						const card = burst.frames.length ? burst.frames[i % burst.frames.length] : undefined
						const isRealSlot = i < burst.frames.length
						const spot = resolvedSpots[i]
						const isSelected = selectedMainIdx === i
						const isDragging = draggingIdx === i
						const scale = spot.scale ?? 1
						const padPx = Math.max(2, Math.round(9 * stageScale))
						const outerRad = Math.max(6, Math.round(34 * stageScale))
						const innerRad = Math.max(4, Math.round(25 * stageScale))

						return (
							<div
								key={i}
								onPointerDown={e => isRealSlot && handleCardPointerDown(e, i)}
								onDoubleClick={e => {
									e.stopPropagation()
									if (isRealSlot) onInspectCard({ group: "main", idx: i })
								}}
								style={{
									left: `${(spot.x * 100).toFixed(2)}%`,
									top: `${(spot.y * 100).toFixed(2)}%`,
									width: `${cardWidthPct.toFixed(3)}%`,
									height: `${cardHeightPct.toFixed(3)}%`,
									zIndex: isSelected ? 55 : 10 + i,
									padding: padPx,
									borderRadius: outerRad,
									transform: `translate(-50%, -50%) rotate(${spot.r}deg) scale(${scale})`
								}}
								className={cn(
									"absolute border bg-gradient-to-br from-white/35 via-white/15 to-white/25 shadow-[0_10px_28px_rgba(0,0,0,0.6)] transition-shadow",
									isRealSlot ? "cursor-grab active:cursor-grabbing" : "pointer-events-none opacity-65",
									isSelected
										? "border-primary ring-2 ring-primary shadow-[0_0_24px_rgba(255,159,10,0.45)]"
										: "border-white/40 hover:border-white/80",
									isDragging && "ring-2 ring-primary"
								)}
							>
								<div style={{ borderRadius: innerRad }} className="relative h-full w-full overflow-hidden bg-black">
									{card ? (
										<FrameCanvas frame={burstCardAsFrame(card)} byId={byId} stillOnly aspectRatio={BURST_CARD_W / BURST_CARD_H} />
									) : (
										<div className="flex h-full w-full items-center justify-center bg-zinc-900 text-[10px] text-muted-foreground">
											{pad(i + 1)}
										</div>
									)}
								</div>
								<span
									className={cn(
										"pointer-events-none absolute left-1.5 top-1.5 rounded px-1 py-px font-mono text-[9px] font-bold leading-tight tabular-nums shadow",
										isSelected ? "bg-primary text-primary-foreground" : "bg-black/75 text-white/90"
									)}
								>
									{pad(i + 1)}
								</span>
							</div>
						)
					})}

					{/* 2026 fades to 100% by halfway through burst, sits below Closing 4 */}
					<div className="pointer-events-none absolute inset-0 z-[60] flex items-center justify-center" style={{ opacity: yearOpacity }}>
						<span
							style={{ fontSize: Math.max(30, Math.round(260 * stageScale)) }}
							className="font-extrabold leading-none tracking-[-0.045em] text-white drop-shadow-[0_8px_24px_rgba(0,0,0,0.75)]"
						>
							{year}
						</span>
					</div>

					{/* Closing 4 hero frames overlay ON TOP of 2026 & the burst */}
					{Array.from({ length: visibleClosingCount }, (_, i) => {
						const pose = CLOSING_POSES[i]
						const card = burst.closing[i]
						const isSelected = selection?.group === "closing" && selection.idx === i
						const padPx = Math.max(3, Math.round(13 * stageScale))
						const outerRad = Math.max(8, Math.round(46 * stageScale))
						const innerRad = Math.max(6, Math.round(34 * stageScale))

						return (
							<div
								key={`closing-${i}`}
								onClick={e => {
									e.stopPropagation()
									if (card) onSelect({ group: "closing", idx: i })
								}}
								onDoubleClick={e => {
									e.stopPropagation()
									if (card) onInspectCard({ group: "closing", idx: i })
								}}
								style={{
									left: "50%",
									top: "50%",
									width: `${(960 / STAGE_W) * 100}%`,
									height: `${(1248 / STAGE_H) * 100}%`,
									zIndex: 65 + i,
									padding: padPx,
									borderRadius: outerRad,
									transform: `translate(-50%, -50%) rotate(${pose.rotation}deg) scale(${pose.scale})`
								}}
								className={cn(
									"absolute cursor-pointer border bg-gradient-to-br from-white/45 via-white/18 to-white/30 shadow-[0_14px_38px_rgba(0,0,0,0.72)]",
									isSelected ? "border-primary ring-2 ring-primary" : "border-white/55"
								)}
							>
								<div style={{ borderRadius: innerRad }} className="relative h-full w-full overflow-hidden bg-black">
									{card ? (
										<FrameCanvas frame={burstCardAsFrame(card)} byId={byId} stillOnly aspectRatio={960 / 1248} />
									) : (
										<div className="flex h-full w-full items-center justify-center bg-zinc-900/90 text-xs font-medium text-muted-foreground">
											Closing C{i + 1}
										</div>
									)}
								</div>
								<span className="pointer-events-none absolute left-2 top-2 rounded bg-primary px-1.5 py-0.5 font-mono text-[9px] font-bold text-primary-foreground shadow">
									C{i + 1}
								</span>
							</div>
						)
					})}

					{showPath && (
						<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 z-[78] h-full w-full">
							<polyline
								points={resolvedSpots.map(s => `${(s.x * 100).toFixed(2)},${(s.y * 100).toFixed(2)}`).join(" ")}
								fill="none"
								stroke="rgba(255,159,10,0.85)"
								strokeWidth="0.6"
								strokeDasharray="1.8 1.4"
							/>
							{resolvedSpots.map((s, i) => (
								<circle
									key={i}
									cx={s.x * 100}
									cy={s.y * 100}
									r={selectedMainIdx === i ? 2.4 : 1.7}
									fill={selectedMainIdx === i ? "#ff9f0a" : "#0d0d0f"}
									stroke="#ff9f0a"
									strokeWidth="0.55"
								/>
							))}
						</svg>
					)}

					{snapGuides.x && (
						<div className="pointer-events-none absolute inset-y-0 left-1/2 z-[80] w-px bg-primary shadow-[0_0_6px_rgba(255,159,10,0.9)]" />
					)}
					{snapGuides.y && (
						<div className="pointer-events-none absolute inset-x-0 top-1/2 z-[80] h-px bg-primary shadow-[0_0_6px_rgba(255,159,10,0.9)]" />
					)}
				</div>
			</div>

			{/* Bottom 28-beat scrubber + rounded transport pill (identical style to FrameEditor) */}
			<div className="mt-3 flex w-full shrink-0 flex-col items-center">
				<div className="mb-2 flex w-full max-w-[480px] items-center gap-2 rounded-full border border-border/90 bg-card/85 px-3 py-1.5 shadow-lg backdrop-blur-md">
					<span className={cn("min-w-[54px] font-mono text-[11px] font-semibold tabular-nums", step >= BURST_MAIN_TARGET ? "text-primary" : "text-sky-300")}>
						{step < BURST_MAIN_TARGET ? `#${pad(step + 1)} / ${BURST_MAIN_TARGET}` : `C${step - BURST_MAIN_TARGET + 1} / ${BURST_CLOSING_TARGET}`}
					</span>
					<div className="flex h-4 flex-1 items-center gap-0.5">
						{Array.from({ length: TOTAL_STEPS }, (_, i) => {
							const isClosing = i >= BURST_MAIN_TARGET
							const filled = i <= step
							const isCurrent = i === step
							return (
								<button
									key={i}
									type="button"
									title={isClosing ? `Closing C${i - BURST_MAIN_TARGET + 1}` : `Burst #${pad(i + 1)}`}
									onClick={() => {
										if (playing) setPlaying(false)
										setStep(i)
										if (!isClosing && i < burst.frames.length) onSelect({ group: "main", idx: i })
										else if (isClosing && i - BURST_MAIN_TARGET < burst.closing.length) {
											onSelect({ group: "closing", idx: i - BURST_MAIN_TARGET })
										}
									}}
									className={cn(
										"h-2 flex-1 rounded-[2px] transition-all cursor-pointer",
										isClosing && i === BURST_MAIN_TARGET && "ml-1.5",
										isCurrent
											? isClosing
												? "h-3.5 bg-primary shadow-[0_0_8px_rgba(255,159,10,0.8)]"
												: "h-3.5 bg-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.8)]"
											: filled
												? isClosing
													? "bg-primary/70 hover:bg-primary"
													: "bg-sky-500/65 hover:bg-sky-400"
												: isClosing
													? "bg-primary/20 hover:bg-primary/40"
													: "bg-zinc-800 hover:bg-zinc-700"
									)}
								/>
							)
						})}
					</div>
					<span className="min-w-[42px] text-right font-mono text-[11px] text-muted-foreground tabular-nums">
						{currentBeatT.toFixed(1)}s
					</span>
				</div>

				<div className="flex max-w-full shrink-0 flex-nowrap items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border/90 bg-card/85 px-2 py-1 shadow-xl backdrop-blur-md">
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant={playing ? "default" : "ghost"}
								size="xs"
								onClick={() => setPlaying(p => !p)}
								className="rounded-full px-2.5"
							>
								{playing ? <Pause className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
								<span>{playing ? "Pause" : "Play Burst"}</span>
								<span className="ml-0.5 text-[10px] opacity-65">K</span>
							</Button>
						</TooltipTrigger>
						<TooltipContent>Play {RAPID_BEATS.length}-shot burst + 4 closing frames with song (K)</TooltipContent>
					</Tooltip>

					<div className="h-3.5 w-px bg-border" />

					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant={showPath ? "secondary" : "ghost"}
								size="xs"
								aria-pressed={showPath}
								onClick={() => setShowPath(v => !v)}
								className="rounded-full px-2.5"
							>
								<Route className="h-3 w-3" />
								<span>Order Path</span>
							</Button>
						</TooltipTrigger>
						<TooltipContent>Show numbered burst arrival path on the 9:16 frame</TooltipContent>
					</Tooltip>

					<div className="h-3.5 w-px bg-border" />

					<span className="px-2 font-mono text-[11px] text-muted-foreground tabular-nums">
						{year}: <b className="font-semibold text-foreground">{Math.round(yearOpacity * 100)}%</b>
					</span>
				</div>
			</div>
		</>
	)
}
