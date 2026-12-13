import {
	AlertTriangle,
	AlignCenterHorizontal,
	ArrowDown,
	ArrowLeft,
	ArrowLeftRight,
	ArrowUp,
	Check,
	CheckCircle2,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Circle,
	CircleDot,
	Download,
	Film,
	Gauge,
	GripVertical,
	Hand,
	ImagePlus,
	Layers,
	Maximize2,
	MoreHorizontal,
	Move,
	Music,
	PanelLeft,
	Pause,
	Play,
	Plus,
	Redo2,
	RotateCcw,
	Scissors,
	Sparkles,
	Trash2,
	Undo2,
	X,
	ZoomIn
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { isBubbleLayout, layoutCapacity, resolveLayout } from "@/lib/layouts"
import {
	analyzeFrameTiming,
	clipBestTargetDuration,
	MAIN_BEATS,
	MAX_CONSISTENT_CLIP_DUR,
	optimalClipDurations,
	trimToDuration
} from "@/lib/rewindTiming"
import { smoothSeek } from "@/lib/seek"
import { BURST, type BubbleConfig, type Frame, type FrameKey, type LibraryItem, type Plan } from "@/lib/types"
import { clamp, cn, mediaSrc, pad, round2 } from "@/lib/utils"
import { clampBubble, FrameCanvas } from "./FrameCanvas"
import { InlineTrimBar } from "./InlineTrimBar"
import { LayoutGlyph } from "./LayoutGlyph"
import { LiquidGlassChrome } from "./LiquidGlassChrome"
import { MediaBadge } from "./MediaBadge"
import { ResizeHandle } from "./ResizeHandle"

interface FrameEditorProps {
	plan: Plan
	frameKey: FrameKey
	byId: Map<string, LibraryItem>
	saveStatus: string
	canUndo: boolean
	canRedo: boolean
	libraryOpen: boolean
	modalOverlayOpen: boolean
	libraryTriggerRef?: React.RefObject<HTMLButtonElement | null>
	railWidth: number
	inspectorWidth: number
	onRailWidthChange: (w: number) => void
	onInspectorWidthChange: (w: number) => void
	onToggleLibrary: () => void
	onBack: () => void
	onSelectFrame: (key: FrameKey) => void
	onUndo: () => void
	onRedo: () => void
	onFrameOp: (op: "earlier" | "later" | "insert" | "delete", idx: number) => void
	onUpdateText: (key: FrameKey, field: "title" | "notes", value: string) => void
	onSetLayout: (idx: number, kind: string) => void
	onUpdateFocus: (idx: number, slotIdx: number, focus: { x: number; y: number } | undefined) => void
	onUpdateZoom: (idx: number, slotIdx: number, zoom: number | undefined, skipHistory?: boolean) => void
	onResetClipFraming: (idx: number, slotIdx: number) => void
	onUpdateBubble: (idx: number, bubbleIdx: number, bubble: BubbleConfig, kind: string, allBubbles: BubbleConfig[], skipHistory?: boolean) => void
	onSwapMain: (idx: number, slotIdx: number) => void
	onResetComposer: (idx: number) => void
	onReorderClip: (key: FrameKey, fromIdx: number, toIdx: number) => void
	onDropMediaIntoFrame: (ids: string[], key: FrameKey, insertBeforeIdx?: number) => void
	onUnplace: (ids: string[]) => void
	onSetTrim: (itemId: string, trim: { start: number; end: number } | undefined) => void
	onSetStill: (itemId: string, still: boolean) => void
	onUpdateSpeed: (idx: number, slotIdx: number, speed: number | undefined, skipHistory?: boolean) => void
	onMatchClipSpeeds: (idx: number) => void
	onToggleDone: (idx: number) => void
	onOpenViewer: (itemId: string, fromFrame: FrameKey) => void
	onOpenWatchRewind: (startFrameIdx?: number) => void
	onOpenExport: () => void
}


export function FrameEditor({
	plan,
	frameKey,
	byId,
	saveStatus,
	canUndo,
	canRedo,
	libraryOpen,
	modalOverlayOpen,
	libraryTriggerRef,
	railWidth,
	inspectorWidth,
	onRailWidthChange,
	onInspectorWidthChange,
	onToggleLibrary,
	onBack,
	onSelectFrame,
	onUndo,
	onRedo,
	onFrameOp,
	onUpdateText,
	onSetLayout,
	onUpdateFocus,
	onUpdateZoom,
	onResetClipFraming,
	onUpdateBubble,
	onSwapMain,
	onResetComposer,
	onReorderClip,
	onDropMediaIntoFrame,
	onUnplace,
	onSetTrim,
	onSetStill,
	onUpdateSpeed,
	onMatchClipSpeeds,
	onToggleDone,
	onOpenViewer,
	onOpenWatchRewind,
	onOpenExport
}: FrameEditorProps) {
	const [railOpen, setRailOpen] = useState(true)
	const [selectedSlot, setSelectedSlot] = useState<number>(0)
	const [playing, setPlaying] = useState(false)
	const [showRewindChrome, setShowRewindChrome] = useState(false)
	const [beatMode, setBeatMode] = useState(false)
	const [bubblePanMode, setBubblePanMode] = useState(false)
	const [clipsCollapsed, setClipsCollapsed] = useState(false)
	const [liveAnnouncement, setLiveAnnouncement] = useState("")
	const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
	const [jumpOpen, setJumpOpen] = useState(false)
	const [jumpQuery, setJumpQuery] = useState("")
	const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
	const [activeStageVideo, setActiveStageVideo] = useState<HTMLVideoElement | null>(null)
	const [masterTime, setMasterTime] = useState(0)
	const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

	const activeRailItemRef = useRef<HTMLButtonElement>(null)
	const stageWrapRef = useRef<HTMLDivElement>(null)
	const masterTrackRef = useRef<HTMLDivElement>(null)
	const sliderDraggingRef = useRef(false)
	const songAudioRef = useRef<HTMLAudioElement | null>(null)
	const songRafRef = useRef<number>(0)
	const lastBubbleRef = useRef<{ idx: number; bubble: BubbleConfig; kind: string; all: BubbleConfig[] } | null>(null)

	// Preload the song once so Beat Timing playback starts instantaneously with exact audio-video sync.
	useEffect(() => {
		const a = new Audio("/rewind-assets/audio.mp3")
		a.preload = "auto"
		songAudioRef.current = a
		return () => {
			if (songRafRef.current) cancelAnimationFrame(songRafRef.current)
			a.pause()
			songAudioRef.current = null
		}
	}, [])

	const isBurst = frameKey === BURST
	const frameIdx = isBurst ? -1 : frameKey
	const section = isBurst ? plan.burst : plan.frames[frameIdx]
	const frameObj: Frame | null = !isBurst && section ? (section as Frame) : null

	useEffect(() => {
		songAudioRef.current?.pause()
		setSelectedSlot(0)
		setPlaying(false)
		setMasterTime(0)
		setBubblePanMode(false)
	}, [frameKey])

	// Bind the inline trim bar directly to the selected clip's <video> element on the 9:16 stage.
	const activeClipId = section?.items.filter(x => byId.has(x.id))[selectedSlot]?.id
	const activeClipStill = section?.items.filter(x => byId.has(x.id))[selectedSlot]?.still
	useEffect(() => {
		const el = stageWrapRef.current?.querySelector<HTMLVideoElement>(`video[data-slot="${selectedSlot}"]`) ?? null
		setActiveStageVideo(prev => (prev === el ? prev : el))
	}, [frameKey, selectedSlot, activeClipId, activeClipStill, section?.items.length])

	// D toggles frame "Done" checkmark when not typing in inputs.
	useEffect(() => {
		if (modalOverlayOpen || isBurst || frameIdx < 0) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true']")) return
			if (e.key.toLowerCase() === "d") {
				e.preventDefault()
				onToggleDone(frameIdx)
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [modalOverlayOpen, isBurst, frameIdx, onToggleDone])

	// Unified K shortcut when the selected clip doesn't have an active InlineTrimBar handling K.
	const selectedHasMovingTrim = Boolean(
		section &&
			(() => {
				const item = section.items.filter(x => byId.has(x.id))[selectedSlot]
				const lib = item ? byId.get(item.id) : undefined
				return lib?.proxy && !(lib.kind === "live" && item?.still)
			})()
	)
	useEffect(() => {
		if (modalOverlayOpen || isBurst || selectedHasMovingTrim) return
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
	}, [modalOverlayOpen, isBurst, selectedHasMovingTrim])

	useEffect(() => {
		if (!section) return
		if (section.items.length === 0) setSelectedSlot(0)
		else if (selectedSlot >= section.items.length) setSelectedSlot(section.items.length - 1)
	}, [section?.items.length, selectedSlot])

	useEffect(() => {
		activeRailItemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
	}, [frameKey, railOpen])

	// Measure available stage area so the 9:16 canvas ALWAYS maintains exact 9:16 aspect ratio at every viewport & pane width.
	useEffect(() => {
		const el = stageWrapRef.current
		if (!el) return
		const update = () => {
			const r = el.getBoundingClientRect()
			setStageSize({ w: r.width, h: r.height })
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		return () => ro.disconnect()
	}, [isBurst])

	if (!section) return null

	const shownItems = section.items.filter(x => byId.has(x.id))
	const layoutInfo = frameObj ? resolveLayout(frameObj, byId) : null
	const isBubble = Boolean(layoutInfo && isBubbleLayout(layoutInfo.kind))
	const capacity = layoutInfo ? layoutCapacity(layoutInfo.kind) : 6
	const hiddenCount = !isBurst ? Math.max(0, shownItems.length - capacity) : 0
	const timing = frameObj
		? analyzeFrameTiming(frameObj, byId, frameIdx)
		: {
				beat: { beatNumber: 0, start: 0, end: 0, duration: 0, inTarget: false },
				clips: [],
				maxEffectiveDur: 0,
				minEffectiveDur: 0,
				targetDur: 0,
				frameFitScale: 1,
				hasLengthConflict: false,
				hasJudder: false
			}
	const hasMotion = timing.clips.length > 0
	const currentBeatWindow = timing.beat
	const activeBeatMode = beatMode && currentBeatWindow.inTarget
	const activeSpeedMultiplier = activeBeatMode ? timing.frameFitScale : 1
	const fullFrameDuration = timing.maxEffectiveDur
	// When Beat Timing toggle is ON, the Master Frame Scrubber shows the exact real beat duration (e.g. 0.37s)
	// with the full frame sped up uniformly by frameFitScale so all clips play through inside the beat!
	const timelineDuration = activeBeatMode ? currentBeatWindow.duration : fullFrameDuration

	// Sync master scrubber & optional song audio during playback.
	useEffect(() => {
		const audio = songAudioRef.current
		if (!playing) {
			audio?.pause()
			return
		}
		let raf = 0
		if (activeBeatMode && audio) {
			const bw = currentBeatWindow
			const initOffset = masterTime >= bw.duration - 0.02 ? 0 : masterTime
			audio.currentTime = bw.start + initOffset
			stageWrapRef.current?.querySelectorAll<HTMLVideoElement>("video").forEach(v => {
				const start = Number(v.dataset.start) || 0
				const end = Number(v.dataset.end) || v.duration || 0
				const speed = (Number(v.dataset.speed) || 1) * timing.frameFitScale
				const clipDur = Math.max(0.05, end - start)
				const localOffset = Math.min(clipDur - 0.02, initOffset * speed)
				if (v.readyState >= 1) v.currentTime = start + localOffset
			})
			audio.play().catch(() => {})
			const tick = () => {
				if (!audio || audio.paused) return
				const elapsed = audio.currentTime - bw.start
				if (elapsed >= bw.duration - 0.008 || elapsed < -0.05) {
					audio.currentTime = bw.start
					setMasterTime(0)
					stageWrapRef.current?.querySelectorAll<HTMLVideoElement>("video").forEach(v => {
						const start = Number(v.dataset.start) || 0
						if (v.readyState >= 1) v.currentTime = start
						if (v.paused) v.play().catch(() => {})
					})
				} else {
					setMasterTime(clamp(elapsed, 0, bw.duration))
				}
				raf = requestAnimationFrame(tick)
			}
			raf = requestAnimationFrame(tick)
			return () => {
				cancelAnimationFrame(raf)
				audio.pause()
			}
		}

		if (!hasMotion) return
		const tick = () => {
			const v = activeStageVideo ?? stageWrapRef.current?.querySelector<HTMLVideoElement>("video") ?? null
			if (v) {
				const start = Number(v.dataset.start) || 0
				const speed = Number(v.dataset.speed) || 1
				setMasterTime(Math.max(0, (v.currentTime - start) / speed))
			}
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => cancelAnimationFrame(raf)
	}, [hasMotion, playing, activeBeatMode, activeStageVideo, currentBeatWindow.start, currentBeatWindow.duration, timing.frameFitScale])

	// Seek all moving videos on the 9:16 stage to a shared elapsed wall-clock offset T in [0, timelineDuration].
	const seekAllStageVideos = (elapsed: number, excludeSlot?: number) => {
		const videos = stageWrapRef.current?.querySelectorAll<HTMLVideoElement>("video")
		if (!videos) return
		videos.forEach(v => {
			if (excludeSlot !== undefined && Number(v.dataset.slot) === excludeSlot) return
			const start = Number(v.dataset.start) || 0
			const end = Number(v.dataset.end) || v.duration || 0
			const speed = (Number(v.dataset.speed) || 1) * activeSpeedMultiplier
			const clipDur = Math.max(0.05, end - start)
			const localOffset = Math.min(clipDur - 0.02, Math.max(0, elapsed * speed))
			smoothSeek(v, start + localOffset)
		})
	}

	const handleMasterScrubPointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !masterTrackRef.current || timelineDuration <= 0) return
		e.preventDefault()
		const track = masterTrackRef.current
		const rect = track.getBoundingClientRect()
		const updateAt = (clientX: number) => {
			const t = clamp(((clientX - rect.left) / rect.width) * timelineDuration, 0, timelineDuration)
			setMasterTime(t)
			seekAllStageVideos(t)
			if (activeBeatMode && songAudioRef.current) {
				songAudioRef.current.currentTime = currentBeatWindow.start + t
			}
		}
		const onMove = (ev: PointerEvent) => updateAt(ev.clientX)
		const onUp = () => track.removeEventListener("pointermove", onMove)
		track.setPointerCapture(e.pointerId)
		track.addEventListener("pointermove", onMove)
		track.addEventListener("pointerup", onUp, { once: true })
		track.addEventListener("pointercancel", onUp, { once: true })
		updateAt(e.clientX)
	}
	const canReset = Boolean(
		frameObj && (shownItems.some(x => x.focus || (x.zoom && x.zoom > 1)) || Boolean(frameObj.layout?.bubbles))
	)

	const selectedEntry = shownItems[selectedSlot] ?? null
	const selectedLib = selectedEntry ? byId.get(selectedEntry.id) ?? null : null
	const selectedBubbleIdx = isBubble && selectedSlot > 0 ? selectedSlot - 1 : -1
	const selectedBubble = selectedBubbleIdx >= 0 && layoutInfo ? layoutInfo.bubbles[selectedBubbleIdx] ?? null : null
	if (selectedBubble && layoutInfo) {
		lastBubbleRef.current = { idx: selectedBubbleIdx, bubble: selectedBubble, kind: layoutInfo.kind, all: layoutInfo.bubbles }
	}
	const displayBubble = selectedBubble && layoutInfo
		? { idx: selectedBubbleIdx, bubble: selectedBubble, kind: layoutInfo.kind, all: layoutInfo.bubbles }
		: lastBubbleRef.current

	// Exact 9:16 sizing: constrain ONLY the limiting axis and let CSS aspect-ratio: 9/16 compute the exact paired dimension.
	const fittedCanvasWidth =
		stageSize.w > 0 && stageSize.h > 0
			? stageSize.w / stageSize.h < 9 / 16
				? Math.max(120, Math.floor(stageSize.w))
				: (Math.max(213, Math.floor(stageSize.h)) * 9) / 16
			: undefined
	const fittedCanvasStyle: React.CSSProperties | undefined = (() => {
		if (stageSize.w <= 0 || stageSize.h <= 0) return undefined
		const widthLimited = stageSize.w / stageSize.h < 9 / 16
		return widthLimited
			? { width: Math.max(120, Math.floor(stageSize.w)), aspectRatio: "9 / 16" }
			: { height: Math.max(213, Math.floor(stageSize.h)), aspectRatio: "9 / 16" }
	})()

	const filteredJumpFrames = plan.frames
		.map((f, i) => ({ f, i }))
		.filter(({ f, i }) => {
			const q = jumpQuery.trim().toLowerCase()
			if (!q) return true
			return String(i + 1).includes(q) || pad(i + 1).includes(q) || f.title.toLowerCase().includes(q)
		})

	const handleClipDragStart = (e: React.DragEvent, idx: number, id: string) => {
		e.dataTransfer.setData("application/x-rewind-slot", String(idx))
		e.dataTransfer.setData("text/plain", JSON.stringify([id]))
		e.dataTransfer.effectAllowed = "move"
	}

	const handleClipDrop = (e: React.DragEvent, targetIdx?: number) => {
		e.preventDefault()
		setDragOverIdx(null)
		const slotRaw = e.dataTransfer.getData("application/x-rewind-slot")
		if (slotRaw !== "") {
			const fromIdx = Number(slotRaw)
			if (!Number.isNaN(fromIdx)) {
				const toIdx = targetIdx ?? section.items.length - 1
				if (fromIdx !== toIdx) {
					onReorderClip(frameKey, fromIdx, toIdx)
					setSelectedSlot(toIdx)
				}
			}
			return
		}
		try {
			const dropped: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
			if (dropped.length) onDropMediaIntoFrame(dropped, frameKey, targetIdx)
		} catch {}
	}

	return (
		<div className="flex h-full min-h-0 flex-col bg-background">
			{/* Top Studio Header Bar */}
			<header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-card/90 px-2.5 backdrop-blur-md">
				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant="ghost" size="sm" onClick={onBack} className="shrink-0 gap-1.5 px-2 text-foreground">
							<ArrowLeft className="h-3.5 w-3.5" />
							<span className="hidden sm:inline">All Frames</span>
						</Button>
					</TooltipTrigger>
					<TooltipContent>Back to frame board (Esc)</TooltipContent>
				</Tooltip>

				<div className="h-4 w-px shrink-0 bg-border" />

				{!isBurst && (
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant={railOpen ? "secondary" : "ghost"}
								size="icon-sm"
								onClick={() => setRailOpen(v => !v)}
								aria-label="Toggle frame rail"
								className="hidden shrink-0 lg:inline-flex"
							>
								<PanelLeft className="h-3.5 w-3.5" />
							</Button>
						</TooltipTrigger>
						<TooltipContent>{railOpen ? "Hide frame list" : "Show frame list"}</TooltipContent>
					</Tooltip>
				)}

				{isBurst ? (
					<div className="flex items-center gap-2 px-1">
						<Sparkles className="h-3.5 w-3.5 text-sky-400" />
						<span className="text-sm font-semibold">Burst Order</span>
						<span className="text-xs text-muted-foreground tabular-nums">{section.items.length} shots</span>
					</div>
				) : (
					<div className="flex shrink-0 items-center gap-0.5">
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon-sm"
									disabled={frameIdx <= 0}
									onClick={() => onSelectFrame(frameIdx - 1)}
									aria-label="Previous frame"
								>
									<ChevronLeft className="h-4 w-4" />
								</Button>
							</TooltipTrigger>
							<TooltipContent>Previous frame (←)</TooltipContent>
						</Tooltip>

						<Popover
							open={jumpOpen}
							onOpenChange={open => {
								setJumpOpen(open)
								if (!open) setJumpQuery("")
							}}
						>
							<PopoverTrigger asChild>
								<Button variant="ghost" size="sm" className="gap-1 px-2 font-semibold text-foreground tabular-nums">
									<span>Frame {pad(frameIdx + 1)}</span>
									<span className="font-normal text-muted-foreground">/ {plan.frames.length}</span>
									<ChevronDown className="h-3 w-3 text-muted-foreground" />
								</Button>
							</PopoverTrigger>
							<PopoverContent className="w-64 p-1.5" align="start">
								<input
									value={jumpQuery}
									onChange={e => setJumpQuery(e.target.value)}
									onKeyDown={e => {
										if (e.key === "Enter" && filteredJumpFrames.length > 0) {
											onSelectFrame(filteredJumpFrames[0].i)
											setJumpOpen(false)
											setJumpQuery("")
										}
									}}
									placeholder="Jump to frame # or title…"
									autoFocus
									className="mb-1.5 w-full rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
								/>
								<div className="max-h-64 overflow-y-auto">
									{filteredJumpFrames.map(({ f, i }) => (
										<button
											key={i}
											type="button"
											onClick={() => {
												onSelectFrame(i)
												setJumpOpen(false)
												setJumpQuery("")
											}}
											className={cn(
												"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
												i === frameIdx ? "bg-primary/15 text-primary font-medium" : "hover:bg-accent text-foreground"
											)}
										>
											<span className="w-6 font-mono text-[11px] tabular-nums opacity-75">{pad(i + 1)}</span>
											<span className="flex-1 truncate">{f.title || <span className="text-muted-foreground">Untitled</span>}</span>
											{f.done && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
											<span className="text-[11px] text-muted-foreground tabular-nums">{f.items.length}</span>
										</button>
									))}
									{filteredJumpFrames.length === 0 && (
										<div className="py-4 text-center text-xs text-muted-foreground">No matching frames</div>
									)}
								</div>
							</PopoverContent>
						</Popover>

						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="icon-sm"
									disabled={frameIdx >= plan.frames.length - 1}
									onClick={() => onSelectFrame(frameIdx + 1)}
									aria-label="Next frame"
								>
									<ChevronRight className="h-4 w-4" />
								</Button>
							</TooltipTrigger>
							<TooltipContent>Next frame (→)</TooltipContent>
						</Tooltip>
					</div>
				)}

				{/* Inline Frame Title */}
				{!isBurst && frameObj && (
					<input
						id="frame-title"
						aria-label="Frame title"
						title={frameObj.title || "Frame title"}
						value={frameObj.title}
						onChange={e => onUpdateText(frameKey, "title", e.target.value)}
						placeholder="Untitled frame — click to name…"
						className="ml-1 min-w-[80px] flex-1 max-w-md rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-medium text-foreground placeholder:text-muted-foreground/60 hover:border-border focus:border-primary focus:bg-background focus:outline-none"
					/>
				)}

				{/* Done Checkmark Toggle */}
				{!isBurst && frameObj && (
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant="ghost"
								size="sm"
								aria-pressed={Boolean(frameObj.done)}
								onClick={() => onToggleDone(frameIdx)}
								className={cn(
									"shrink-0 border",
									frameObj.done
										? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200"
										: "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
								)}
							>
								{frameObj.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
								<span>{frameObj.done ? "Done" : "Mark Done"}</span>
							</Button>
						</TooltipTrigger>
						<TooltipContent>{frameObj.done ? "Unmark frame as done (D)" : "Mark this frame as done (D)"}</TooltipContent>
					</Tooltip>
				)}

				<div className="flex-1" />

				{/* Undo / Redo */}
				<div className="flex shrink-0 items-center gap-0.5">
					<Tooltip>
						<TooltipTrigger asChild>
							<Button variant="ghost" size="icon-sm" disabled={!canUndo} onClick={onUndo} aria-label="Undo">
								<Undo2 className="h-3.5 w-3.5" />
							</Button>
						</TooltipTrigger>
						<TooltipContent>Undo (⌘Z)</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button variant="ghost" size="icon-sm" disabled={!canRedo} onClick={onRedo} aria-label="Redo">
								<Redo2 className="h-3.5 w-3.5" />
							</Button>
						</TooltipTrigger>
						<TooltipContent>Redo (⇧⌘Z)</TooltipContent>
					</Tooltip>
				</div>

				<div className="h-4 w-px shrink-0 bg-border" />

				{/* Watch Rewind & Export MP4 */}
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							variant="secondary"
							size="sm"
							onClick={() => onOpenWatchRewind(!isBurst ? frameIdx : 0)}
							className="shrink-0"
						>
							<Film className="h-3.5 w-3.5 text-primary" />
							<span className="hidden xl:inline">Watch Rewind</span>
						</Button>
					</TooltipTrigger>
					<TooltipContent>Play full 40s Rewind with song & Liquid Glass chrome</TooltipContent>
				</Tooltip>

				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant="default" size="sm" onClick={onOpenExport} className="shrink-0">
							<Download className="h-3.5 w-3.5" />
							<span className="hidden lg:inline">Export MP4</span>
						</Button>
					</TooltipTrigger>
					<TooltipContent>Render full 1080×1920 Rewind MP4</TooltipContent>
				</Tooltip>

				{/* Media Library Drawer Toggle */}
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							ref={libraryTriggerRef}
							variant={libraryOpen ? "default" : "secondary"}
							size="sm"
							onClick={onToggleLibrary}
							className="shrink-0"
						>
							<ImagePlus className="h-3.5 w-3.5" />
							<span className="hidden md:inline">Media Library</span>
						</Button>
					</TooltipTrigger>
					<TooltipContent>Open media library to add or move clips</TooltipContent>
				</Tooltip>

				{/* Frame Actions Dropdown */}
				{!isBurst && (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button variant="secondary" size="icon-sm" aria-label="Frame actions" className="shrink-0">
								<MoreHorizontal className="h-4 w-4" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							<DropdownMenuItem disabled={frameIdx <= 0} onSelect={() => onFrameOp("earlier", frameIdx)}>
								<ChevronLeft className="h-3.5 w-3.5" />
								Move frame earlier
							</DropdownMenuItem>
							<DropdownMenuItem disabled={frameIdx >= plan.frames.length - 1} onSelect={() => onFrameOp("later", frameIdx)}>
								<ChevronRight className="h-3.5 w-3.5" />
								Move frame later
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => onFrameOp("insert", frameIdx)}>
								<Plus className="h-3.5 w-3.5" />
								Insert empty frame after
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								destructive
								onSelect={() => {
									if (section.items.length > 0) setDeleteConfirmOpen(true)
									else onFrameOp("delete", frameIdx)
								}}
							>
								<Trash2 className="h-3.5 w-3.5" />
								Delete frame…
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				)}

				<span className="hidden min-w-[48px] shrink-0 text-right text-[11px] text-muted-foreground xl:inline">{saveStatus}</span>
			</header>

			{/* Main Studio Body with Resizable Divider Panes */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				{/* Zone 1: Left Collapsible + Resizable Frame Filmstrip Rail */}
				{!isBurst && railOpen && (
					<>
						<aside
							style={{ width: railWidth }}
							className="hidden shrink-0 flex-col bg-card/60 lg:flex"
						>
							<div className="flex items-center justify-between border-b border-border/60 px-2.5 py-2 text-[11px] font-medium text-muted-foreground">
								<span>Frames</span>
								<span className="tabular-nums">
									<span className="text-emerald-400">{plan.frames.filter(f => f.done).length}</span>/{plan.frames.length} done
								</span>
							</div>
							<div className="flex-1 overflow-y-auto p-1.5 space-y-1">
								{plan.frames.map((f, i) => {
									const active = i === frameIdx
									const railTiming = analyzeFrameTiming(f, byId, i)
									const conflict = railTiming.hasLengthConflict || railTiming.hasJudder
									return (
										<button
											key={i}
											ref={active ? activeRailItemRef : undefined}
											type="button"
											title={f.title || `Frame ${pad(i + 1)}`}
											onClick={() => onSelectFrame(i)}
											className={cn(
												"group flex w-full items-center gap-2 rounded-lg p-1.5 text-left transition-colors cursor-pointer",
												active ? "bg-primary/15 ring-1 ring-primary/50" : "hover:bg-accent/70"
											)}
										>
											<div className="h-12 w-[27px] shrink-0 overflow-hidden rounded-[3px] bg-black ring-1 ring-white/10">
												<FrameCanvas frame={f} byId={byId} />
											</div>
											<div className="min-w-0 flex-1">
												<div className="flex items-center justify-between gap-1">
													<span className="flex items-center gap-1">
														<span className={cn("font-mono text-[11px] font-semibold tabular-nums", active ? "text-primary" : "text-foreground")}>
															{pad(i + 1)}
														</span>
														{f.done && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />}
														{conflict && <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />}
													</span>
													<span className="text-[10px] text-muted-foreground tabular-nums">{f.items.length}</span>
												</div>
												<div className="truncate text-[11px] text-muted-foreground">{f.title || "Untitled"}</div>
											</div>
										</button>
									)
								})}
							</div>
						</aside>
						<div className="hidden lg:flex">
							<ResizeHandle
								value={railWidth}
								min={128}
								max={240}
								defaultValue={164}
								label="Resize frame rail"
								onChange={onRailWidthChange}
							/>
						</div>
					</>
				)}

				{/* Zone 2: Center-Left Resizable Inspector */}
				<section
					style={!isBurst ? { width: inspectorWidth } : undefined}
					className={cn(
						"flex min-h-0 flex-col bg-card/40",
						isBurst ? "flex-1" : "shrink-0 max-w-[52vw] min-w-[300px]"
					)}
				>
					<div className="flex flex-1 flex-col overflow-y-auto p-3.5">
						{/* Layout Picker */}
						{!isBurst && frameObj && layoutInfo && shownItems.length > 0 && (
							<div className="space-y-2">
								<div className="flex items-center justify-between">
									<h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Layout</h2>
									<span className="text-[11px] text-muted-foreground tabular-nums">
										{shownItems.length} {shownItems.length === 1 ? "clip" : "clips"}
										{!isBubble ? " · max 6 shown" : ""}
									</span>
								</div>
								<div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
									{layoutInfo.presets.map(p => {
										const active = p.kind === layoutInfo.kind
										return (
											<button
												key={p.kind}
												type="button"
												aria-pressed={active}
												onClick={() => onSetLayout(frameIdx, p.kind)}
												className={cn(
													"pressable flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center cursor-pointer",
													active
														? "border-primary bg-primary/12 text-primary"
														: "border-border bg-background/60 text-muted-foreground hover:border-zinc-600 hover:text-foreground"
												)}
											>
												<LayoutGlyph kind={p.kind} className="h-8 w-5" />
												<span className="w-full truncate text-[10px] font-medium leading-tight">{p.label}</span>
											</button>
										)
									})}
								</div>
							</div>
						)}

						{/* Over-capacity warning when >6 clips are in a frame */}
						<div className={cn("collapse-panel", hiddenCount > 0 ? "mt-4" : "mt-0")} data-open={hiddenCount > 0} aria-hidden={hiddenCount <= 0}>
							<div className="collapse-inner">
								<div
									role={hiddenCount > 0 ? "alert" : undefined}
									className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200"
								>
									<AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
									<span>
										Showing <b>{capacity}</b> of <b>{shownItems.length}</b> clips in this layout. {Math.max(1, hiddenCount)}{" "}
										{hiddenCount === 1 ? "clip is" : "clips are"} hidden — reorder clips or remove extras.
									</span>
								</div>
							</div>
						</div>

						{/* Video Length Conflict Warning when moving clips in the same frame have mismatched effective lengths */}
						{(() => {
							const showConflict = !isBurst && timing.hasLengthConflict
							const selClip = timing.clips.find(c => c.slotIdx === selectedSlot)
							const selTargetDur = selClip ? clipBestTargetDuration(timing, selectedSlot) : timing.targetDur
							const selMatchSpeed = selClip ? clamp(round2(selClip.rawDur / selTargetDur), 0.25, 16) : null
							const selNeedsMatch = Boolean(selClip && Math.abs(selClip.effectiveDur - selTargetDur) > 0.03)
							const selLabel = isBubble ? (selectedSlot === 0 ? "Main" : `B${selectedSlot}`) : `#${selectedSlot + 1}`
							return (
								<div className={cn("collapse-panel", showConflict ? "mt-4" : "mt-0")} data-open={showConflict} aria-hidden={!showConflict}>
									<div className="collapse-inner">
										<div
											role={showConflict ? "alert" : undefined}
											className="flex flex-col gap-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200"
										>
											<div className="flex items-start gap-2">
												<AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
												<div className="min-w-0 flex-1 space-y-1">
													<div className="font-semibold text-amber-100">Clip length conflict</div>
													<div className="text-[10px] leading-relaxed text-amber-200/90 tabular-nums">
														Videos have different durations ({timing.clips.map(c => `#${c.slotIdx + 1}: ${c.effectiveDur.toFixed(2)}s`).join(" · ")}). Target{" "}
														<b>{timing.targetDur.toFixed(2)}s</b> (≤1s or shortest clip) so all clips finish together.
													</div>
												</div>
											</div>
											<div className="flex flex-wrap justify-end gap-1.5">
												{selNeedsMatch && selMatchSpeed !== null && (
													<Button
														variant="secondary"
														size="xs"
														onClick={() => onUpdateSpeed(frameIdx, selectedSlot, Math.abs(selMatchSpeed - 1) < 0.03 ? undefined : selMatchSpeed)}
														className="h-6 border-primary/50 bg-primary/20 text-[10px] text-primary hover:bg-primary/30"
													>
														<Gauge className="h-3 w-3" />
														Match {selLabel} ({selMatchSpeed}×)
													</Button>
												)}
												<Button
													variant="secondary"
													size="xs"
													onClick={() => onMatchClipSpeeds(frameIdx)}
													className="h-6 border-amber-400/40 bg-amber-500/15 text-[10px] text-amber-100 hover:bg-amber-500/25"
												>
													<Gauge className="h-3 w-3" />
													Match all to {timing.targetDur.toFixed(2)}s
												</Button>
											</div>
										</div>
									</div>
								</div>
							)
						})()}

						{/* Clips / Layers List */}
						<div className={cn(!isBurst && frameObj && layoutInfo && shownItems.length > 0 && "mt-4")}>
							<div className="flex items-center justify-between">
								<button
									type="button"
									onClick={() => setClipsCollapsed(c => !c)}
									aria-expanded={!clipsCollapsed}
									className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground cursor-pointer"
								>
									<ChevronDown className={cn("h-3 w-3 transition-transform duration-200", clipsCollapsed && "-rotate-90")} />
									<span>{isBurst ? "Burst Shots (in order)" : "Clips in Frame"}</span>
									<span className="font-normal opacity-70 tabular-nums">({shownItems.length})</span>
								</button>
								<span className="text-[10px] text-muted-foreground">Drag or ⌥↑/↓</span>
							</div>

							<div aria-live="polite" className="sr-only">
								{liveAnnouncement}
							</div>

							<div className={cn("collapse-panel", !clipsCollapsed ? "mt-2" : "mt-0")} data-open={!clipsCollapsed} aria-hidden={clipsCollapsed}>
								<div className="collapse-inner">
								<div
									onDragOver={e => {
										e.preventDefault()
										if (dragOverIdx === null) setDragOverIdx(section.items.length)
									}}
									onDragLeave={e => {
										if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOverIdx(null)
									}}
									onDrop={e => handleClipDrop(e)}
									className={cn(
										"space-y-1.5 rounded-lg transition-colors",
										shownItems.length === 0 && "border border-dashed border-border p-6 text-center",
										dragOverIdx === section.items.length && "ring-1 ring-primary/60 bg-primary/5"
									)}
								>
								{shownItems.length === 0 ? (
									<div className="space-y-2">
										<p className="text-xs text-muted-foreground">No clips in this frame yet.</p>
										<Button variant="secondary" size="sm" onClick={onToggleLibrary}>
											<ImagePlus className="h-3.5 w-3.5" />
											Open Media Library
										</Button>
									</div>
								) : (
									shownItems.map((x, idx) => {
										const m = byId.get(x.id)
										if (!m) return null
										const selected = !isBurst && selectedSlot === idx
										const isHidden = !isBurst && idx >= capacity
										const role = isBubble ? (idx === 0 ? "Main" : `B${idx}`) : String(idx + 1)
										return (
											<div
												key={x.id}
												draggable
												onDragStart={e => handleClipDragStart(e, idx, x.id)}
												onDragOver={e => {
													e.preventDefault()
													e.stopPropagation()
													setDragOverIdx(idx)
												}}
												onDrop={e => {
													e.stopPropagation()
													handleClipDrop(e, idx)
												}}
												onDoubleClick={() => onOpenViewer(x.id, frameKey)}
												className={cn(
													"group flex items-center gap-1.5 rounded-lg border p-1.5 transition-colors",
													selected
														? "border-primary/70 bg-primary/10"
														: "border-border/70 bg-background/70 hover:border-zinc-600 hover:bg-accent/40",
													isHidden && "opacity-60",
													dragOverIdx === idx && "border-t-2 border-t-primary"
												)}
											>
												<GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground cursor-grab" />

												<button
													type="button"
													data-clip-row={x.id}
													aria-pressed={selected}
													onClick={() => setSelectedSlot(idx)}
													onKeyDown={e => {
														if (e.altKey && e.key === "ArrowUp" && idx > 0) {
															e.preventDefault()
															onReorderClip(frameKey, idx, idx - 1)
															setSelectedSlot(idx - 1)
															setLiveAnnouncement(`Moved ${m.filename} to position ${idx}`)
														} else if (e.altKey && e.key === "ArrowDown" && idx < shownItems.length - 1) {
															e.preventDefault()
															onReorderClip(frameKey, idx, idx + 1)
															setSelectedSlot(idx + 1)
															setLiveAnnouncement(`Moved ${m.filename} to position ${idx + 2}`)
														}
													}}
													className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
												>
													<div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
														<img src={mediaSrc(m.thumb)} alt="" className="max-h-full max-w-full rounded-[4px] object-contain shadow-sm" draggable={false} />
														<span
															className={cn(
																"absolute bottom-0 left-0 rounded px-1 py-px font-mono text-[9px] font-bold leading-tight shadow",
																selected ? "bg-primary text-primary-foreground" : "bg-black/80 text-white"
															)}
														>
															{role}
														</span>
													</div>

													<div className="min-w-0 flex-1">
														<div className="flex items-center gap-1.5">
															<span className="truncate text-xs font-medium text-foreground">{m.filename}</span>
														</div>
														<div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground tabular-nums">
															<MediaBadge kind={m.kind} still={Boolean(x.still)} compact />
															<span>· {m.width > m.height * 1.15 ? "Landscape" : m.height > m.width * 1.15 ? "Portrait" : "Square"}</span>
															{m.duration && !x.trim && !(m.kind === "live" && x.still) ? <span>· {m.duration.toFixed(2)}s</span> : null}
															{isHidden && (
																<span className="rounded border border-amber-400/35 bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold leading-none text-amber-300">
																	Hidden
																</span>
															)}
															{x.trim && !(m.kind === "live" && x.still) && (
																<span className="inline-flex items-center gap-0.5 rounded border border-primary/35 bg-primary/15 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-primary">
																	<Scissors className="h-2.5 w-2.5" />
																	{(x.trim.end - x.trim.start).toFixed(2)}s
																</span>
															)}
															{x.speed && x.speed !== 1 && !(m.kind === "live" && x.still) && (
																<span className="inline-flex items-center gap-0.5 rounded border border-fuchsia-400/35 bg-fuchsia-500/15 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-fuchsia-300">
																	<Gauge className="h-2.5 w-2.5" />
																	{x.speed}×
																</span>
															)}
															{x.zoom && x.zoom > 1 && (
																<span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1 py-0.5 font-mono text-[9px] leading-none text-zinc-200">
																	<ZoomIn className="h-2.5 w-2.5" />
																	{Math.round(x.zoom * 100)}%
																</span>
															)}
														</div>
													</div>
												</button>

												<div className="flex shrink-0 items-center gap-0.5 text-foreground/85">
													{shownItems.length > 1 && (
														<>
															<Tooltip>
																<TooltipTrigger asChild>
																	<Button
																		variant="ghost"
																		size="icon-xs"
																		disabled={idx === 0}
																		onClick={e => {
																			e.stopPropagation()
																			onReorderClip(frameKey, idx, idx - 1)
																			setSelectedSlot(idx - 1)
																			setLiveAnnouncement(`Moved ${m.filename} to position ${idx}`)
																		}}
																		aria-label={`Move ${m.filename} earlier`}
																	>
																		<ArrowUp className="h-3 w-3" />
																	</Button>
																</TooltipTrigger>
																<TooltipContent>Move earlier (⌥↑)</TooltipContent>
															</Tooltip>
															<Tooltip>
																<TooltipTrigger asChild>
																	<Button
																		variant="ghost"
																		size="icon-xs"
																		disabled={idx === shownItems.length - 1}
																		onClick={e => {
																			e.stopPropagation()
																			onReorderClip(frameKey, idx, idx + 1)
																			setSelectedSlot(idx + 1)
																			setLiveAnnouncement(`Moved ${m.filename} to position ${idx + 2}`)
																		}}
																		aria-label={`Move ${m.filename} later`}
																	>
																		<ArrowDown className="h-3 w-3" />
																	</Button>
																</TooltipTrigger>
																<TooltipContent>Move later (⌥↓)</TooltipContent>
															</Tooltip>
														</>
													)}
													{isBubble && idx > 0 && idx < capacity && (
														<Tooltip>
															<TooltipTrigger asChild>
																<Button
																	variant="ghost"
																	size="xs"
																	onClick={e => {
																		e.stopPropagation()
																		onSwapMain(frameIdx, idx)
																		setSelectedSlot(0)
																	}}
																	className="h-6 px-1.5 text-[10px]"
																>
																	Swap
																</Button>
															</TooltipTrigger>
															<TooltipContent>Swap with main backdrop</TooltipContent>
														</Tooltip>
													)}
													<Tooltip>
														<TooltipTrigger asChild>
															<Button
																variant="ghost"
																size="icon-xs"
																onClick={e => {
																	e.stopPropagation()
																	onOpenViewer(x.id, frameKey)
																}}
																aria-label="Inspect full screen"
															>
																<Maximize2 className="h-3 w-3" />
															</Button>
														</TooltipTrigger>
														<TooltipContent>Full-screen lightbox</TooltipContent>
													</Tooltip>
													<Tooltip>
														<TooltipTrigger asChild>
															<Button
																variant="ghost"
																size="icon-xs"
																onClick={e => {
																	e.stopPropagation()
																	onUnplace([x.id])
																}}
																aria-label="Remove from frame"
																className="hover:text-destructive"
															>
																<X className="h-3.5 w-3.5" />
															</Button>
														</TooltipTrigger>
														<TooltipContent>Remove from frame (back to unplaced)</TooltipContent>
													</Tooltip>
												</div>
											</div>
										)
									})
								)}
								</div>
								</div>
							</div>
						</div>

						{/* Selected Clip Inspector */}
						{!isBurst && frameObj && selectedEntry && selectedLib && (
							<div className="mt-4 flex flex-col rounded-xl border border-border bg-background/80 p-3">
								<div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2.5">
									<div className="min-w-0">
										<div className="flex items-center gap-1.5">
											<span className="rounded bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary-foreground">
												{isBubble ? (selectedSlot === 0 ? "Main" : `B${selectedSlot}`) : `#${selectedSlot + 1}`}
											</span>
											<span className="truncate text-xs font-semibold text-foreground">{selectedLib.filename}</span>
											<MediaBadge kind={selectedLib.kind} still={Boolean(selectedEntry.still)} compact />
										</div>
										<div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
											{selectedLib.width}×{selectedLib.height} ·{" "}
											{new Date(selectedLib.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
										</div>
									</div>
									<Button variant="ghost" size="xs" onClick={() => onOpenViewer(selectedLib.id, frameKey)} className="shrink-0">
										<Maximize2 className="h-3 w-3" />
										Full view
									</Button>
								</div>

								{/* Crop & Zoom (pan 1:1 directly on the canvas) */}
								{(() => {
									const framingModified = Boolean(selectedEntry.focus || (selectedEntry.zoom && selectedEntry.zoom > 1))
									return (
										<div className="mt-3 space-y-2">
											<div className="flex min-h-5 items-center justify-between gap-2">
												<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
													<ZoomIn className="h-3.5 w-3.5 text-muted-foreground" />
													Zoom
												</span>
												<div className="flex items-center gap-1.5">
													<button
														type="button"
														disabled={!framingModified}
														tabIndex={framingModified ? 0 : -1}
														aria-hidden={!framingModified}
														onClick={() => onResetClipFraming(frameIdx, selectedSlot)}
														title="Reset zoom and pan"
														className={cn(
															"inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-opacity duration-150 hover:bg-accent hover:text-foreground cursor-pointer",
															framingModified ? "opacity-100" : "pointer-events-none opacity-0"
														)}
													>
														<RotateCcw className="h-2.5 w-2.5" />
														Reset
													</button>
													<span className="font-mono text-[11px] text-foreground tabular-nums">
														{Math.round((selectedEntry.zoom ?? 1) * 100)}%
													</span>
												</div>
											</div>
											<Slider
												aria-label="Clip zoom"
												min={100}
												max={250}
												step={2}
												value={[Math.round((selectedEntry.zoom ?? 1) * 100)]}
												onValueChange={([v]) => {
													const skip = sliderDraggingRef.current
													sliderDraggingRef.current = true
													onUpdateZoom(frameIdx, selectedSlot, v <= 101 ? undefined : round2(v / 100), skip)
												}}
												onValueCommit={() => {
													sliderDraggingRef.current = false
												}}
											/>
										</div>
									)
								})()}

								{/* Bubble Controls — animated reveal when selecting/deselecting a bubble */}
								<div
									className={cn("collapse-panel", selectedBubble && layoutInfo ? "mt-3" : "mt-0")}
									data-open={Boolean(selectedBubble && layoutInfo)}
									aria-hidden={!selectedBubble}
								>
									<div className="collapse-inner">
										{displayBubble && (
											<div className="space-y-2.5 border-t border-border/70 pt-3">
												<div className="flex min-h-5 items-center justify-between gap-2">
													<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
														<CircleDot className="h-3.5 w-3.5 text-muted-foreground" />
														Bubble Size
													</span>
													<span className="font-mono text-[11px] text-foreground tabular-nums">
														{Math.round(displayBubble.bubble.size * 100)}%
													</span>
												</div>

												<Slider
													aria-label="Bubble size"
													min={22}
													max={56}
													step={1}
													value={[Math.round(displayBubble.bubble.size * 100)]}
													onValueChange={([v]) => {
														const skip = sliderDraggingRef.current
														sliderDraggingRef.current = true
														const next = clampBubble({ ...displayBubble.bubble, size: v / 100 })
														onUpdateBubble(frameIdx, displayBubble.idx, next, displayBubble.kind, displayBubble.all, skip)
													}}
													onValueCommit={() => {
														sliderDraggingRef.current = false
													}}
												/>

												<div className="flex items-center justify-between gap-2 pt-0.5">
													<span className="text-[11px] text-muted-foreground">Canvas drag</span>
													<div role="group" aria-label="Bubble drag mode" className="inline-flex rounded-md border border-border bg-card p-0.5">
														<button
															type="button"
															aria-pressed={!bubblePanMode}
															onClick={() => setBubblePanMode(false)}
															className={cn(
																"pressable inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer",
																!bubblePanMode ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
															)}
														>
															<Move className="h-2.5 w-2.5" />
															Move
														</button>
														<button
															type="button"
															aria-pressed={bubblePanMode}
															onClick={() => setBubblePanMode(true)}
															className={cn(
																"pressable inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer",
																bubblePanMode ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
															)}
														>
															<Hand className="h-2.5 w-2.5" />
															Pan inside
														</button>
													</div>
												</div>

												<div className="grid grid-cols-2 gap-1.5">
													<button
														type="button"
														onClick={() =>
															onUpdateBubble(
																frameIdx,
																displayBubble.idx,
																clampBubble({ ...displayBubble.bubble, x: 0.5 }),
																displayBubble.kind,
																displayBubble.all
															)
														}
														className="pressable inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground hover:border-zinc-500 hover:text-foreground cursor-pointer"
													>
														<AlignCenterHorizontal className="h-3 w-3" />
														Center
													</button>
													<button
														type="button"
														onClick={() => {
															onSwapMain(frameIdx, selectedSlot)
															setSelectedSlot(0)
														}}
														className="pressable inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground hover:border-zinc-500 hover:text-foreground cursor-pointer"
													>
														<ArrowLeftRight className="h-3 w-3" />
														Make Main
													</button>
												</div>
											</div>
										)}
									</div>
								</div>

								{/* Motion & Trim — scrubs ONLY the selected clip on the 9:16 stage */}
								{selectedLib.proxy && (() => {
									const isMoving = !(selectedLib.kind === "live" && selectedEntry.still)
									const curSpeed = selectedEntry.speed ?? 1
									const clipLen = Math.max(
										0.1,
										(selectedEntry.trim?.end ?? selectedLib.duration ?? 1) - (selectedEntry.trim?.start ?? 0)
									)
									const effectiveDur = clipLen / curSpeed
									const clipTargetDur = clipBestTargetDuration(timing, selectedSlot)
									const matchSpeed = clamp(round2(clipLen / clipTargetDur), 0.25, 16)
									const isMatchedBest = Math.abs(effectiveDur - clipTargetDur) <= 0.03
									const bw = currentBeatWindow
									const fitSpeed = bw.inTarget && bw.duration > 0 ? clamp(round2(clipLen / bw.duration), 0.25, 16) : null
									const isFitBeat = fitSpeed !== null && Math.abs(curSpeed - fitSpeed) < 0.03
									const sliderMax = Math.max(800, Math.ceil(curSpeed * 100))
									const speedModified = Math.abs(curSpeed - 1) >= 0.02

									return (
										<div className="panel-enter mt-3 border-t border-border/70 pt-3">
											<InlineTrimBar
												item={selectedLib}
												entry={selectedEntry}
												videoEl={activeStageVideo}
												title={selectedLib.kind === "live" ? "Live Trim" : "Trim"}
												compact
												enableShortcuts={!modalOverlayOpen}
												playing={playing}
												disableAutoLoop={activeBeatMode}
												onTogglePlay={() => setPlaying(p => !p)}
												onPause={() => setPlaying(false)}
												onSetTrim={trim => onSetTrim(selectedLib.id, trim)}
												onSetStill={still => onSetStill(selectedLib.id, still)}
											/>

											{/* 60fps cadence: whether the beat-fitted speed shows source frames evenly, with snaps to even trim lengths */}
											{(() => {
												const clip = timing.clips.find(c => c.slotIdx === selectedSlot)
												if (!isMoving || !clip?.cadence || !selectedLib.fps) return null
												const { ratio, nearest, clean } = clip.cadence
												const fullDur = selectedLib.duration ?? clipLen
												const snaps = optimalClipDurations(currentBeatWindow, selectedLib.fps, fullDur)
													.sort((a, b) => Math.abs(a - clipLen) - Math.abs(b - clipLen))
													.slice(0, 4)
													.sort((a, b) => a - b)
												const pattern =
													Math.abs(clip.finalBeatSpeed - 1) < 0.01
														? "real time"
														: nearest === 1
															? "every source frame"
															: nearest > 1
																? `1 in every ${nearest} source frames`
																: `each source frame held ${Math.round(1 / nearest)} frames`
												return clean ? (
													<div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground tabular-nums">
														<Check className="h-3 w-3 shrink-0 text-emerald-400" />
														Even at 60fps · {pattern} ({selectedLib.fps} fps source)
													</div>
												) : (
													<div className="mt-2 space-y-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 p-2 text-[10px] text-amber-200 tabular-nums">
														<div className="flex items-start gap-1.5">
															<AlertTriangle className="mt-px h-3 w-3 shrink-0" />
															<span>
																Judders: at {clip.finalBeatSpeed.toFixed(2)}× each 60fps frame moves {ratio.toFixed(2)} source frames, so frames
																repeat or skip unevenly. Trim to an even length:
															</span>
														</div>
														<div className="flex flex-wrap gap-1">
															{snaps.map(d => (
																<button
																	key={d}
																	type="button"
																	onClick={() => {
																		const t = trimToDuration(selectedEntry.trim?.start ?? 0, fullDur, d)
																		onSetTrim(selectedLib.id, t.start <= 0.05 && t.end >= fullDur - 0.05 ? undefined : t)
																	}}
																	className="pressable rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-100 hover:bg-amber-500/30 cursor-pointer"
																>
																	{d.toFixed(2)}s
																</button>
															))}
														</div>
													</div>
												)
											})()}

											{/* Redesigned Per-clip Speed Control — glides open/closed with Live/Still */}
											<div className={cn("collapse-panel", isMoving ? "mt-3" : "mt-0")} data-open={isMoving} aria-hidden={!isMoving}>
												<div className="collapse-inner">
													<div className="space-y-2.5 border-t border-border/50 pt-3">
														<div className="flex min-h-5 items-center justify-between gap-2">
															<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
																<Gauge className="h-3.5 w-3.5 text-muted-foreground" />
																Speed
															</span>
															<div className="flex items-center gap-1.5">
																<button
																	type="button"
																	disabled={!speedModified}
																	tabIndex={speedModified ? 0 : -1}
																	aria-hidden={!speedModified}
																	onClick={() => onUpdateSpeed(frameIdx, selectedSlot, undefined)}
																	title="Reset speed to 1×"
																	className={cn(
																		"inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-opacity duration-150 hover:bg-accent hover:text-foreground cursor-pointer",
																		speedModified ? "opacity-100" : "pointer-events-none opacity-0"
																	)}
																>
																	<RotateCcw className="h-2.5 w-2.5" />
																	Reset
																</button>
																<span className="font-mono text-[11px] text-foreground tabular-nums">
																	{curSpeed}×{" "}
																	<span
																		className={cn(
																			"transition-colors duration-150",
																			effectiveDur > MAX_CONSISTENT_CLIP_DUR + 0.05 ? "text-amber-300" : "text-muted-foreground"
																		)}
																	>
																		({effectiveDur.toFixed(2)}s)
																	</span>
																</span>
															</div>
														</div>

														<Slider
															aria-label="Clip playback speed"
															min={25}
															max={sliderMax}
															step={5}
															value={[Math.round(curSpeed * 100)]}
															onValueChange={([v]) => {
																const skip = sliderDraggingRef.current
																sliderDraggingRef.current = true
																const next = round2(v / 100)
																onUpdateSpeed(frameIdx, selectedSlot, Math.abs(next - 1) < 0.03 ? undefined : next, skip)
															}}
															onValueCommit={() => {
																sliderDraggingRef.current = false
															}}
														/>

														<div className={cn("grid gap-1.5", fitSpeed !== null ? "grid-cols-2" : "grid-cols-1")}>
															<Tooltip>
																<TooltipTrigger asChild>
																	<button
																		type="button"
																		aria-pressed={isMatchedBest}
																		onClick={() =>
																			onUpdateSpeed(frameIdx, selectedSlot, Math.abs(matchSpeed - 1) < 0.03 ? undefined : matchSpeed)
																		}
																		className={cn(
																			"pressable inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer tabular-nums",
																			isMatchedBest
																				? "border-emerald-400/45 bg-emerald-500/15 text-emerald-300"
																				: "border-primary/45 bg-primary/15 text-primary hover:bg-primary/25"
																		)}
																	>
																		{isMatchedBest ? <Check className="h-3 w-3 shrink-0" /> : <Gauge className="h-3 w-3 shrink-0" />}
																		<span>{isMatchedBest ? `Matched ${clipTargetDur.toFixed(2)}s` : `Match ${clipTargetDur.toFixed(2)}s`}</span>
																		{!isMatchedBest && <span className="font-mono text-[10px] opacity-75">{matchSpeed}×</span>}
																	</button>
																</TooltipTrigger>
																<TooltipContent>
																	Adjust ONLY this clip&apos;s speed so its {clipLen.toFixed(2)}s trim runs in {clipTargetDur.toFixed(2)}s (≤1s or shortest clip in this frame)
																</TooltipContent>
															</Tooltip>

															{fitSpeed !== null && (
																<Tooltip>
																	<TooltipTrigger asChild>
																		<button
																			type="button"
																			aria-pressed={isFitBeat}
																			onClick={() => onUpdateSpeed(frameIdx, selectedSlot, Math.abs(fitSpeed - 1) < 0.03 ? undefined : fitSpeed)}
																			className={cn(
																				"pressable inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer tabular-nums",
																				isFitBeat
																					? "border-fuchsia-400/45 bg-fuchsia-500/15 text-fuchsia-200"
																					: "border-border bg-card text-muted-foreground hover:border-zinc-500 hover:text-foreground"
																			)}
																		>
																			<span>Fit Beat</span>
																			<span className="font-mono text-[10px] opacity-75">{fitSpeed}×</span>
																		</button>
																	</TooltipTrigger>
																	<TooltipContent>
																		Set this clip&apos;s speed so it finishes inside Beat {pad(bw.beatNumber)} ({bw.duration.toFixed(2)}s)
																	</TooltipContent>
																</Tooltip>
															)}
														</div>
													</div>
												</div>
											</div>
										</div>
									)
								})()}
							</div>
						)}

						{/* Frame Notes */}
						<div className="mt-4 space-y-1.5">
							<label htmlFor="frame-notes" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								{isBurst ? "Burst Notes" : "Frame Notes"}
							</label>
							<textarea
								id="frame-notes"
								rows={3}
								value={section.notes}
								onChange={e => onUpdateText(frameKey, "notes", e.target.value)}
								placeholder={
									isBurst
										? "Notes for later: pace, beat, which shots lead…"
										: "Notes for later: layout idea, mood, which moment matters, captions…"
								}
								className="w-full resize-y rounded-lg border border-border bg-background/80 px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
							/>
						</div>
					</div>
				</section>

				{/* Resizable Divider between Inspector and Studio Stage */}
				{!isBurst && (
					<ResizeHandle
						value={inspectorWidth}
						min={300}
						max={560}
						defaultValue={410}
						label="Resize inspector panel"
						onChange={onInspectorWidthChange}
					/>
				)}

				{/* Zone 3: Right Full-Height 9:16 Video Studio Stage */}
				{!isBurst && frameObj && (
					<section className="studio-stage-bg relative flex min-w-0 flex-1 flex-col items-center justify-center p-4">
						{shownItems.length > 0 ? (
							<>
								{/* Beat Timing Banner (shows exact song window & 366ms real cut duration for THIS frame) */}
								{(() => {
									const bw = currentBeatWindow
									return (
										<div className="relative mb-2.5 flex shrink-0 items-center gap-2 overflow-hidden rounded-full border border-border/80 bg-card/80 px-3 py-1 text-[11px] backdrop-blur-md">
											<Music className="relative h-3 w-3 text-primary" />
											{bw.inTarget ? (
												<>
													<span className="relative font-medium text-foreground tabular-nums">
														Beat {pad(bw.beatNumber)} · {bw.start.toFixed(2)}s – {bw.end.toFixed(2)}s
													</span>
													<span className="relative rounded bg-primary/15 px-1.5 py-px font-mono text-[10px] font-semibold text-primary tabular-nums">
														{bw.duration.toFixed(2)}s ({Math.round(bw.duration * 1000)}ms)
													</span>
													{timing.frameFitScale > 1.05 && (
														<span
															title={`Whole frame auto-speeds up ${timing.frameFitScale.toFixed(1)}× to fit ${timing.maxEffectiveDur.toFixed(2)}s inside this ${bw.duration.toFixed(2)}s beat`}
															className="relative rounded bg-fuchsia-500/15 px-1.5 py-px font-mono text-[10px] font-semibold text-fuchsia-300 tabular-nums"
														>
															Auto {timing.frameFitScale.toFixed(1)}×
														</span>
													)}
												</>
											) : (
												<span className="relative text-amber-300">
													Frame {pad(frameIdx + 1)} is past the {MAIN_BEATS.length}-beat song cutline
												</span>
											)}
										</div>
									)
								})()}

								<div ref={stageWrapRef} className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
									<div
										id="studio-canvas"
										style={fittedCanvasStyle}
										className={cn(
											"relative overflow-hidden rounded-2xl bg-black shadow-[0_24px_80px_rgba(0,0,0,0.75)] ring-1 ring-white/15",
											!fittedCanvasStyle && "aspect-[9/16] h-full max-h-full max-w-full"
										)}
									>
										<FrameCanvas
											frame={frameObj}
											byId={byId}
											interactive
											playing={playing}
											beatControlled={activeBeatMode}
											frameSpeedMultiplier={activeSpeedMultiplier}
											bubblePanMode={bubblePanMode}
											selectedSlot={selectedSlot}
											onSelectSlot={setSelectedSlot}
											onUpdateFocus={(slotIdx, focus) => onUpdateFocus(frameIdx, slotIdx, focus)}
											onUpdateBubble={(bi, b, k, all, skip) => onUpdateBubble(frameIdx, bi, b, k, all, skip)}
											onOpenViewer={id => onOpenViewer(id, frameKey)}
										/>
										{showRewindChrome && (
											<LiquidGlassChrome
												frames={plan.frames}
												activeIndex={frameIdx}
												byId={byId}
												canvasWidth={fittedCanvasWidth}
												playing={playing}
											/>
										)}
									</div>
								</div>

								{/* Master Frame Scrubber (switches between Full Clips & Real Beat 0.37s window!) + Stage Transport Pill */}
								<div className="mt-3 flex shrink-0 flex-col items-center w-full">
									{(() => {
										const showScrubber = (hasMotion || activeBeatMode) && timelineDuration > 0
										const safeDur = Math.max(0.01, timelineDuration)
										return (
											<div
												className={cn("collapse-panel w-full max-w-[480px]", showScrubber ? "mb-2" : "mb-0")}
												data-open={showScrubber}
												aria-hidden={!showScrubber}
											>
												<div className="collapse-inner">
													<div
														className={cn(
															"flex w-full items-center gap-2.5 rounded-full border px-3 py-1.5 shadow-lg backdrop-blur-md transition-colors duration-200",
															activeBeatMode ? "border-primary/50 bg-primary/10" : "border-border/90 bg-card/85"
														)}
													>
														<span className="w-11 font-mono text-[11px] text-foreground tabular-nums">
															{masterTime.toFixed(2)}s
														</span>
														<div
															ref={masterTrackRef}
															role="slider"
															tabIndex={showScrubber ? 0 : -1}
															aria-label={activeBeatMode ? "Beat timeline scrubber (all clips)" : "Frame timeline scrubber (all clips)"}
															title="Scrubs all clips in this frame together"
															aria-valuemin={0}
															aria-valuemax={round2(timelineDuration)}
															aria-valuenow={round2(masterTime)}
															onPointerDown={handleMasterScrubPointerDown}
															onKeyDown={e => {
																const step = activeBeatMode ? 0.02 : 0.1
																if (e.key === "ArrowLeft") {
																	e.preventDefault()
																	const t = clamp(masterTime - step, 0, timelineDuration)
																	setMasterTime(t)
																	seekAllStageVideos(t)
																} else if (e.key === "ArrowRight") {
																	e.preventDefault()
																	const t = clamp(masterTime + step, 0, timelineDuration)
																	setMasterTime(t)
																	seekAllStageVideos(t)
																}
															}}
															className="relative flex h-5 flex-1 cursor-pointer items-center select-none touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
														>
															<div className="relative h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
																<div
																	className="h-full bg-primary"
																	style={{ width: `${clamp((masterTime / safeDur) * 100, 0, 100)}%` }}
																/>
															</div>
															<div
																className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border border-primary bg-zinc-100 shadow"
																style={{ left: `${clamp((masterTime / safeDur) * 100, 0, 100)}%` }}
															/>
														</div>
														<span className="w-11 text-right font-mono text-[11px] text-muted-foreground tabular-nums">
															{timelineDuration.toFixed(2)}s
														</span>
													</div>
												</div>
											</div>
										)
									})()}

									<div className="flex max-w-full shrink-0 flex-nowrap items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border/90 bg-card/85 px-2 py-1 shadow-xl backdrop-blur-md">
									{(hasMotion || activeBeatMode) && (
										<>
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant={playing ? "default" : "ghost"}
														size="xs"
														onClick={() => setPlaying(p => !p)}
														className="rounded-full px-2.5"
													>
														{playing ? <Pause className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
														<span>{playing ? "Pause" : activeBeatMode ? "Play Beat" : "Play Clips"}</span>
														<span className="ml-0.5 text-[10px] opacity-65">K</span>
													</Button>
												</TooltipTrigger>
												<TooltipContent>
													{activeBeatMode
														? `Loop this ${currentBeatWindow.duration.toFixed(2)}s beat with song (K)`
														: "Loop full trimmed clips on the 9:16 stage (K)"}
												</TooltipContent>
											</Tooltip>
											<div className="h-3.5 w-px bg-border" />
										</>
									)}

									{currentBeatWindow.inTarget && (
										<>
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant={activeBeatMode ? "default" : "ghost"}
														size="xs"
														aria-pressed={activeBeatMode}
														onClick={() => {
															setPlaying(false)
															setMasterTime(0)
															seekAllStageVideos(0)
															setBeatMode(b => !b)
														}}
														className="rounded-full px-2.5"
													>
														<Music className="h-3 w-3" />
														<span>Real Timing ({currentBeatWindow.duration.toFixed(2)}s)</span>
													</Button>
												</TooltipTrigger>
												<TooltipContent>
													Toggle timeline between full clip length and this frame&apos;s real {currentBeatWindow.duration.toFixed(2)}s beat window (with song) so you can scrub slowly through it
												</TooltipContent>
											</Tooltip>
											<div className="h-3.5 w-px bg-border" />
										</>
									)}

									<Tooltip>
										<TooltipTrigger asChild>
											<Button
												variant={showRewindChrome ? "secondary" : "ghost"}
												size="xs"
												onClick={() => setShowRewindChrome(c => !c)}
												className="rounded-full px-2.5"
											>
												<Layers className="h-3 w-3" />
												<span>Overlay</span>
											</Button>
										</TooltipTrigger>
										<TooltipContent>Preview real Liquid Glass top pill, year scrubber & bottom dock</TooltipContent>
									</Tooltip>

									{canReset && (
										<>
											<div className="h-3.5 w-px bg-border" />
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant="ghost"
														size="xs"
														onClick={() => onResetComposer(frameIdx)}
														className="rounded-full px-2.5 text-muted-foreground hover:text-foreground"
													>
														<RotateCcw className="h-3 w-3" />
														<span>Reset</span>
													</Button>
												</TooltipTrigger>
												<TooltipContent>Reset all crop focus, zoom, and bubble positions in this frame</TooltipContent>
											</Tooltip>
										</>
									)}
									</div>
								</div>
							</>
						) : (
							<div className="flex aspect-[9/16] h-full max-h-[680px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/80 bg-card/30 p-6 text-center">
								<p className="text-sm font-medium text-foreground">Empty 9:16 Frame</p>
								<p className="max-w-[220px] text-xs text-muted-foreground">
									Open the Media Library to drag or place photos and videos into Frame {pad(frameIdx + 1)}.
								</p>
								<Button variant="default" size="sm" onClick={onToggleLibrary}>
									<ImagePlus className="h-3.5 w-3.5" />
									Add Media
								</Button>
							</div>
						)}
					</section>
				)}
			</div>

			{/* Delete Frame Confirmation Dialog */}
			<AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
				<AlertDialogContent>
					<AlertDialogTitle>Delete Frame {pad(frameIdx + 1)}?</AlertDialogTitle>
					<AlertDialogDescription>
						This frame has {section.items.length} {section.items.length === 1 ? "clip" : "clips"}. Deleting it will move{" "}
						{section.items.length === 1 ? "it" : "them"} back to Unplaced in your library. You can undo this with ⌘Z.
					</AlertDialogDescription>
					<div className="mt-4 flex justify-end gap-2">
						<AlertDialogCancel asChild>
							<Button variant="secondary" size="sm">
								Cancel
							</Button>
						</AlertDialogCancel>
						<AlertDialogAction asChild>
							<Button
								variant="destructive"
								size="sm"
								onClick={() => {
									setDeleteConfirmOpen(false)
									onFrameOp("delete", frameIdx)
								}}
							>
								Delete frame
							</Button>
						</AlertDialogAction>
					</div>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	)
}
