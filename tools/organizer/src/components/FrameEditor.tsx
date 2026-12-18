import {
	AlertTriangle,
	AlignCenterHorizontal,
	ArrowDown,
	ArrowLeft,
	ArrowLeftRight,
	ArrowUp,
	Calendar,
	CalendarClock,
	Check,
	CheckCircle2,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Circle,
	CircleDot,
	Crown,
	Download,
	Film,
	Gauge,
	GripVertical,
	Hand,
	ImagePlus,
	Layers,
	Loader2,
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
	SunMedium,
	Trash2,
	Undo2,
	X,
	ZoomIn
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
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
import { allBurstItems, BURST_CLOSING_TARGET, BURST_MAIN_TARGET, normalizeBurst } from "@/lib/burst"
import { analyzeTimelineDates, formatFullDate, formatOutlierReason, formatShortDate } from "@/lib/frameDates"
import { bubbleIndexForSlot, layoutCapacity, resolveLayout, slotRole } from "@/lib/layouts"
import {
	analyzeFrameTiming,
	canInterpolate,
	clipBeatTiming,
	describeCadence,
	evenTrims,
	MAIN_BEATS,
	OUTRO_BEATS,
	RAPID_BEATS,
	trimToDuration
} from "@/lib/rewindTiming"
import { smoothSeek } from "@/lib/seek"
import { BURST, CLOSING, type BubbleConfig, type Frame, type FrameItem, type FrameKey, type ItemPlacement, type LibraryItem, type NormalizedBurst, type Plan, type UnplaceScope } from "@/lib/types"
import { useFlipSort } from "@/lib/useFlipSort"
import { clamp, cn, formatExposure, mediaSrc, pad, round2 } from "@/lib/utils"
import { BurstOrderView } from "./BurstOrderView"
import type { BurstSelection } from "./BurstStagePreview"
import { clampBubble, FrameCanvas } from "./FrameCanvas"
import { InlineTrimBar } from "./InlineTrimBar"
import { LayoutPicker } from "./LayoutPicker"
import { LiquidGlassChrome } from "./LiquidGlassChrome"
import { MediaBadge } from "./MediaBadge"
import { NearbyPhotosPanel } from "./NearbyPhotosPanel"
import { ResizeHandle } from "./ResizeHandle"

interface FrameEditorProps {
	plan: Plan
	year: string
	frameKey: FrameKey
	burstSelection: BurstSelection | null
	items: LibraryItem[]
	byId: Map<string, LibraryItem>
	placement: Map<string, ItemPlacement>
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
	onOpenIntro: () => void
	onSelectFrame: (key: FrameKey) => void
	onSelectBurst: (sel: BurstSelection | null) => void
	onUndo: () => void
	onRedo: () => void
	onFrameOp: (op: "earlier" | "later" | "insert" | "delete", idx: number) => void
	onReorderFrame: (fromIdx: number, toIdx: number) => void
	onUpdateText: (key: FrameKey, field: "title" | "notes", value: string) => void
	onSetFrameDate: (idx: number, date: string | undefined) => void
	onSetLayout: (idx: number, kind: string) => void
	onUpdateFocus: (idx: number, slotIdx: number, focus: { x: number; y: number } | undefined) => void
	onUpdateZoom: (idx: number, slotIdx: number, zoom: number | undefined, skipHistory?: boolean) => void
	onUpdateExposure: (idx: number, slotIdx: number, exposure: number | undefined, skipHistory?: boolean) => void
	onResetClipFraming: (idx: number, slotIdx: number) => void
	onUpdateBubble: (idx: number, bubbleIdx: number, bubble: BubbleConfig, kind: string, allBubbles: BubbleConfig[], skipHistory?: boolean) => void
	onSwapMain: (idx: number, slotIdx: number) => void
	onResetComposer: (idx: number) => void
	onReorderClip: (key: FrameKey, fromIdx: number, toIdx: number) => void
	onDropMediaIntoFrame: (ids: string[], key: FrameKey, insertBeforeIdx?: number) => void
	onReplaceSlot: (frameIdx: number, slotIdx: number, itemId: string) => void
	onImportItem: (id: string) => Promise<LibraryItem | null>
	onMutateBurst: (fn: (burst: NormalizedBurst) => void, skipHistory?: boolean) => void
	onPlaceInBurst: (ids: string[], target: { group: "main" | "closing"; mode: "insert" | "pair"; idx?: number }) => void
	onUnplace: (ids: string[], scope?: UnplaceScope) => void
	onSetTrim: (itemId: string, trim: { start: number; end: number } | undefined) => void
	onSetStill: (itemId: string, still: boolean) => void
	onSetInterpolate: (itemId: string, interpolate: boolean) => void
	onToggleDone: (idx: number) => void
	onOpenViewer: (itemId: string, fromFrame: FrameKey) => void
	onOpenWatchRewind: (opts?: { frameIdx?: number; startTime?: number }) => void
	onOpenExport: () => void
}

/** One interpolation preview per item, trim and beat length */
const interpKey = (x: FrameItem, m: LibraryItem, frames: number) => `${x.id}:${x.trim?.start ?? 0}:${x.trim?.end ?? m.duration ?? 0}:${frames}`

export function FrameEditor({
	plan,
	year,
	frameKey,
	burstSelection,
	items,
	byId,
	placement,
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
	onOpenIntro,
	onSelectFrame,
	onSelectBurst,
	onUndo,
	onRedo,
	onFrameOp,
	onReorderFrame,
	onUpdateText,
	onSetFrameDate,
	onSetLayout,
	onUpdateFocus,
	onUpdateZoom,
	onUpdateExposure,
	onResetClipFraming,
	onUpdateBubble,
	onSwapMain,
	onResetComposer,
	onReorderClip,
	onDropMediaIntoFrame,
	onReplaceSlot,
	onImportItem,
	onMutateBurst,
	onPlaceInBurst,
	onUnplace,
	onSetTrim,
	onSetStill,
	onSetInterpolate,
	onToggleDone,
	onOpenViewer,
	onOpenWatchRewind,
	onOpenExport
}: FrameEditorProps) {
	const [railOpen, setRailOpen] = useState(true)
	const [burstJumpOpen, setBurstJumpOpen] = useState(false)
	const [dragRailFrameIdx, setDragRailFrameIdx] = useState<number | null>(null)
	const [railDropTarget, setRailDropTarget] = useState<{ idx: number; side: "before" | "after" } | null>(null)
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
	const [dragClipIdx, setDragClipIdx] = useState<number | null>(null)
	const [clipDropTarget, setClipDropTarget] = useState<{ idx: number; side: "before" | "after" } | null>(null)
	const [clipDropEnd, setClipDropEnd] = useState(false)
	const [activeStageVideo, setActiveStageVideo] = useState<HTMLVideoElement | null>(null)
	const [masterTime, setMasterTime] = useState(0)
	const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
	const [nearbyPreviewOpen, setNearbyPreviewOpen] = useState(false)

	const effectiveModalOpen = modalOverlayOpen || nearbyPreviewOpen
	const excludedIds = useMemo(() => new Set(plan.excluded), [plan.excluded])

	const activeRailItemRef = useRef<HTMLButtonElement>(null)
	const stageWrapRef = useRef<HTMLDivElement>(null)
	const masterTrackRef = useRef<HTMLDivElement>(null)
	const sliderDraggingRef = useRef(false)
	// Trim handles while they are dragged, so the speed row follows them live
	const [liveTrim, setLiveTrim] = useState<{ start: number; end: number } | null>(null)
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

	const isClosing = frameKey === CLOSING
	const isBurst = frameKey === BURST || isClosing
	const frameIdx = typeof frameKey === "number" ? frameKey : -1
	const normalizedBurst = useMemo(() => normalizeBurst(plan.burst), [plan.burst])
	const railJudder = useMemo(
		() => plan.frames.map((f, i) => analyzeFrameTiming(f, byId, i).hasJudder),
		[plan.frames, byId]
	)
	const timelineTarget = plan.target ?? MAIN_BEATS.length
	const dateAnalysis = useMemo(
		() => analyzeTimelineDates(plan.frames, byId, timelineTarget, year),
		[plan.frames, byId, timelineTarget, year]
	)
	const activeDateInfo = !isBurst && frameIdx >= 0 ? dateAnalysis.frames[frameIdx] : undefined
	const frameObj: Frame | null = !isBurst ? (plan.frames[frameIdx] ?? null) : null
	const selectedBurstCard =
		isBurst && burstSelection
			? ((burstSelection.group === "main" ? normalizedBurst.frames[burstSelection.idx] : normalizedBurst.closing[burstSelection.idx]) ?? null)
			: null
	const toggleBurstCardDone = () => {
		if (!burstSelection) return
		const { group, idx } = burstSelection
		onMutateBurst(draft => {
			const card = (group === "main" ? draft.frames : draft.closing)[idx]
			if (!card) return
			if (card.done) delete card.done
			else card.done = true
		})
	}
	const sectionItems = isBurst ? allBurstItems(plan.burst) : (frameObj?.items ?? [])
	const railFlip = useFlipSort(plan.frames)
	const clipsFlip = useFlipSort(sectionItems)
	const railFlipId = (idx: number) => {
		const f = plan.frames[idx]
		return f?.items.length ? `f:${f.items.map(x => x.id).join("+")}` : `f-empty:${idx}`
	}

	// Keep burstSelection valid and strictly scoped to the active section (Burst vs Closing Stack)
	useEffect(() => {
		if (!isBurst) return
		const targetGroup: "main" | "closing" = isClosing ? "closing" : "main"
		const list = targetGroup === "closing" ? normalizedBurst.closing : normalizedBurst.frames
		if (list.length === 0) {
			if (burstSelection !== null) onSelectBurst(null)
			return
		}
		if (!burstSelection || burstSelection.group !== targetGroup) {
			onSelectBurst({ group: targetGroup, idx: 0 })
		} else if (burstSelection.idx >= list.length) {
			onSelectBurst({ group: targetGroup, idx: list.length - 1 })
		}
	}, [isBurst, isClosing, normalizedBurst.frames.length, normalizedBurst.closing.length, burstSelection, onSelectBurst])

	useEffect(() => {
		songAudioRef.current?.pause()
		setSelectedSlot(0)
		setPlaying(false)
		setMasterTime(0)
		setBubblePanMode(false)
	}, [frameKey])

	// Interpolated clips render a one-beat preview from the proxy on the server; the stage plays it unless Original is picked.
	const [interpPreviews, setInterpPreviews] = useState<Record<string, { src?: string; error?: string }>>({})
	const [showOriginal, setShowOriginal] = useState(false)
	const requestedPreviews = useRef(new Set<string>())
	const interpClips = useMemo(() => {
		if (isBurst || !frameObj) return []
		return analyzeFrameTiming(frameObj, byId, frameIdx).clips.flatMap(c => {
			const x = frameObj.items.find(i => i.id === c.id)
			const m = byId.get(c.id)
			if (!c.cadence?.interpolated || !x || !m) return []
			const end = x.trim?.end ?? m.duration ?? 0
			return [{ id: c.id, key: interpKey(x, m, c.cadence.beatFrames), start: x.trim?.start ?? 0, end, frames: c.cadence.beatFrames }]
		})
	}, [isBurst, frameObj, byId, frameIdx])
	useEffect(() => {
		for (const { id, key, start, end, frames } of interpClips) {
			if (requestedPreviews.current.has(key)) continue
			requestedPreviews.current.add(key)
			fetch("/api/interpolate-preview", { method: "POST", body: JSON.stringify({ id, start, end, frames }) })
				.then(r => r.json() as Promise<{ src?: string; error?: string }>)
				.catch((e): { src?: string; error?: string } => ({ error: String(e) }))
				.then(r => {
					if (r.error) requestedPreviews.current.delete(key)
					setInterpPreviews(p => ({ ...p, [key]: r.src ? { src: r.src } : { error: r.error ?? "Preview failed" } }))
				})
		}
	}, [interpClips])
	const stageInterp = useMemo(() => {
		if (showOriginal || liveTrim) return undefined
		const ready = interpClips.flatMap(c => {
			const src = interpPreviews[c.key]?.src
			return src ? [[c.id, { src, duration: c.frames / 60 }] as const] : []
		})
		return ready.length ? new Map(ready) : undefined
	}, [interpClips, interpPreviews, showOriginal, liveTrim])

	// Bind the inline trim bar directly to the selected clip's <video> element on the 9:16 stage (proxy or interpolated).
	const activeClipId = sectionItems.filter(x => byId.has(x.id))[selectedSlot]?.id
	const activeClipStill = sectionItems.filter(x => byId.has(x.id))[selectedSlot]?.still
	useEffect(() => {
		const el = stageWrapRef.current?.querySelector<HTMLVideoElement>(`video[data-slot="${selectedSlot}"]`) ?? null
		setActiveStageVideo(prev => (prev === el ? prev : el))
	}, [frameKey, selectedSlot, activeClipId, activeClipStill, sectionItems.length, stageInterp])

	// D toggles "Done" checkmark on the active main frame or burst card when not typing in inputs.
	useEffect(() => {
		if (effectiveModalOpen) return
		if (!isBurst && frameIdx < 0) return
		if (isBurst && !selectedBurstCard) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true']")) return
			if (e.key.toLowerCase() === "d") {
				e.preventDefault()
				if (isBurst) toggleBurstCardDone()
				else onToggleDone(frameIdx)
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [effectiveModalOpen, isBurst, frameIdx, selectedBurstCard, burstSelection, onToggleDone, onMutateBurst])

	// F toggles interpolation on the selected clip while its trim has fewer images than the beat has video frames.
	useEffect(() => {
		if (effectiveModalOpen || isBurst || !frameObj) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "f") return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true']")) return
			const clip = analyzeFrameTiming(frameObj, byId, frameIdx).clips.find(c => c.slotIdx === selectedSlot)
			if (!clip || !canInterpolate(clip.cadence)) return
			e.preventDefault()
			onSetInterpolate(clip.id, !clip.cadence?.interpolated)
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [effectiveModalOpen, isBurst, frameObj, byId, frameIdx, selectedSlot, onSetInterpolate])

	// Unified K shortcut when the selected clip doesn't have an active InlineTrimBar handling K.
	const selectedHasMovingTrim = Boolean(
		!isBurst &&
			(() => {
				const item = sectionItems.filter(x => byId.has(x.id))[selectedSlot]
				const lib = item ? byId.get(item.id) : undefined
				return lib?.proxy && !(lib.kind === "live" && item?.still)
			})()
	)
	useEffect(() => {
		if (effectiveModalOpen || isBurst || selectedHasMovingTrim) return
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
	}, [effectiveModalOpen, isBurst, selectedHasMovingTrim])

	useEffect(() => {
		if (isBurst) return
		if (sectionItems.length === 0) setSelectedSlot(0)
		else if (selectedSlot >= sectionItems.length) setSelectedSlot(sectionItems.length - 1)
	}, [isBurst, sectionItems.length, selectedSlot])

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

	if (!isBurst && !frameObj) return null

	const shownItems = sectionItems.filter(x => byId.has(x.id))
	const layoutInfo = frameObj ? resolveLayout(frameObj, byId) : null
	const capacity = layoutInfo ? layoutCapacity(layoutInfo.kind) : 6
	const hiddenCount = !isBurst ? Math.max(0, shownItems.length - capacity) : 0
	const timing = frameObj
		? analyzeFrameTiming(frameObj, byId, frameIdx)
		: {
				beat: { beatNumber: 0, start: 0, end: 0, duration: 0, inTarget: false },
				clips: [],
				hasJudder: false
			}
	const hasMotion = timing.clips.length > 0
	const currentBeatWindow = timing.beat
	const activeBeatMode = beatMode && currentBeatWindow.inTarget
	const fullFrameDuration = Math.max(0, ...timing.clips.map(c => stageInterp?.get(c.id)?.duration ?? c.rawDur))
	// When Beat Timing toggle is ON, the Master Frame Scrubber shows the exact real beat duration (e.g. 0.37s)
	// with every clip sped up on its own (data-speed) so its whole trim plays inside the beat.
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
				const speed = Number(v.dataset.speed) || 1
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
	}, [hasMotion, playing, activeBeatMode, activeStageVideo, currentBeatWindow.start, currentBeatWindow.duration])

	// Seek all moving videos on the 9:16 stage to a shared elapsed wall-clock offset T in [0, timelineDuration].
	const seekAllStageVideos = (elapsed: number, excludeSlot?: number) => {
		const videos = stageWrapRef.current?.querySelectorAll<HTMLVideoElement>("video")
		if (!videos) return
		videos.forEach(v => {
			if (excludeSlot !== undefined && Number(v.dataset.slot) === excludeSlot) return
			const start = Number(v.dataset.start) || 0
			const end = Number(v.dataset.end) || v.duration || 0
			const speed = Number(v.dataset.speed) || 1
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
		const wasPlaying = playing
		if (wasPlaying) {
			stageWrapRef.current?.querySelectorAll<HTMLVideoElement>("video").forEach(v => v.pause())
			songAudioRef.current?.pause()
		}
		const updateAt = (clientX: number) => {
			const t = clamp(((clientX - rect.left) / rect.width) * timelineDuration, 0, timelineDuration)
			setMasterTime(t)
			seekAllStageVideos(t)
			if (activeBeatMode && songAudioRef.current) {
				songAudioRef.current.currentTime = currentBeatWindow.start + t
			}
		}
		const onMove = (ev: PointerEvent) => updateAt(ev.clientX)
		const onUp = () => {
			track.removeEventListener("pointermove", onMove)
			if (wasPlaying) {
				stageWrapRef.current?.querySelectorAll<HTMLVideoElement>("video").forEach(v => v.play().catch(() => {}))
				if (activeBeatMode) songAudioRef.current?.play().catch(() => {})
			}
		}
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
	const selectedBubbleIdx = layoutInfo ? bubbleIndexForSlot(layoutInfo.kind, selectedSlot) : -1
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

	const clearClipDrag = () => {
		setDragClipIdx(null)
		setClipDropTarget(null)
		setClipDropEnd(false)
	}

	const handleClipDragStart = (e: React.DragEvent<HTMLElement>, idx: number, id: string) => {
		clipsFlip.recordGrab(e)
		setDragClipIdx(idx)
		e.dataTransfer.setData("application/x-rewind-slot", String(idx))
		e.dataTransfer.setData("text/plain", JSON.stringify([id]))
		e.dataTransfer.effectAllowed = "move"
	}

	const handleClipDrop = (e: React.DragEvent, insertIdx?: number) => {
		e.preventDefault()
		const slotRaw = e.dataTransfer.getData("application/x-rewind-slot")
		clearClipDrag()
		if (slotRaw !== "") {
			const fromIdx = Number(slotRaw)
			if (!Number.isNaN(fromIdx)) {
				const rawInsert = insertIdx ?? sectionItems.length
				const toIdx = fromIdx < rawInsert ? rawInsert - 1 : rawInsert
				if (fromIdx !== toIdx && toIdx >= 0 && toIdx < sectionItems.length) {
					clipsFlip.capture(sectionItems[fromIdx]?.id, e)
					onReorderClip(frameKey, fromIdx, toIdx)
					setSelectedSlot(toIdx)
				}
			}
			return
		}
		try {
			const dropped: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
			if (dropped.length) onDropMediaIntoFrame(dropped, frameKey, insertIdx)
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
					<TooltipContent>{railOpen ? "Hide sidebar rail" : "Show sidebar rail"}</TooltipContent>
				</Tooltip>

				{isBurst ? (
					(() => {
						const group: "main" | "closing" = isClosing ? "closing" : "main"
						const list = isClosing ? normalizedBurst.closing : normalizedBurst.frames
						const curIdx = burstSelection?.group === group ? burstSelection.idx : -1
						const activeLabel =
							curIdx >= 0
								? isClosing
									? `Closing C${curIdx + 1}`
									: `Burst #${pad(curIdx + 1)}`
								: isClosing
									? "Closing Stack"
									: "Burst"
						const activeTotal = list.length

						return (
							<div className="flex shrink-0 items-center gap-0.5">
								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="ghost"
											size="icon-sm"
											disabled={curIdx <= 0}
											onClick={() => curIdx > 0 && onSelectBurst({ group, idx: curIdx - 1 })}
											aria-label={isClosing ? "Previous closing card" : "Previous burst card"}
										>
											<ChevronLeft className="h-4 w-4" />
										</Button>
									</TooltipTrigger>
									<TooltipContent>Previous card (←)</TooltipContent>
								</Tooltip>

								<Popover open={burstJumpOpen} onOpenChange={setBurstJumpOpen}>
									<PopoverTrigger asChild>
										<Button variant="ghost" size="sm" className="gap-1.5 px-2 font-semibold text-foreground tabular-nums">
											{isClosing ? (
												<Crown className="h-3.5 w-3.5 text-pink-400" />
											) : (
												<Sparkles className="h-3.5 w-3.5 text-sky-400" />
											)}
											<span>{activeLabel}</span>
											{activeTotal > 0 && <span className="font-normal text-muted-foreground">/ {activeTotal}</span>}
											<ChevronDown className="h-3 w-3 text-muted-foreground" />
										</Button>
									</PopoverTrigger>
									<PopoverContent className="w-64 p-1.5" align="start">
										<div className="max-h-72 overflow-y-auto space-y-1">
											<div
												className={cn(
													"px-2 py-1 text-[10px] font-semibold uppercase tracking-wider",
													isClosing ? "text-pink-300" : "text-muted-foreground"
												)}
											>
												{isClosing
													? `Closing Stack (${normalizedBurst.closing.length}/${BURST_CLOSING_TARGET})`
													: `Burst (${normalizedBurst.frames.length})`}
											</div>
											{list.map((c, i) => {
												const active = curIdx === i
												const lib = c.items[0] ? byId.get(c.items[0].id) : undefined
												return (
													<button
														key={`${group}-${i}`}
														type="button"
														onClick={() => {
															onSelectBurst({ group, idx: i })
															setBurstJumpOpen(false)
														}}
														className={cn(
															"flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors cursor-pointer",
															active ? "bg-primary/15 text-primary font-medium" : "hover:bg-accent text-foreground"
														)}
													>
														<span
															className={cn(
																"w-6 font-mono text-[11px] tabular-nums",
																isClosing ? "font-semibold text-pink-300" : "opacity-75"
															)}
														>
															{isClosing ? `C${i + 1}` : pad(i + 1)}
														</span>
														<span className="flex-1 truncate">{c.items.length > 1 ? `${c.items.length} images` : lib?.filename ?? "Empty"}</span>
														{c.done && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
													</button>
												)
											})}
											{list.length === 0 && (
												<div className="py-3 text-center text-xs text-muted-foreground">No cards yet</div>
											)}
										</div>
										<div className="mt-1 space-y-0.5 border-t border-border/60 pt-1">
											<button
												type="button"
												onClick={() => {
													onSelectFrame(0)
													setBurstJumpOpen(false)
												}}
												className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
											>
												<span className="font-medium">Main Timeline</span>
												<span className="font-mono text-[11px] tabular-nums">{plan.frames.length}</span>
											</button>
											{isClosing ? (
												<button
													type="button"
													onClick={() => {
														onSelectFrame(BURST)
														setBurstJumpOpen(false)
													}}
													className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-sky-300 transition-colors hover:bg-accent cursor-pointer"
												>
													<Sparkles className="h-3 w-3 shrink-0" />
													<span className="flex-1 font-medium">Burst</span>
													<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
														{normalizedBurst.frames.length}
													</span>
												</button>
											) : (
												<button
													type="button"
													onClick={() => {
														onSelectFrame(CLOSING)
														setBurstJumpOpen(false)
													}}
													className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-pink-300 transition-colors hover:bg-accent cursor-pointer"
												>
													<Crown className="h-3 w-3 shrink-0" />
													<span className="flex-1 font-medium">Closing Stack</span>
													<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
														{normalizedBurst.closing.length}/{BURST_CLOSING_TARGET}
													</span>
												</button>
											)}
										</div>
									</PopoverContent>
								</Popover>

								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="ghost"
											size="icon-sm"
											disabled={curIdx < 0 || curIdx >= list.length - 1}
											onClick={() => curIdx >= 0 && curIdx < list.length - 1 && onSelectBurst({ group, idx: curIdx + 1 })}
											aria-label={isClosing ? "Next closing card" : "Next burst card"}
										>
											<ChevronRight className="h-4 w-4" />
										</Button>
									</TooltipTrigger>
									<TooltipContent>Next card (→)</TooltipContent>
								</Tooltip>

								<span className="ml-2 hidden text-xs text-muted-foreground tabular-nums md:inline">
									{isClosing
										? `${normalizedBurst.closing.length} / ${BURST_CLOSING_TARGET} closing`
										: `${normalizedBurst.frames.length} / ${BURST_MAIN_TARGET} burst`}
								</span>
							</div>
						)
					})()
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
								<div className="mt-1 space-y-0.5 border-t border-border/60 pt-1">
									<button
										type="button"
										onClick={() => {
											onOpenIntro()
											setJumpOpen(false)
											setJumpQuery("")
										}}
										className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-violet-300 transition-colors hover:bg-accent cursor-pointer"
									>
										<Sparkles className="h-3 w-3 shrink-0" />
										<span className="flex-1 font-medium">Intro Studio</span>
										<span className="font-mono text-[11px] text-muted-foreground tabular-nums">0.0s</span>
									</button>
									<button
										type="button"
										onClick={() => {
											onSelectFrame(BURST)
											setJumpOpen(false)
											setJumpQuery("")
										}}
										className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-sky-300 transition-colors hover:bg-accent cursor-pointer"
									>
										<Sparkles className="h-3 w-3 shrink-0" />
										<span className="flex-1 font-medium">Burst</span>
										<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
											{normalizedBurst.frames.length}
										</span>
									</button>
									<button
										type="button"
										onClick={() => {
											onSelectFrame(CLOSING)
											setJumpOpen(false)
											setJumpQuery("")
										}}
										className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-pink-300 transition-colors hover:bg-accent cursor-pointer"
									>
										<Crown className="h-3 w-3 shrink-0" />
										<span className="flex-1 font-medium">Closing Stack</span>
										<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
											{normalizedBurst.closing.length}/{BURST_CLOSING_TARGET}
										</span>
									</button>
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

				{/* Frame Date Picker (for multi-date frames & custom overlay date overrides) */}
				{!isBurst && frameObj && activeDateInfo && (
					<Popover>
						<PopoverTrigger asChild>
							<Button
								variant="ghost"
								size="sm"
								title={
									activeDateInfo.outOfOrder
										? formatOutlierReason(activeDateInfo)
										: activeDateInfo.isCustom
											? "Custom overlay date — click to change or reset"
											: activeDateInfo.hasMultipleDates
												? `Frame clips span ${activeDateInfo.itemDates.length} dates — click to pick overlay date`
												: "Overlay date — click to override"
								}
								className={cn(
									"shrink-0 border font-mono text-xs tabular-nums",
									activeDateInfo.outOfOrder
										? "border-amber-400/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 hover:text-amber-200"
										: activeDateInfo.isCustom
											? "border-sky-400/45 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 hover:text-sky-200"
											: "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
								)}
							>
								{activeDateInfo.outOfOrder ? <CalendarClock className="h-3.5 w-3.5" /> : <Calendar className="h-3.5 w-3.5" />}
								<span>{formatFullDate(activeDateInfo.dateKey, year)}</span>
								{activeDateInfo.hasMultipleDates && (
									<span className="rounded bg-white/10 px-1 py-0.2 text-[10px] font-semibold">
										{activeDateInfo.itemDates.length}
									</span>
								)}
							</Button>
						</PopoverTrigger>
						<PopoverContent align="start" className="w-72 space-y-3 p-3">
							<div className="flex items-center justify-between gap-2">
								<div>
									<div className="text-xs font-semibold text-foreground">Overlay & Scrubber Date</div>
									<div className="text-[11px] text-muted-foreground">
										{activeDateInfo.isCustom ? "Custom date override" : "Auto from first clip"}
									</div>
								</div>
								{activeDateInfo.isCustom && (
									<Button
										variant="ghost"
										size="sm"
										onClick={() => onSetFrameDate(frameIdx, undefined)}
										className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
									>
										<RotateCcw className="h-3 w-3" />
										Reset
									</Button>
								)}
							</div>

							{activeDateInfo.outOfOrder && (
								<div className="flex items-start gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 p-2 text-[11px] text-amber-200">
									<CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
									<span>{formatOutlierReason(activeDateInfo)}</span>
								</div>
							)}

							{activeDateInfo.itemDates.length > 0 && (
								<div className="space-y-1.5">
									<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										From items in this frame
									</div>
									<div className="flex flex-wrap gap-1.5">
										{activeDateInfo.itemDates.map(d => {
											const isActive = activeDateInfo.dateKey === d
											const isAuto = activeDateInfo.autoDateKey === d
											const fitsWindow =
												(!activeDateInfo.prevInOrder || d >= activeDateInfo.prevInOrder.dateKey) &&
												(!activeDateInfo.nextInOrder || d <= activeDateInfo.nextInOrder.dateKey)
											return (
												<button
													key={d}
													type="button"
													aria-pressed={isActive}
													onClick={() => onSetFrameDate(frameIdx, isAuto ? undefined : d)}
													title={
														isAuto
															? `${formatFullDate(d, year)} (first clip default)`
															: `${formatFullDate(d, year)}${activeDateInfo.outOfOrder && fitsWindow ? " — fits timeline order" : ""}`
													}
													className={cn(
														"pressable inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums cursor-pointer",
														isActive
															? "border-primary bg-primary/15 text-primary"
															: activeDateInfo.outOfOrder && fitsWindow
																? "border-emerald-400/45 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
																: "border-border bg-secondary/60 text-foreground hover:border-zinc-500"
													)}
												>
													<span>{formatShortDate(d)}</span>
													{isAuto && <span className="text-[9px] opacity-60">auto</span>}
													{!isActive && activeDateInfo.outOfOrder && fitsWindow && (
														<Check className="h-3 w-3 text-emerald-400" />
													)}
												</button>
											)
										})}
									</div>
								</div>
							)}

							<div className="space-y-1.5">
								<label htmlFor="frame-date-input" className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
									Custom date
								</label>
								<input
									id="frame-date-input"
									type="date"
									value={activeDateInfo.dateKey ?? ""}
									onChange={e => {
										const v = e.target.value
										if (!v) onSetFrameDate(frameIdx, undefined)
										else onSetFrameDate(frameIdx, v === activeDateInfo.autoDateKey ? undefined : v)
									}}
									className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground [color-scheme:dark] focus:border-primary focus:outline-none"
								/>
							</div>
						</PopoverContent>
					</Popover>
				)}

				{/* Done Checkmark Toggle (Main Timeline & Burst Studio) */}
				{((!isBurst && frameObj) || (isBurst && selectedBurstCard)) && (() => {
					const isDone = Boolean(isBurst ? selectedBurstCard?.done : frameObj?.done)
					const unit = isBurst ? "card" : "frame"
					return (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant="ghost"
									size="sm"
									aria-pressed={isDone}
									onClick={() => (isBurst ? toggleBurstCardDone() : onToggleDone(frameIdx))}
									className={cn(
										"shrink-0 border",
										isDone
											? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200"
											: "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
									)}
								>
									{isDone ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
									<span>{isDone ? "Done" : "Mark Done"}</span>
								</Button>
							</TooltipTrigger>
							<TooltipContent>{isDone ? `Unmark ${unit} as done (D)` : `Mark this ${unit} as done (D)`}</TooltipContent>
						</Tooltip>
					)
				})()}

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
							onClick={() =>
								onOpenWatchRewind(
									isClosing ? { startTime: OUTRO_BEATS[0] } : isBurst ? { startTime: RAPID_BEATS[0] } : { frameIdx }
								)
							}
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
									if (sectionItems.length > 0) setDeleteConfirmOpen(true)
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
							<div
								ref={railFlip.containerRef}
								onDragOver={e => {
									if (dragRailFrameIdx !== null) e.preventDefault()
								}}
								onDragLeave={e => {
									if (!e.currentTarget.contains(e.relatedTarget as Node)) setRailDropTarget(null)
								}}
								onDrop={e => {
									const railRaw = e.dataTransfer.getData("application/x-rewind-rail-frame")
									if (railRaw === "") return
									e.preventDefault()
									const active = railDropTarget
									setDragRailFrameIdx(null)
									setRailDropTarget(null)
									const fromIdx = Number(railRaw)
									if (!Number.isNaN(fromIdx) && active) {
										const insertIdx = active.side === "before" ? active.idx : active.idx + 1
										const toIdx = fromIdx < insertIdx ? insertIdx - 1 : insertIdx
										if (toIdx !== fromIdx && toIdx >= 0 && toIdx < plan.frames.length) {
											railFlip.capture(railFlipId(fromIdx), e)
											onReorderFrame(fromIdx, toIdx)
										}
									}
								}}
								className="flex-1 overflow-y-auto p-1.5 space-y-1"
							>
								{plan.frames.map((f, i) => {
									const active = i === frameIdx
									const conflict = railJudder[i]
									const showBefore = railDropTarget?.idx === i && railDropTarget.side === "before"
									const showAfter = railDropTarget?.idx === i && railDropTarget.side === "after"
									return (
										<button
											key={i}
											ref={active ? activeRailItemRef : undefined}
											data-flip-id={railFlipId(i)}
											type="button"
											draggable
											title={f.title || `Frame ${pad(i + 1)}`}
											onClick={() => onSelectFrame(i)}
											onDragStart={e => {
												railFlip.recordGrab(e)
												setDragRailFrameIdx(i)
												e.dataTransfer.setData("application/x-rewind-rail-frame", String(i))
												e.dataTransfer.effectAllowed = "move"
											}}
											onDragEnd={() => {
												setDragRailFrameIdx(null)
												setRailDropTarget(null)
											}}
											onDragOver={e => {
												e.preventDefault()
												e.stopPropagation()
												const rect = e.currentTarget.getBoundingClientRect()
												const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after"
												const insertIdx = side === "before" ? i : i + 1
												if (dragRailFrameIdx !== null && (insertIdx === dragRailFrameIdx || insertIdx === dragRailFrameIdx + 1)) {
													setRailDropTarget(prev => (prev === null ? prev : null))
													return
												}
												setRailDropTarget(prev => (prev?.idx === i && prev.side === side ? prev : { idx: i, side }))
											}}
											onDrop={e => {
												e.preventDefault()
												e.stopPropagation()
												const rect = e.currentTarget.getBoundingClientRect()
												const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after"
												const insertIdx = side === "before" ? i : i + 1
												const railRaw = e.dataTransfer.getData("application/x-rewind-rail-frame")
												setDragRailFrameIdx(null)
												setRailDropTarget(null)
												if (railRaw !== "") {
													const fromIdx = Number(railRaw)
													if (!Number.isNaN(fromIdx)) {
														const toIdx = fromIdx < insertIdx ? insertIdx - 1 : insertIdx
														if (toIdx !== fromIdx && toIdx >= 0 && toIdx < plan.frames.length) {
															railFlip.capture(railFlipId(fromIdx), e)
															onReorderFrame(fromIdx, toIdx)
														}
													}
													return
												}
												try {
													const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
													if (ids.length) onDropMediaIntoFrame(ids, i)
												} catch {}
											}}
											className={cn(
												"group relative flex w-full items-center gap-2 rounded-lg p-1.5 text-left transition-colors cursor-pointer",
												active ? "bg-primary/15 ring-1 ring-primary/50" : "hover:bg-accent/70",
												dragRailFrameIdx === i && "opacity-35"
											)}
										>
											{showBefore && (
												<div className="pointer-events-none absolute -top-[3px] inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
											)}
											{showAfter && (
												<div className="pointer-events-none absolute -bottom-[3px] inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
											)}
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
														{conflict && <AlertTriangle className="h-3 w-3 shrink-0 text-warning" />}
														{dateAnalysis.frames[i]?.outOfOrder && (
															<span title={formatOutlierReason(dateAnalysis.frames[i])} className="inline-flex">
																<CalendarClock className="h-3 w-3 shrink-0 text-amber-400" />
															</span>
														)}
													</span>
													<span
														className={cn(
															"font-mono text-[10px] tabular-nums",
															dateAnalysis.frames[i]?.outOfOrder
																? "font-semibold text-amber-300"
																: dateAnalysis.frames[i]?.isCustom
																	? "text-sky-300"
																	: "text-muted-foreground"
														)}
													>
														{formatShortDate(dateAnalysis.frames[i]?.dateKey) || f.items.length}
													</span>
												</div>
												<div className="truncate text-[11px] text-muted-foreground">{f.title || "Untitled"}</div>
											</div>
										</button>
									)
								})}
							</div>
							<div className="shrink-0 space-y-0.5 border-t border-border/60 p-1.5">
								<button
									type="button"
									onClick={() => onSelectFrame(BURST)}
									className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-medium text-sky-300 transition-colors hover:bg-accent cursor-pointer"
								>
									<span className="flex items-center gap-1.5">
										<Sparkles className="h-3 w-3" />
										<span>Burst</span>
									</span>
									<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
										{normalizedBurst.frames.length}
									</span>
								</button>
								<button
									type="button"
									onClick={() => onSelectFrame(CLOSING)}
									className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-medium text-pink-300 transition-colors hover:bg-accent cursor-pointer"
								>
									<span className="flex items-center gap-1.5">
										<Crown className="h-3 w-3" />
										<span>Closing Stack</span>
									</span>
									<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
										{normalizedBurst.closing.length}/{BURST_CLOSING_TARGET}
									</span>
								</button>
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

				{/* Burst Mode: unified 3-zone Studio (Left Rail | Inspector | Full-Height Stage) */}
				{isBurst ? (
					<BurstOrderView
						mode={isClosing ? "closing" : "main"}
						burst={normalizedBurst}
						year={year}
						mainFrameCount={plan.frames.length}
						byId={byId}
						placement={placement}
						backdropFrame={plan.frames[MAIN_BEATS.length - 1] ?? plan.frames.at(-1)}
						selection={burstSelection}
						onSelect={onSelectBurst}
						railOpen={railOpen}
						railWidth={railWidth}
						inspectorWidth={inspectorWidth}
						modalOverlayOpen={modalOverlayOpen}
						onRailWidthChange={onRailWidthChange}
						onInspectorWidthChange={onInspectorWidthChange}
						onJumpToMainTimeline={() => onSelectFrame(0)}
						onJumpToBurst={() => onSelectFrame(BURST)}
						onJumpToClosing={() => onSelectFrame(CLOSING)}
						onMutateBurst={onMutateBurst}
						onPlaceInBurst={onPlaceInBurst}
						onUnplace={ids => onUnplace(ids, isClosing ? "closing" : "burst")}
						onOpenViewer={itemId => onOpenViewer(itemId, isClosing ? CLOSING : BURST)}
						onToggleLibrary={onToggleLibrary}
					/>
				) : (
				/* Zone 2: Center-Left Resizable Inspector */
				<section
					style={{ width: inspectorWidth }}
					className="flex min-h-0 shrink-0 max-w-[52vw] min-w-[300px] flex-col bg-card/40"
				>
					<div className="flex flex-1 flex-col overflow-y-auto p-3.5">
						{/* Layout Picker */}
						{!isBurst && frameObj && layoutInfo && shownItems.length > 0 && (
							<LayoutPicker
								kind={layoutInfo.kind}
								groups={layoutInfo.groups}
								meta={`${shownItems.length} ${shownItems.length === 1 ? "clip" : "clips"}${
									layoutInfo.bubbles.length > 0
										? ` · ${layoutInfo.cellCount} + ${layoutInfo.bubbles.length}B`
										: ""
								}`}
								onSelect={kind => onSetLayout(frameIdx, kind)}
							/>
						)}

						{/* Over-capacity warning when >6 clips are in a frame */}
						<div className={cn("collapse-panel", hiddenCount > 0 ? "mt-4" : "mt-0")} data-open={hiddenCount > 0} aria-hidden={hiddenCount <= 0}>
							<div className="collapse-inner">
								<div
									role={hiddenCount > 0 ? "alert" : undefined}
									className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11px] text-foreground/90"
								>
									<AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
									<span>
										Showing <b>{capacity}</b> of <b>{shownItems.length}</b> clips in this layout. {Math.max(1, hiddenCount)}{" "}
										{hiddenCount === 1 ? "clip is" : "clips are"} hidden — reorder clips or remove extras.
									</span>
								</div>
							</div>
						</div>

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
									ref={clipsFlip.containerRef}
									onDragOver={e => {
										e.preventDefault()
										if (dragClipIdx === null) setClipDropEnd(prev => (prev ? prev : true))
									}}
									onDragLeave={e => {
										if (!e.currentTarget.contains(e.relatedTarget as Node)) {
											setClipDropTarget(null)
											setClipDropEnd(false)
										}
									}}
									onDrop={e => {
										const insertIdx = clipDropTarget
											? clipDropTarget.side === "before"
												? clipDropTarget.idx
												: clipDropTarget.idx + 1
											: undefined
										handleClipDrop(e, insertIdx)
									}}
									className={cn(
										"space-y-1.5 rounded-lg transition-colors",
										shownItems.length === 0 && "border border-dashed border-border p-6 text-center",
										clipDropEnd && "ring-1 ring-primary/60 bg-primary/5"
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
										const selected = selectedSlot === idx
										const isHidden = idx >= capacity
										const role = layoutInfo ? slotRole(layoutInfo.kind, idx) : String(idx + 1)
										const clip = timing.clips.find(c => c.slotIdx === idx)
										const itemPlace = placement.get(x.id)
										const inBurst = Boolean(itemPlace?.inBurst)
										const inClosing = Boolean(itemPlace?.inClosing)
										const inClosingOnly = inClosing && !inBurst
										const inBurstOrClosing = inBurst || inClosing
										return (
											<div
												key={x.id}
												data-flip-id={x.id}
												draggable
												onDragStart={e => handleClipDragStart(e, idx, x.id)}
												onDragEnd={clearClipDrag}
												onDragOver={e => {
													e.preventDefault()
													e.stopPropagation()
													const rect = e.currentTarget.getBoundingClientRect()
													const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after"
													const insertIdx = side === "before" ? idx : idx + 1
													setClipDropEnd(prev => (prev ? false : prev))
													if (dragClipIdx !== null && (insertIdx === dragClipIdx || insertIdx === dragClipIdx + 1)) {
														setClipDropTarget(prev => (prev === null ? prev : null))
														return
													}
													setClipDropTarget(prev => (prev?.idx === idx && prev.side === side ? prev : { idx, side }))
												}}
												onDrop={e => {
													e.stopPropagation()
													const rect = e.currentTarget.getBoundingClientRect()
													const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after"
													handleClipDrop(e, side === "before" ? idx : idx + 1)
												}}
												onDoubleClick={() => onOpenViewer(x.id, frameKey)}
												className={cn(
													"group relative flex items-center gap-1.5 rounded-lg border p-1.5 transition-colors",
													selected
														? "border-primary/70 bg-primary/10"
														: "border-border/70 bg-background/70 hover:border-zinc-600 hover:bg-accent/40",
													isHidden && "opacity-60",
													dragClipIdx === idx && "opacity-40"
												)}
											>
												{clipDropTarget?.idx === idx && clipDropTarget.side === "before" && (
													<div className="pointer-events-none absolute -top-1 inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
												)}
												{clipDropTarget?.idx === idx && clipDropTarget.side === "after" && (
													<div className="pointer-events-none absolute -bottom-1 inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
												)}
												<GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground cursor-grab" />

												<button
													type="button"
													data-clip-row={x.id}
													aria-pressed={selected}
													onClick={() => setSelectedSlot(idx)}
													onKeyDown={e => {
														if (e.altKey && e.key === "ArrowUp" && idx > 0) {
															e.preventDefault()
															clipsFlip.capture(x.id)
															onReorderClip(frameKey, idx, idx - 1)
															setSelectedSlot(idx - 1)
															setLiveAnnouncement(`Moved ${m.filename} to position ${idx}`)
														} else if (e.altKey && e.key === "ArrowDown" && idx < shownItems.length - 1) {
															e.preventDefault()
															clipsFlip.capture(x.id)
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
																<span className="rounded border border-warning/40 bg-warning/15 text-warning px-1 py-0.5 text-[9px] font-semibold leading-none">
																	Hidden
																</span>
															)}
															{x.trim && !(m.kind === "live" && x.still) && (
																<span className="inline-flex items-center gap-0.5 rounded border px-1 py-0.5 font-mono text-[9px] leading-none border-zinc-700 bg-zinc-800/80 text-zinc-200">
																	<Scissors className="h-2.5 w-2.5" />
																	{(x.trim.end - x.trim.start).toFixed(2)}s
																</span>
															)}
															{clip && clip.finalBeatSpeed > 1.01 && (
																<span
																	title={clip.cadence && !clip.cadence.clean ? "Stutters at this trim length" : undefined}
																	className={cn(
																		"inline-flex items-center gap-0.5 rounded border px-1 py-0.5 font-mono text-[9px] leading-none",
																		clip.cadence && !clip.cadence.clean ? "border-warning/40 bg-warning/15 text-warning" : "border-zinc-700 bg-zinc-800/80 text-zinc-200"
																	)}
																>
																	<Gauge className="h-2.5 w-2.5" />
																	{round2(clip.finalBeatSpeed)}×
																</span>
															)}
															{clip?.cadence?.interpolated && (
																<span
																	title="AI interpolated to fill the beat"
																	className="inline-flex items-center gap-0.5 rounded border px-1 py-0.5 font-mono text-[9px] leading-none border-violet-400/35 bg-violet-500/15 text-violet-300"
																>
																	<Sparkles className="h-2.5 w-2.5" />
																	AI
																</span>
															)}
															{x.zoom && x.zoom > 1 && (
																<span className="inline-flex items-center gap-0.5 rounded border px-1 py-0.5 font-mono text-[9px] leading-none border-zinc-700 bg-zinc-800/80 text-zinc-200">
																	<ZoomIn className="h-2.5 w-2.5" />
																	{Math.round(x.zoom * 100)}%
																</span>
															)}
															{x.exposure && Math.abs(x.exposure) > 0.005 && (
																<span className="inline-flex items-center gap-0.5 rounded border px-1 py-0.5 font-mono text-[9px] leading-none border-zinc-700 bg-zinc-800/80 text-zinc-200">
																	<SunMedium className="h-2.5 w-2.5" />
																	{formatExposure(x.exposure)}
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
																			clipsFlip.capture(x.id)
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
																			clipsFlip.capture(x.id)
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
													{layoutInfo && bubbleIndexForSlot(layoutInfo.kind, idx) >= 0 && (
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
																aria-pressed={inBurstOrClosing}
																onClick={e => {
																	e.stopPropagation()
																	if (inClosingOnly) onUnplace([x.id], "closing")
																	else if (inBurst) onUnplace([x.id], "burst")
																	else onDropMediaIntoFrame([x.id], BURST)
																}}
																aria-label={
																	inClosingOnly
																		? "Remove from Closing Stack"
																		: inBurst
																			? "Remove from Burst"
																			: "Also add to Burst"
																}
																className={cn(
																	inClosingOnly
																		? "bg-pink-500/15 text-pink-400 hover:bg-pink-500/25 hover:text-pink-300"
																		: inBurst && "bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 hover:text-sky-300"
																)}
															>
																{inClosingOnly ? <Crown className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
															</Button>
														</TooltipTrigger>
														<TooltipContent>
															{inClosingOnly
																? "Also in Closing Stack — click to remove from Closing Stack"
																: inBurst
																	? "Also in Burst — click to remove from Burst"
																	: "Also add to Burst"}
														</TooltipContent>
													</Tooltip>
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
																	onUnplace([x.id], "main")
																}}
																aria-label="Remove from frame"
																className="hover:text-destructive"
															>
																<X className="h-3.5 w-3.5" />
															</Button>
														</TooltipTrigger>
														<TooltipContent>
															{inBurst && inClosing
																? "Remove from frame (stays in Burst & Closing Stack)"
																: inClosing
																	? "Remove from frame (stays in Closing Stack)"
																	: inBurst
																		? "Remove from frame (stays in Burst)"
																		: "Remove from frame (back to unplaced)"}
														</TooltipContent>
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
												{layoutInfo ? slotRole(layoutInfo.kind, selectedSlot, "#") : `#${selectedSlot + 1}`}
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
									const fullDur = selectedLib.duration ?? 1
									const trim = liveTrim ?? selectedEntry.trim
									const trimStart = trim?.start ?? 0
									const clipLen = Math.max(0.1, (trim?.end ?? fullDur) - trimStart)
									const bw = currentBeatWindow
									const showSpeed = isMoving && bw.inTarget
									const { finalBeatSpeed: speed, cadence } = clipBeatTiming(selectedLib, trim, bw, selectedEntry.interpolate)
									const judders = Boolean(cadence && !cadence.clean)
									// Trims from this start whose images spread evenly over the beat; each one's speed is its length / beat.
									const evens = showSpeed ? evenTrims(selectedLib, trimStart, bw) : []

									return (
										<div className="panel-enter mt-3 border-t border-border/70 pt-3">
											<InlineTrimBar
												item={selectedLib}
												entry={selectedEntry}
												videoEl={activeStageVideo}
												interpDuration={stageInterp?.get(selectedLib.id)?.duration}
												title={selectedLib.kind === "live" ? "Live Trim" : "Trim"}
												compact
												enableShortcuts={!effectiveModalOpen}
												playing={playing}
												disableAutoLoop={activeBeatMode}
												evenLengths={evens.map(t => t.length)}
												onDragRange={setLiveTrim}
												onTogglePlay={() => setPlaying(p => !p)}
												onPause={() => setPlaying(false)}
												onSetTrim={trim => onSetTrim(selectedLib.id, trim)}
												onSetStill={still => onSetStill(selectedLib.id, still)}
											/>

											{/* Speed: only speeds that play evenly at 60fps; picking one moves the end handle */}
											<div className={cn("collapse-panel", showSpeed ? "mt-3" : "mt-0")} data-open={showSpeed} aria-hidden={!showSpeed}>
												<div className="collapse-inner">
													<div className="space-y-2 border-t border-border/50 pt-3">
														<div className="flex min-h-5 items-center justify-between gap-2">
															<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
																<Gauge className="h-3.5 w-3.5 text-muted-foreground" />
																Speed
															</span>
															<span
																className={cn(
																	"inline-flex items-center gap-1 font-mono text-[11px] tabular-nums transition-colors duration-150",
																	judders ? "text-warning" : cadence?.interpolated ? "text-violet-300" : "text-muted-foreground"
																)}
															>
																{judders ? (
																	<AlertTriangle className="h-3 w-3" />
																) : cadence?.interpolated ? (
																	<Sparkles className="h-3 w-3 text-violet-400" />
																) : (
																	<Check className="h-3 w-3 text-emerald-400" />
																)}
																{Number(speed.toFixed(1))}× · {describeCadence(cadence)}
															</span>
														</div>

														{evens.length > 0 && (
															<div className="flex flex-wrap gap-1">
																{/* A juddering trim sits between the even speeds, so it shows which way to trim */}
																{[...evens.map(t => ({ ...t, current: false })), ...(judders ? [{ images: cadence?.images ?? 0, length: clipLen, current: true }] : [])]
																	.sort((a, b) => a.length - b.length)
																	.map(({ images, length, current }) => {
																		if (current) {
																			return (
																				<span
																					key="current"
																					aria-current="true"
																					title="Current trim: stutters"
																					className="inline-flex items-baseline gap-1 rounded-md border border-dashed border-warning/60 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] text-warning tabular-nums"
																				>
																					{Number(speed.toFixed(1))}×
																					<span className="opacity-70">{images} img</span>
																				</span>
																			)
																		}
																		const active = !judders && images === cadence?.images
																		return (
																			<button
																				key={images}
																				title={`${length.toFixed(2)}s trim`}
																				type="button"
																				aria-pressed={active}
																				onClick={() => {
																					const t = trimToDuration(trimStart, fullDur, length)
																					onSetTrim(selectedLib.id, t.start <= 0.05 && t.end >= fullDur - 0.05 ? undefined : t)
																				}}
																				className={cn(
																					"pressable inline-flex items-baseline gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums cursor-pointer",
																					active
																						? "border-emerald-400/45 bg-emerald-500/15 text-emerald-300"
																						: "border-border bg-card text-muted-foreground hover:border-zinc-500 hover:text-foreground"
																				)}
																			>
																				{Number((length / bw.duration).toFixed(1))}×
																				<span className="opacity-60">{images} img</span>
																			</button>
																		)
																	})}
															</div>
														)}

														{canInterpolate(cadence) && (
															<div className="flex items-center justify-between gap-2">
																<button
																	type="button"
																	aria-pressed={Boolean(cadence?.interpolated)}
																	title={`Fill all ${cadence?.beatFrames} video frames with AI in-betweens (F)`}
																	onClick={() => onSetInterpolate(selectedLib.id, !cadence?.interpolated)}
																	className={cn(
																		"pressable inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer",
																		cadence?.interpolated
																			? "border-violet-400/45 bg-violet-500/15 text-violet-300"
																			: "border-border bg-card text-muted-foreground hover:border-zinc-500 hover:text-foreground"
																	)}
																>
																	<Sparkles className="h-3 w-3" />
																	Interpolate
																</button>
																{(() => {
																	const preview = cadence?.interpolated ? interpPreviews[interpKey(selectedEntry, selectedLib, cadence.beatFrames)] : undefined
																	if (!cadence?.interpolated || liveTrim) {
																		return (
																			<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
																				{cadence?.images} → {cadence?.beatFrames} images
																			</span>
																		)
																	}
																	if (preview?.error) {
																		return (
																			<span title={preview.error} className="inline-flex items-center gap-1 font-mono text-[10px] text-warning">
																				<AlertTriangle className="h-3 w-3" />
																				Preview failed
																			</span>
																		)
																	}
																	if (!preview?.src) {
																		return (
																			<span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
																				<Loader2 className="h-3 w-3 animate-spin" />
																				Rendering…
																			</span>
																		)
																	}
																	return (
																		<div className="inline-flex rounded-md border border-border bg-card p-0.5">
																			{[
																				{ label: "AI", original: false },
																				{ label: "Original", original: true }
																			].map(o => (
																				<button
																					key={o.label}
																					type="button"
																					aria-pressed={showOriginal === o.original}
																					onClick={() => setShowOriginal(o.original)}
																					className={cn(
																						"pressable rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer",
																						showOriginal === o.original ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
																					)}
																				>
																					{o.label}
																				</button>
																			))}
																		</div>
																	)
																})()}
															</div>
														)}

														<p className="font-mono text-[10px] text-muted-foreground tabular-nums">
															Beat {bw.duration.toFixed(2)}s = {Math.round(bw.duration * 60)} video frames · Trim {clipLen.toFixed(2)}s · Clip{" "}
															{selectedLib.fps ?? "?"} fps
														</p>
													</div>
												</div>
											</div>
										</div>
									)
								})()}

								{/* Exposure — available for both videos and photos */}
								{(() => {
									const exposure = selectedEntry.exposure ?? 0
									const exposureModified = Math.abs(exposure) > 0.005
									return (
										<div className="mt-3 space-y-2 border-t border-border/70 pt-3">
											<div className="flex min-h-5 items-center justify-between gap-2">
												<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
													<SunMedium className="h-3.5 w-3.5 text-muted-foreground" />
													Exposure
												</span>
												<div className="flex items-center gap-1.5">
													<button
														type="button"
														disabled={!exposureModified}
														tabIndex={exposureModified ? 0 : -1}
														aria-hidden={!exposureModified}
														onClick={() => onUpdateExposure(frameIdx, selectedSlot, undefined)}
														title="Reset exposure"
														className={cn(
															"inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-opacity duration-150 hover:bg-accent hover:text-foreground cursor-pointer",
															exposureModified ? "opacity-100" : "pointer-events-none opacity-0"
														)}
													>
														<RotateCcw className="h-2.5 w-2.5" />
														Reset
													</button>
													<span className="font-mono text-[11px] text-foreground tabular-nums">
														{formatExposure(exposure)}
													</span>
												</div>
											</div>
											<Slider
												centered
												aria-label="Clip exposure"
												min={-2}
												max={2}
												step={0.05}
												value={[exposure]}
												onValueChange={([v]) => {
													const skip = sliderDraggingRef.current
													sliderDraggingRef.current = true
													const next = Math.abs(v) < 0.025 ? undefined : round2(v)
													onUpdateExposure(frameIdx, selectedSlot, next, skip)
												}}
												onValueCommit={() => {
													sliderDraggingRef.current = false
												}}
											/>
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
								value={frameObj?.notes ?? ""}
								onChange={e => onUpdateText(frameKey, "notes", e.target.value)}
								placeholder={
									isBurst
										? "Notes for later: pace, beat, which shots lead…"
										: "Notes for later: layout idea, mood, which moment matters, captions…"
								}
								className="w-full resize-y rounded-lg border border-border bg-background/80 px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
							/>
						</div>

						{/* Nearby Photos from Apple Photos & Library (Main Timeline only) */}
						{!isBurst && frameObj && (
							<NearbyPhotosPanel
								frameIdx={frameIdx}
								frame={frameObj}
								frames={plan.frames}
								selectedSlot={selectedSlot}
								selectedSlotLabel={
									selectedEntry && layoutInfo ? slotRole(layoutInfo.kind, selectedSlot, "#") : null
								}
								layoutKind={layoutInfo?.kind ?? "full"}
								libraryItems={items}
								byId={byId}
								placement={placement}
								excludedIds={excludedIds}
								onAddToFrame={id => onDropMediaIntoFrame([id], frameKey)}
								onReplaceSlot={(slotIdx, id) => onReplaceSlot(frameIdx, slotIdx, id)}
								onSelectSlot={setSelectedSlot}
								onImportItem={onImportItem}
								onPreviewOpenChange={setNearbyPreviewOpen}
							/>
						)}
					</div>
				</section>
				)}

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
												</>
											) : (
												<span className="relative text-warning">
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
											frameIdx={frameIdx}
											bubblePanMode={bubblePanMode}
											selectedSlot={selectedSlot}
											onSelectSlot={setSelectedSlot}
											onUpdateFocus={(slotIdx, focus) => onUpdateFocus(frameIdx, slotIdx, focus)}
											onUpdateBubble={(bi, b, k, all, skip) => onUpdateBubble(frameIdx, bi, b, k, all, skip)}
											onOpenViewer={id => onOpenViewer(id, frameKey)}
											interpolated={stageInterp}
										/>
										{showRewindChrome && (
											<LiquidGlassChrome
												frames={plan.frames}
												activeIndex={frameIdx}
												byId={byId}
												canvasWidth={fittedCanvasWidth}
												year={year}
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
						This frame has {sectionItems.length} {sectionItems.length === 1 ? "clip" : "clips"}. Deleting it will move{" "}
						{sectionItems.length === 1 ? "it" : "them"} back to Unplaced in your library. You can undo this with ⌘Z.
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
