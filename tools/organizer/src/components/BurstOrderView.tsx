import {
	AlignCenterHorizontal,
	ArrowDown,
	ArrowLeftRight,
	ArrowUp,
	CheckCircle2,
	ChevronDown,
	CircleDot,
	Crown,
	Film,
	GripVertical,
	Hand,
	Image,
	ImagePlus,
	MapPin,
	Maximize2,
	Move,
	Music,
	RotateCcw,
	Sparkles,
	Split,
	Square,
	SunMedium,
	Trash2,
	X,
	ZoomIn
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
	BURST_ASPECT,
	CLOSING_ASPECT,
	BURST_CLOSING_TARGET,
	BURST_MAIN_TARGET,
	burstCardAsFrame,
	burstStillUrl,
	CLOSING_POSES
} from "@/lib/burst"
import { bubbleIndexForSlot, defaultBubbles, isBubbleLayout, resolveLayout, slotRole } from "@/lib/layouts"
import { OUTRO_BEATS, RAPID_BEATS } from "@/lib/rewindTiming"
import type { BurstCard, BurstPatternId, BurstPlacement, Frame, ItemPlacement, LibraryItem, NormalizedBurst } from "@/lib/types"
import { useFlipSort } from "@/lib/useFlipSort"
import { cn, formatExposure, pad, round2 } from "@/lib/utils"
import { BurstPatternPanel, type BurstSelection, BurstStageCanvas } from "./BurstStagePreview"
import { clampBubble, FrameCanvas } from "./FrameCanvas"
import { LayoutPicker } from "./LayoutPicker"
import { MediaBadge } from "./MediaBadge"
import { ResizeHandle } from "./ResizeHandle"
import { StillFramePicker } from "./StillFramePicker"

interface BurstOrderViewProps {
	mode: "main" | "closing"
	burst: NormalizedBurst
	year: string
	mainFrameCount: number
	byId: Map<string, LibraryItem>
	placement: Map<string, ItemPlacement>
	backdropFrame?: Frame
	selection: BurstSelection | null
	onSelect: (sel: BurstSelection | null) => void
	railOpen: boolean
	railWidth: number
	inspectorWidth: number
	modalOverlayOpen: boolean
	onRailWidthChange: (w: number) => void
	onInspectorWidthChange: (w: number) => void
	onPlayBurst: (startTime: number) => void
	onJumpToMainTimeline: () => void
	onJumpToBurst: () => void
	onJumpToClosing: () => void
	onMutateBurst: (fn: (burst: NormalizedBurst) => void, skipHistory?: boolean) => void
	onPlaceInBurst: (ids: string[], target: { group: "main" | "closing"; mode: "insert" | "pair"; idx?: number }) => void
	onUnplace: (ids: string[]) => void
	onOpenViewer: (itemId: string) => void
	onToggleLibrary: () => void
}

type StageMode = "card" | "stage"
type DragCardPayload = { group: "main" | "closing"; idx: number }
type DropHint = { group: "main" | "closing"; idx: number; mode: "before" | "after" | "pair" }

export function BurstOrderView({
	mode,
	burst,
	year,
	mainFrameCount,
	byId,
	placement,
	backdropFrame,
	selection,
	onSelect,
	railOpen,
	railWidth,
	inspectorWidth,
	modalOverlayOpen,
	onRailWidthChange,
	onInspectorWidthChange,
	onPlayBurst,
	onJumpToMainTimeline,
	onJumpToBurst,
	onJumpToClosing,
	onMutateBurst,
	onPlaceInBurst,
	onUnplace,
	onOpenViewer,
	onToggleLibrary
}: BurstOrderViewProps) {
	const [stageMode, setStageMode] = useState<StageMode>("card")
	const [selectedSlot, setSelectedSlot] = useState(0)
	const [clipsCollapsed, setClipsCollapsed] = useState(false)
	const [bubblePanMode, setBubblePanMode] = useState(false)
	const [scrubVideoEl, setScrubVideoEl] = useState<HTMLVideoElement | null>(null)
	const [cardStageSize, setCardStageSize] = useState({ w: 0, h: 0 })

	const [dragCard, setDragCard] = useState<DragCardPayload | null>(null)
	const [dropHint, setDropHint] = useState<DropHint | null>(null)
	const [dropZoneGroup, setDropZoneGroup] = useState<"main" | "closing" | null>(null)
	const [dragImageIdx, setDragImageIdx] = useState<number | null>(null)
	const [imageDropTarget, setImageDropTarget] = useState<{ idx: number; side: "before" | "after" } | null>(null)
	const [dropIntoCardPanel, setDropIntoCardPanel] = useState(false)
	const [liveAnnouncement, setLiveAnnouncement] = useState("")

	const activeRailItemRef = useRef<HTMLDivElement>(null)
	const cardStageWrapRef = useRef<HTMLDivElement>(null)
	const sliderDraggingRef = useRef(false)
	const lastBubbleRef = useRef<{ idx: number; bubble: { x: number; y: number; size: number }; kind: string; all: { x: number; y: number; size: number }[] } | null>(null)

	// Measure Zone 3 card stage so the 3:4 card canvas fits full height cleanly (matching FrameEditor's #studio-canvas)
	useEffect(() => {
		const el = cardStageWrapRef.current
		if (!el || stageMode !== "card") return
		const update = () => {
			const r = el.getBoundingClientRect()
			setCardStageSize({ w: r.width, h: r.height })
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		return () => ro.disconnect()
	}, [stageMode])

	useEffect(() => {
		activeRailItemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
	}, [selection?.group, selection?.idx, railOpen])

	const selectedList = selection ? (selection.group === "main" ? burst.frames : burst.closing) : []
	const selectedCard: BurstCard | null = selection ? (selectedList[selection.idx] ?? null) : null
	const selectedCardItems = selectedCard ? selectedCard.items.filter(x => byId.has(x.id)) : []

	const railFlip = useFlipSort(burst)
	const imagesFlip = useFlipSort(selectedCardItems)
	const cardFlipId = (card: BurstCard, group: "main" | "closing", idx: number) =>
		card.items.length ? `b:${card.items.map(x => x.id).join("+")}` : `b-empty:${group}:${idx}`

	useEffect(() => {
		setSelectedSlot(0)
		setBubblePanMode(false)
		setScrubVideoEl(null)
	}, [selection?.group, selection?.idx])

	useEffect(() => {
		if (selectedCardItems.length === 0) setSelectedSlot(0)
		else if (selectedSlot >= selectedCardItems.length) setSelectedSlot(selectedCardItems.length - 1)
	}, [selectedCardItems.length, selectedSlot])

	// Left / Right arrow keys step across cards in the active section (Burst or Closing Stack)
	useEffect(() => {
		if (modalOverlayOpen) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true'], [role='slider'], [role='separator'], [role='menu'], [role='listbox']")) return
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return

			const list = mode === "closing" ? burst.closing : burst.frames
			if (!list.length) return
			const curIdx = selection?.group === mode ? selection.idx : -1
			if (e.key === "ArrowLeft" && curIdx > 0) {
				e.preventDefault()
				onSelect({ group: mode, idx: curIdx - 1 })
			} else if (e.key === "ArrowRight" && curIdx >= 0 && curIdx < list.length - 1) {
				e.preventDefault()
				onSelect({ group: mode, idx: curIdx + 1 })
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [modalOverlayOpen, mode, burst.frames.length, burst.closing.length, selection, onSelect])

	const clearDrag = () => {
		setDragCard(null)
		setDropHint(null)
		setDropZoneGroup(null)
	}

	const clearImageDrag = () => {
		setDragImageIdx(null)
		setImageDropTarget(null)
		setDropIntoCardPanel(false)
	}

	const reorderCardImage = (fromIdx: number, insertIdx: number, dropEvent?: React.DragEvent) => {
		const toIdx = fromIdx < insertIdx ? insertIdx - 1 : insertIdx
		if (fromIdx === toIdx || toIdx < 0 || toIdx >= selectedCardItems.length) return
		imagesFlip.capture(selectedCardItems[fromIdx]?.id, dropEvent)
		updateSelectedCard(card => {
			if (fromIdx < 0 || fromIdx >= card.items.length || toIdx < 0 || toIdx >= card.items.length) return
			const [moved] = card.items.splice(fromIdx, 1)
			card.items.splice(toIdx, 0, moved)
		})
		setSelectedSlot(toIdx)
	}

	const getDropMode = (e: React.DragEvent, el: HTMLElement, axis: "x" | "y", isCardReorder: boolean): "before" | "after" | "pair" => {
		const rect = el.getBoundingClientRect()
		const frac = axis === "y"
			? (e.clientY - rect.top) / Math.max(1, rect.height)
			: (e.clientX - rect.left) / Math.max(1, rect.width)
		if (isCardReorder) return frac < 0.5 ? "before" : "after"
		if (frac < 0.25) return "before"
		if (frac > 0.75) return "after"
		return "pair"
	}

	const moveCard = (from: DragCardPayload, toGroup: "main" | "closing", insertIdx: number, dropEvent?: React.DragEvent) => {
		let finalIdx = insertIdx
		const srcCard = (from.group === "main" ? burst.frames : burst.closing)[from.idx]
		if (srcCard) railFlip.capture(cardFlipId(srcCard, from.group, from.idx), dropEvent)
		onMutateBurst(draft => {
			const src = from.group === "main" ? draft.frames : draft.closing
			const dst = toGroup === "main" ? draft.frames : draft.closing
			if (from.idx < 0 || from.idx >= src.length) return
			if (from.group === toGroup) {
				const targetIdx = from.idx < insertIdx ? insertIdx - 1 : insertIdx
				if (targetIdx === from.idx || targetIdx < 0 || targetIdx >= src.length) return
				const [moved] = src.splice(from.idx, 1)
				src.splice(targetIdx, 0, moved)
				finalIdx = targetIdx
				return
			}
			const [moved] = src.splice(from.idx, 1)
			if (toGroup === "closing") delete moved.placement
			const clampedIdx = Math.max(0, Math.min(dst.length, insertIdx))
			dst.splice(clampedIdx, 0, moved)
			finalIdx = clampedIdx
		})
		onSelect({ group: toGroup, idx: finalIdx })
		if (from.group !== toGroup) {
			if (toGroup === "closing") onJumpToClosing()
			else onJumpToBurst()
		}
		setLiveAnnouncement(`Moved card to ${toGroup === "closing" ? `Closing C${finalIdx + 1}` : `Burst #${finalIdx + 1}`}`)
	}

	const nudgeCard = (group: "main" | "closing", idx: number, delta: -1 | 1) => {
		const list = group === "main" ? burst.frames : burst.closing
		const nextIdx = idx + delta
		if (nextIdx < 0 || nextIdx >= list.length) return
		const movedCard = list[idx]
		if (movedCard) railFlip.capture(cardFlipId(movedCard, group, idx))
		onMutateBurst(draft => {
			const arr = group === "main" ? draft.frames : draft.closing
			const [moved] = arr.splice(idx, 1)
			arr.splice(nextIdx, 0, moved)
		})
		onSelect({ group, idx: nextIdx })
		setLiveAnnouncement(`Moved card to position ${nextIdx + 1}`)
	}

	const splitSlotOut = (group: "main" | "closing", cardIdx: number, slotIdx: number) => {
		onMutateBurst(draft => {
			const arr = group === "main" ? draft.frames : draft.closing
			const card = arr[cardIdx]
			if (!card || card.items.length <= 1 || slotIdx < 0 || slotIdx >= card.items.length) return
			const [removed] = card.items.splice(slotIdx, 1)
			delete card.done
			if (card.items.length === 1) delete card.layout
			arr.splice(cardIdx + 1, 0, { items: [removed] })
		})
		setSelectedSlot(0)
	}

	const updateSelectedCard = (fn: (card: BurstCard) => void, skipHistory = false) => {
		if (!selection) return
		const { group, idx } = selection
		onMutateBurst(draft => {
			const arr = group === "main" ? draft.frames : draft.closing
			const card = arr[idx]
			if (!card) return
			const { done: _b, ...beforeRest } = card
			const before = JSON.stringify(beforeRest)
			fn(card)
			if (card.done) {
				const { done: _a, ...afterRest } = card
				if (JSON.stringify(afterRest) !== before) delete card.done
			}
		}, skipHistory)
	}

	const handleCardDragStart = (e: React.DragEvent<HTMLElement>, group: "main" | "closing", idx: number, card: BurstCard) => {
		railFlip.recordGrab(e)
		setDragCard({ group, idx })
		onSelect({ group, idx })
		e.dataTransfer.setData("application/x-rewind-burst-card", JSON.stringify({ group, idx }))
		e.dataTransfer.setData("application/x-rewind-slot", String(idx))
		e.dataTransfer.setData("text/plain", JSON.stringify(card.items.map(x => x.id)))
		e.dataTransfer.effectAllowed = "move"
	}

	const handleCardDragOver = (e: React.DragEvent, group: "main" | "closing", idx: number, axis: "x" | "y") => {
		e.preventDefault()
		e.stopPropagation()
		const isCardReorder = dragCard !== null || e.dataTransfer.types.includes("application/x-rewind-burst-card")
		const mode = getDropMode(e, e.currentTarget as HTMLElement, axis, isCardReorder)
		setDropZoneGroup(prev => (prev === null ? prev : null))
		if (dragCard && dragCard.group === group) {
			const insertIdx = mode === "before" ? idx : idx + 1
			if (insertIdx === dragCard.idx || insertIdx === dragCard.idx + 1) {
				setDropHint(prev => (prev === null ? prev : null))
				return
			}
		}
		setDropHint(prev => (prev?.group === group && prev.idx === idx && prev.mode === mode ? prev : { group, idx, mode }))
	}

	const handleCardDrop = (e: React.DragEvent, group: "main" | "closing", idx: number, axis: "x" | "y") => {
		e.preventDefault()
		e.stopPropagation()
		const rawCard = e.dataTransfer.getData("application/x-rewind-burst-card")
		const isCardReorder = rawCard !== ""
		const mode = getDropMode(e, e.currentTarget as HTMLElement, axis, isCardReorder)
		clearDrag()

		if (isCardReorder) {
			try {
				const from = JSON.parse(rawCard) as DragCardPayload
				const insertIdx = mode === "before" ? idx : idx + 1
				moveCard(from, group, insertIdx, e)
			} catch {}
			return
		}

		try {
			const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
			if (!ids.length) return
			if (mode === "pair") {
				onPlaceInBurst(ids, { group, mode: "pair", idx })
				onSelect({ group, idx })
			} else {
				const insertIdx = mode === "before" ? idx : idx + 1
				onPlaceInBurst(ids, { group, mode: "insert", idx: insertIdx })
				onSelect({ group, idx: insertIdx })
			}
		} catch {}
	}

	const handleSectionDrop = (e: React.DragEvent, group: "main" | "closing") => {
		e.preventDefault()
		const rawCard = e.dataTransfer.getData("application/x-rewind-burst-card")
		const activeHint = dropHint?.group === group ? dropHint : null
		clearDrag()
		const dstLen = group === "main" ? burst.frames.length : burst.closing.length
		const insertIdx = activeHint ? (activeHint.mode === "before" ? activeHint.idx : activeHint.idx + 1) : dstLen

		if (rawCard !== "") {
			try {
				const from = JSON.parse(rawCard) as DragCardPayload
				moveCard(from, group, insertIdx, e)
			} catch {}
			return
		}

		try {
			const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
			if (ids.length) {
				if (activeHint?.mode === "pair") {
					onPlaceInBurst(ids, { group, mode: "pair", idx: activeHint.idx })
					onSelect({ group, idx: activeHint.idx })
				} else {
					onPlaceInBurst(ids, { group, mode: "insert", idx: insertIdx })
					onSelect({ group, idx: insertIdx })
				}
			}
		} catch {}
	}

	// Selected card derived values for Inspector & Card Stage
	const selectedAsFrame = selectedCard ? burstCardAsFrame(selectedCard) : null
	const cardLayout = selectedAsFrame ? resolveLayout(selectedAsFrame, byId) : null
	const activeEntry = selectedCardItems[selectedSlot] ?? null
	const activeLib = activeEntry ? (byId.get(activeEntry.id) ?? null) : null
	const selectedBubbleIdx = cardLayout ? bubbleIndexForSlot(cardLayout.kind, selectedSlot) : -1
	const selectedBubble = selectedBubbleIdx >= 0 && cardLayout ? (cardLayout.bubbles[selectedBubbleIdx] ?? null) : null
	if (selectedBubble && cardLayout) {
		lastBubbleRef.current = { idx: selectedBubbleIdx, bubble: selectedBubble, kind: cardLayout.kind, all: cardLayout.bubbles }
	}
	const displayBubble =
		selectedBubble && cardLayout
			? { idx: selectedBubbleIdx, bubble: selectedBubble, kind: cardLayout.kind, all: cardLayout.bubbles }
			: lastBubbleRef.current

	const activeSlotUsesScrubVideo = Boolean(
		activeLib && activeEntry && activeLib.proxy && (activeLib.kind === "video" || activeEntry.stillTime !== undefined)
	)
	const canResetCard = Boolean(
		selectedCard &&
			(selectedCardItems.some(x => x.focus || (x.zoom && x.zoom > 1)) || Boolean(selectedCard.layout?.bubbles))
	)

	const cardAspect = selection?.group === "closing" ? CLOSING_ASPECT : BURST_ASPECT
	const fittedCardStyle: React.CSSProperties | undefined = (() => {
		if (cardStageSize.w <= 0 || cardStageSize.h <= 0) return undefined
		const widthLimited = (cardStageSize.w - 18) / (cardStageSize.h - 18) < cardAspect
		return widthLimited
			? { width: Math.max(160, Math.floor(cardStageSize.w) - 18), aspectRatio: cardAspect, boxSizing: "content-box" }
			: { height: Math.max(220, Math.floor(cardStageSize.h) - 18), aspectRatio: cardAspect, boxSizing: "content-box" }
	})()

	const beatInfo = (() => {
		if (!selection) return null
		if (selection.group === "closing") {
			const t = OUTRO_BEATS[selection.idx]
			const pose = CLOSING_POSES[selection.idx]
			return {
				label: `Closing C${selection.idx + 1}`,
				detail: t !== undefined ? `${t.toFixed(2)}s · ${pose ? `${Math.round(pose.scale * 100)}% scale` : "extra"}` : "Past 4 closing beats",
				isClosing: true
			}
		}
		const t = RAPID_BEATS[selection.idx]
		const nextT = selection.idx < RAPID_BEATS.length - 1 ? RAPID_BEATS[selection.idx + 1] : OUTRO_BEATS[0]
		return {
			label: `Burst #${pad(selection.idx + 1)}`,
			detail: t !== undefined ? `${t.toFixed(2)}s – ${nextT.toFixed(2)}s · ${Math.round((nextT - t) * 1000)}ms` : `Past ${RAPID_BEATS.length} burst beats`,
			isClosing: false
		}
	})()

	const renderRailRow = (card: BurstCard, group: "main" | "closing", idx: number) => {
		const validItems = card.items.filter(x => byId.has(x.id))
		const primaryLib = validItems[0] ? byId.get(validItems[0].id) : undefined
		const active = selection?.group === group && selection.idx === idx
		const isDragging = dragCard?.group === group && dragCard.idx === idx
		const isDropBefore = dropHint?.group === group && dropHint.idx === idx && dropHint.mode === "before"
		const isDropAfter = dropHint?.group === group && dropHint.idx === idx && dropHint.mode === "after"
		const isDropPair = dropHint?.group === group && dropHint.idx === idx && dropHint.mode === "pair"
		const hasStillTime = validItems.some(x => x.stillTime !== undefined)
		const beatTime = group === "main" ? RAPID_BEATS[idx] : OUTRO_BEATS[idx]

		return (
			<div
				key={`${group}-${idx}-${validItems[0]?.id ?? "empty"}`}
				ref={active ? activeRailItemRef : undefined}
				data-flip-id={cardFlipId(card, group, idx)}
				role="button"
				tabIndex={0}
				draggable
				onClick={() => onSelect({ group, idx })}
				onDoubleClick={() => {
					onSelect({ group, idx })
					setStageMode("card")
				}}
				onKeyDown={e => {
					if (e.altKey && e.key === "ArrowUp") {
						e.preventDefault()
						nudgeCard(group, idx, -1)
					} else if (e.altKey && e.key === "ArrowDown") {
						e.preventDefault()
						nudgeCard(group, idx, 1)
					} else if (e.key === "Enter" || e.key === " ") {
						e.preventDefault()
						onSelect({ group, idx })
					}
				}}
				onDragStart={e => handleCardDragStart(e, group, idx, card)}
				onDragEnd={clearDrag}
				onDragOver={e => handleCardDragOver(e, group, idx, "y")}
				onDrop={e => handleCardDrop(e, group, idx, "y")}
				className={cn(
					"group relative flex w-full cursor-pointer items-center gap-2 rounded-lg p-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
					active
						? "bg-primary/15 ring-1 ring-primary/50"
						: isDropPair
							? "bg-primary/15 ring-1 ring-primary"
							: "hover:bg-accent/70",
					isDragging && "opacity-35"
				)}
			>
				{isDropBefore && (
					<div className="pointer-events-none absolute -top-[3px] inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
				)}
				{isDropAfter && (
					<div className="pointer-events-none absolute -bottom-[3px] inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
				)}
				<div className="relative h-12 w-9 shrink-0 overflow-hidden rounded-[4px] bg-black ring-1 ring-white/10">
					<FrameCanvas frame={burstCardAsFrame(card)} byId={byId} stillOnly aspectRatio={group === "closing" ? CLOSING_ASPECT : BURST_ASPECT} />
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex items-center justify-between gap-1">
						<span className="flex items-center gap-1">
							<span
								className={cn(
									"font-mono text-[11px] font-semibold tabular-nums",
									active ? "text-primary" : group === "closing" ? "text-primary/90" : "text-foreground"
								)}
							>
								{group === "closing" ? `C${idx + 1}` : pad(idx + 1)}
							</span>
							{card.done && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />}
							{card.removedMedia?.length ? (
								<span title={`Media deleted from Apple Photos: ${card.removedMedia.join(", ")}`} className="inline-flex">
									<Trash2 className="h-3 w-3 shrink-0 text-red-400" />
								</span>
							) : null}
							{hasStillTime && <Film className="h-2.5 w-2.5 shrink-0 text-sky-300" />}
							{group === "main" && card.placement && <MapPin className="h-2.5 w-2.5 shrink-0 text-primary" />}
						</span>
						<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
							{validItems.length > 1 ? `${validItems.length}×` : beatTime !== undefined ? `${beatTime.toFixed(1)}s` : ""}
						</span>
					</div>
					<div className="truncate text-[11px] text-muted-foreground">
						{validItems.length > 1 ? `${validItems.length} images` : primaryLib?.filename ?? "Empty"}
					</div>
				</div>
			</div>
		)
	}

	return (
		<>
			<div aria-live="polite" className="sr-only">
				{liveAnnouncement}
			</div>

			{/* ZONE 1: Left Collapsible + Resizable Filmstrip Rail (strictly scoped to Burst OR Closing Stack) */}
			{railOpen && (
				<>
					<aside style={{ width: railWidth }} className="hidden shrink-0 flex-col bg-card/60 lg:flex">
						<div className="flex items-center justify-between border-b border-border/60 px-2.5 py-2 text-[11px] font-medium text-muted-foreground">
							{mode === "closing" ? (
								<>
									<span className="flex items-center gap-1 text-pink-300">
										<Crown className="h-3 w-3" />
										<span>Closing</span>
									</span>
									<span className="tabular-nums">
										<span className="text-emerald-400">{burst.closing.filter(c => c.done).length}</span>
										/{burst.closing.length} done
									</span>
								</>
							) : (
								<>
									<span>Burst</span>
									<span className="tabular-nums">
										<span className="text-emerald-400">{burst.frames.filter(c => c.done).length}</span>
										/{burst.frames.length} done
									</span>
								</>
							)}
						</div>

						<div ref={railFlip.containerRef} className="flex-1 overflow-y-auto p-1.5 space-y-1">
							{mode === "main" ? (
								<div
									onDragOver={e => {
										e.preventDefault()
										if (burst.frames.length === 0 || (dragCard && dragCard.group !== "main")) {
											setDropZoneGroup(prev => (prev === "main" ? prev : "main"))
										}
									}}
									onDragLeave={e => {
										if (!e.currentTarget.contains(e.relatedTarget as Node)) {
											setDropHint(prev => (prev?.group === "main" ? null : prev))
											setDropZoneGroup(prev => (prev === "main" ? null : prev))
										}
									}}
									onDrop={e => handleSectionDrop(e, "main")}
									className={cn("space-y-1 rounded-lg transition-colors", dropZoneGroup === "main" && "bg-primary/8 ring-1 ring-primary/50")}
								>
									{burst.frames.map((card, idx) => renderRailRow(card, "main", idx))}
									{burst.frames.length === 0 && (
										<div className="rounded-md border border-dashed border-border px-2 py-3 text-center text-[10px] text-muted-foreground">
											Drop shots here
										</div>
									)}
								</div>
							) : (
								<div
									onDragOver={e => {
										e.preventDefault()
										if (burst.closing.length === 0 || (dragCard && dragCard.group !== "closing")) {
											setDropZoneGroup(prev => (prev === "closing" ? prev : "closing"))
										}
									}}
									onDragLeave={e => {
										if (!e.currentTarget.contains(e.relatedTarget as Node)) {
											setDropHint(prev => (prev?.group === "closing" ? null : prev))
											setDropZoneGroup(prev => (prev === "closing" ? null : prev))
										}
									}}
									onDrop={e => handleSectionDrop(e, "closing")}
									className={cn(
										"space-y-1 rounded-lg transition-colors",
										dropZoneGroup === "closing" && "bg-pink-500/12 ring-1 ring-pink-400"
									)}
								>
									{burst.closing.map((card, idx) => renderRailRow(card, "closing", idx))}
									{Array.from({ length: Math.max(0, BURST_CLOSING_TARGET - burst.closing.length) }, (_, ei) => (
										<div
											key={`rail-closing-empty-${ei}`}
											className="rounded-md border border-dashed border-pink-400/30 px-2 py-2 text-center font-mono text-[10px] text-pink-300/70"
										>
											C{burst.closing.length + ei + 1} · Drop here
										</div>
									))}
								</div>
							)}
						</div>

						{/* Footer links to sibling sections */}
						<div className="shrink-0 space-y-0.5 border-t border-border/60 p-1.5">
							<button
								type="button"
								onClick={onJumpToMainTimeline}
								className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
							>
								<span>Main Timeline</span>
								<span className="font-mono text-[10px] tabular-nums">{mainFrameCount}</span>
							</button>
							{mode === "main" ? (
								<button
									type="button"
									onClick={onJumpToClosing}
									className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-medium text-pink-300 transition-colors hover:bg-accent cursor-pointer"
								>
									<span className="flex items-center gap-1.5">
										<Crown className="h-3 w-3" />
										<span>Closing Stack</span>
									</span>
									<span className="font-mono text-[10px] text-muted-foreground tabular-nums">
										{burst.closing.length}/{BURST_CLOSING_TARGET}
									</span>
								</button>
							) : (
								<button
									type="button"
									onClick={onJumpToBurst}
									className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-medium text-sky-300 transition-colors hover:bg-accent cursor-pointer"
								>
									<span className="flex items-center gap-1.5">
										<Sparkles className="h-3 w-3" />
										<span>Burst</span>
									</span>
									<span className="font-mono text-[10px] text-muted-foreground tabular-nums">{burst.frames.length}</span>
								</button>
							)}
						</div>
					</aside>
					<div className="hidden lg:flex">
						<ResizeHandle
							value={railWidth}
							min={128}
							max={240}
							defaultValue={164}
							label="Resize burst rail"
							onChange={onRailWidthChange}
						/>
					</div>
				</>
			)}

			{/* ZONE 2: Center-Left Resizable Inspector (identical structure & tokens to FrameEditor Zone 2!) */}
			<section
				style={{ width: inspectorWidth }}
				className="flex min-h-0 shrink-0 max-w-[52vw] min-w-[300px] flex-col bg-card/40"
			>
				<div className="flex flex-1 flex-col overflow-y-auto p-3.5">
					{/* Layout Picker (when 2+ images in card; compact pair bar when 1 image) */}
					{selectedCard && selection && cardLayout && selectedCardItems.length > 0 && (
						selectedCardItems.length > 1 ? (
							<LayoutPicker
								kind={cardLayout.kind}
								groups={cardLayout.groups}
								meta={`${selectedCardItems.length} images · ${
									cardLayout.bubbles.length > 0
										? `${cardLayout.cellCount} + ${cardLayout.bubbles.length}B`
										: "still card"
								}`}
								onSelect={nextKind =>
									updateSelectedCard(card => {
										const next = { ...(card.layout ?? {}), kind: nextKind }
										if (isBubbleLayout(nextKind)) {
											const defaults = defaultBubbles(nextKind)
											next.bubbles = defaults.map((d, i) => ({ ...d, ...(cardLayout.bubbles[i] ?? {}) }))
										} else {
											delete next.bubbles
										}
										card.layout = next
									})
								}
							/>
						) : (
							<div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border/80 bg-background/50 px-2.5 py-2">
								<span className="text-[11px] text-muted-foreground">Single image · add a 2nd?</span>
								<Button variant="secondary" size="xs" onClick={onToggleLibrary}>
									<ImagePlus className="h-3 w-3" />
									Library
								</Button>
							</div>
						)
					)}

					{/* Deleted-media warning when Apple Photos sync or library removal stripped items */}
					{selectedCard && selectedCard.removedMedia?.length ? (
						<div
							role="alert"
							className="mt-3 flex items-start gap-2 rounded-lg border border-red-400/45 bg-red-500/12 px-2.5 py-2 text-[11px] text-red-100"
						>
							<Trash2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
							<div className="min-w-0 flex-1 space-y-1">
								<div className="font-semibold text-red-200">Media deleted from Apple Photos</div>
								<p className="text-red-200/85">
									Removed from this card: <span className="font-mono">{selectedCard.removedMedia.join(", ")}</span>. Card was unmarked as done so you can review it.
								</p>
							</div>
							<Button
								variant="ghost"
								size="xs"
								onClick={() => updateSelectedCard(card => { delete card.removedMedia })}
								className="shrink-0 text-red-200 hover:bg-red-500/20 hover:text-white"
							>
								Dismiss
							</Button>
						</div>
					) : null}

					{/* Images in Card (collapsible, mirrors FrameEditor's Clips in Frame list!) */}
					{selectedCard && selection && (
						<div className="mt-4">
							<div className="flex items-center justify-between">
								<button
									type="button"
									onClick={() => setClipsCollapsed(c => !c)}
									aria-expanded={!clipsCollapsed}
									className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground cursor-pointer"
								>
									<ChevronDown className={cn("h-3 w-3 transition-transform duration-200", clipsCollapsed && "-rotate-90")} />
									<span>Images in Card</span>
									<span className="font-normal opacity-70 tabular-nums">({selectedCardItems.length})</span>
								</button>
								<span className="text-[10px] text-muted-foreground">Drop photo to pair</span>
							</div>

							<div className={cn("collapse-panel", !clipsCollapsed ? "mt-2" : "mt-0")} data-open={!clipsCollapsed} aria-hidden={clipsCollapsed}>
								<div className="collapse-inner">
									<div
										ref={imagesFlip.containerRef}
										onDragOver={e => {
											if (e.dataTransfer.types.includes("application/x-rewind-burst-card")) return
											e.preventDefault()
											if (dragImageIdx === null) setDropIntoCardPanel(prev => (prev ? prev : true))
										}}
										onDragLeave={e => {
											if (!e.currentTarget.contains(e.relatedTarget as Node)) {
												setImageDropTarget(null)
												setDropIntoCardPanel(false)
											}
										}}
										onDrop={e => {
											if (e.dataTransfer.types.includes("application/x-rewind-burst-card")) return
											e.preventDefault()
											const slotRaw = e.dataTransfer.getData("application/x-rewind-card-slot")
											const activeTarget = imageDropTarget
											clearImageDrag()
											if (slotRaw !== "") {
												const fromIdx = Number(slotRaw)
												const insertIdx = activeTarget
													? activeTarget.side === "before"
														? activeTarget.idx
														: activeTarget.idx + 1
													: selectedCardItems.length
												if (!Number.isNaN(fromIdx)) reorderCardImage(fromIdx, insertIdx, e)
												return
											}
											try {
												const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
												if (ids.length) onPlaceInBurst(ids, { group: selection.group, mode: "pair", idx: selection.idx })
											} catch {}
										}}
										className={cn(
											"space-y-1.5 rounded-lg transition-colors",
											dropIntoCardPanel && "ring-1 ring-primary/60 bg-primary/5"
										)}
									>
										{selectedCardItems.map((x, idx) => {
											const m = byId.get(x.id)
											if (!m) return null
											const isSlotSelected = selectedSlot === idx
											const role = cardLayout ? slotRole(cardLayout.kind, idx) : String(idx + 1)
											const mainFrameIdx = placement.get(x.id)?.frame
											const showBefore = imageDropTarget?.idx === idx && imageDropTarget.side === "before"
											const showAfter = imageDropTarget?.idx === idx && imageDropTarget.side === "after"
											return (
												<div
													key={x.id}
													data-flip-id={x.id}
													draggable
													onDragStart={e => {
														imagesFlip.recordGrab(e)
														setDragImageIdx(idx)
														e.dataTransfer.setData("application/x-rewind-card-slot", String(idx))
														e.dataTransfer.setData("application/x-rewind-slot", String(idx))
														e.dataTransfer.setData("text/plain", JSON.stringify([x.id]))
														e.dataTransfer.effectAllowed = "move"
													}}
													onDragEnd={clearImageDrag}
													onDragOver={e => {
														if (e.dataTransfer.types.includes("application/x-rewind-burst-card")) return
														e.preventDefault()
														e.stopPropagation()
														const rect = e.currentTarget.getBoundingClientRect()
														const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after"
														const insertIdx = side === "before" ? idx : idx + 1
														setDropIntoCardPanel(prev => (prev ? false : prev))
														if (dragImageIdx !== null && (insertIdx === dragImageIdx || insertIdx === dragImageIdx + 1)) {
															setImageDropTarget(prev => (prev === null ? prev : null))
															return
														}
														setImageDropTarget(prev => (prev?.idx === idx && prev.side === side ? prev : { idx, side }))
													}}
													onDrop={e => {
														if (e.dataTransfer.types.includes("application/x-rewind-burst-card")) return
														e.preventDefault()
														e.stopPropagation()
														const rect = e.currentTarget.getBoundingClientRect()
														const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after"
														const insertIdx = side === "before" ? idx : idx + 1
														const slotRaw = e.dataTransfer.getData("application/x-rewind-card-slot")
														clearImageDrag()
														if (slotRaw !== "") {
															const fromIdx = Number(slotRaw)
															if (!Number.isNaN(fromIdx)) reorderCardImage(fromIdx, insertIdx, e)
															return
														}
														try {
															const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
															if (ids.length) onPlaceInBurst(ids, { group: selection.group, mode: "pair", idx: selection.idx })
														} catch {}
													}}
													onDoubleClick={() => onOpenViewer(x.id)}
													className={cn(
														"group relative flex items-center gap-1.5 rounded-lg border p-1.5 transition-colors",
														isSlotSelected
															? "border-primary/70 bg-primary/10"
															: "border-border/70 bg-background/70 hover:border-zinc-600 hover:bg-accent/40",
														dragImageIdx === idx && "opacity-40"
													)}
												>
													{showBefore && (
														<div className="pointer-events-none absolute -top-1 inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
													)}
													{showAfter && (
														<div className="pointer-events-none absolute -bottom-1 inset-x-1 z-20 h-0.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.85)]" />
													)}
													<GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground cursor-grab" />
													<button
														type="button"
														aria-pressed={isSlotSelected}
														onClick={() => setSelectedSlot(idx)}
														onKeyDown={e => {
															if (e.altKey && e.key === "ArrowUp" && idx > 0) {
																e.preventDefault()
																reorderCardImage(idx, idx - 1)
															} else if (e.altKey && e.key === "ArrowDown" && idx < selectedCardItems.length - 1) {
																e.preventDefault()
																reorderCardImage(idx, idx + 2)
															}
														}}
														className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
													>
														<div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-black">
															<img
																src={burstStillUrl(m, x, false)}
																alt=""
																className="h-full w-full object-cover shadow-sm"
																draggable={false}
															/>
															<span
																className={cn(
																	"absolute bottom-0 left-0 rounded px-1 py-px font-mono text-[9px] font-bold leading-tight shadow",
																	isSlotSelected ? "bg-primary text-primary-foreground" : "bg-black/80 text-white"
																)}
															>
																{role}
															</span>
														</div>

														<div className="min-w-0 flex-1">
															<div className="truncate text-xs font-medium text-foreground">{m.filename}</div>
															<div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground tabular-nums">
																<MediaBadge
																	kind={m.kind}
																	still={m.kind === "live" && x.stillTime === undefined}
																	compact
																/>
																{x.stillTime !== undefined && (
																	<span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1 py-0.5 font-mono text-[9px] leading-none text-zinc-200">
																		<Film className="h-2.5 w-2.5" />
																		{x.stillTime.toFixed(2)}s
																	</span>
																)}
																{x.zoom && x.zoom > 1 && (
																	<span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1 py-0.5 font-mono text-[9px] leading-none text-zinc-200">
																		<ZoomIn className="h-2.5 w-2.5" />
																		{Math.round(x.zoom * 100)}%
																	</span>
																)}
																{x.exposure && Math.abs(x.exposure) > 0.005 && (
																	<span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1 py-0.5 font-mono text-[9px] leading-none text-zinc-200">
																		<SunMedium className="h-2.5 w-2.5" />
																		{formatExposure(x.exposure)}
																	</span>
																)}
																{mainFrameIdx !== undefined && (
																	<span
																		title={`Also in Frame ${pad(mainFrameIdx + 1)}`}
																		className="inline-flex items-center rounded border border-primary/40 bg-primary/15 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-primary tabular-nums"
																	>
																		F{pad(mainFrameIdx + 1)}
																	</span>
																)}
															</div>
														</div>
													</button>

													<div className="flex shrink-0 items-center gap-0.5 text-foreground/85">
														{selectedCardItems.length > 1 && (
															<>
																<Button
																	variant="ghost"
																	size="icon-xs"
																	disabled={idx === 0}
																	onClick={() => {
																		imagesFlip.capture(x.id)
																		updateSelectedCard(card => {
																			;[card.items[idx - 1], card.items[idx]] = [card.items[idx], card.items[idx - 1]]
																		})
																		setSelectedSlot(idx - 1)
																	}}
																	aria-label="Move image up"
																>
																	<ArrowUp className="h-3 w-3" />
																</Button>
																<Button
																	variant="ghost"
																	size="icon-xs"
																	disabled={idx === selectedCardItems.length - 1}
																	onClick={() => {
																		imagesFlip.capture(x.id)
																		updateSelectedCard(card => {
																			;[card.items[idx + 1], card.items[idx]] = [card.items[idx], card.items[idx + 1]]
																		})
																		setSelectedSlot(idx + 1)
																	}}
																	aria-label="Move image down"
																>
																	<ArrowDown className="h-3 w-3" />
																</Button>
																<Tooltip>
																	<TooltipTrigger asChild>
																		<Button
																			variant="ghost"
																			size="icon-xs"
																			onClick={() => splitSlotOut(selection.group, selection.idx, idx)}
																			aria-label="Split into separate card"
																		>
																			<Split className="h-3 w-3" />
																		</Button>
																	</TooltipTrigger>
																	<TooltipContent>Split into its own burst card</TooltipContent>
																</Tooltip>
															</>
														)}
														<Tooltip>
															<TooltipTrigger asChild>
																<Button
																	variant="ghost"
																	size="icon-xs"
																	onClick={() => onOpenViewer(x.id)}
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
																	onClick={() => onUnplace([x.id])}
																	aria-label="Remove from card"
																	className="hover:text-destructive"
																>
																	<X className="h-3.5 w-3.5" />
																</Button>
															</TooltipTrigger>
															<TooltipContent>
																{mainFrameIdx !== undefined
																	? `Remove from burst (stays in Frame ${pad(mainFrameIdx + 1)})`
																	: "Remove from burst (back to unplaced)"}
															</TooltipContent>
														</Tooltip>
													</div>
												</div>
											)
										})}
									</div>
								</div>
							</div>
						</div>
					)}

					{/* Selected Image Inspector (mirrors FrameEditor's Selected Clip Inspector card 1:1!) */}
					{selectedCard && selection && activeEntry && activeLib && cardLayout && (
						<div className="mt-4 flex flex-col rounded-xl border border-border bg-background/80 p-3">
							<div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2.5">
								<div className="min-w-0">
									<div className="flex items-center gap-1.5">
										<span className="rounded bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary-foreground">
											{slotRole(cardLayout.kind, selectedSlot, "#")}
										</span>
										<span className="truncate text-xs font-semibold text-foreground">{activeLib.filename}</span>
										<MediaBadge kind={activeLib.kind} still={activeLib.kind === "live" && activeEntry.stillTime === undefined} compact />
									</div>
									<div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
										{activeLib.width}×{activeLib.height} ·{" "}
										{new Date(activeLib.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
									</div>
								</div>
								<Button variant="ghost" size="xs" onClick={() => onOpenViewer(activeLib.id)} className="shrink-0">
									<Maximize2 className="h-3 w-3" />
									Full view
								</Button>
							</div>

							{/* Crop & Zoom */}
							{(() => {
								const framingModified = Boolean(activeEntry.focus || (activeEntry.zoom && activeEntry.zoom > 1))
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
													onClick={() =>
														updateSelectedCard(card => {
															const item = card.items[selectedSlot]
															if (!item) return
															delete item.focus
															delete item.zoom
														})
													}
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
													{Math.round((activeEntry.zoom ?? 1) * 100)}%
												</span>
											</div>
										</div>
										<Slider
											aria-label="Image zoom"
											min={100}
											max={250}
											step={2}
											value={[Math.round((activeEntry.zoom ?? 1) * 100)]}
											onValueChange={([v]) => {
												const skip = sliderDraggingRef.current
												sliderDraggingRef.current = true
												updateSelectedCard(card => {
													const item = card.items[selectedSlot]
													if (!item) return
													if (v <= 101) delete item.zoom
													else item.zoom = round2(v / 100)
												}, skip)
											}}
											onValueCommit={() => {
												sliderDraggingRef.current = false
											}}
										/>
									</div>
								)
							})()}

							{/* Bubble Controls (animated reveal matching FrameEditor) */}
							<div
								className={cn("collapse-panel", selectedBubble ? "mt-3" : "mt-0")}
								data-open={Boolean(selectedBubble)}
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
													const next = clampBubble({ ...displayBubble.bubble, size: v / 100 }, cardAspect)
													updateSelectedCard(card => {
														card.layout = {
															...(card.layout ?? {}),
															kind: displayBubble.kind,
															bubbles: displayBubble.all.map((b, i) => (i === displayBubble.idx ? next : b))
														}
													}, skip)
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
													onClick={() => {
														const next = clampBubble({ ...displayBubble.bubble, x: 0.5 }, cardAspect)
														updateSelectedCard(card => {
															card.layout = {
																...(card.layout ?? {}),
																kind: displayBubble.kind,
																bubbles: displayBubble.all.map((b, i) => (i === displayBubble.idx ? next : b))
															}
														})
													}}
													className="pressable inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground hover:border-zinc-500 hover:text-foreground cursor-pointer"
												>
													<AlignCenterHorizontal className="h-3 w-3" />
													Center
												</button>
												<button
													type="button"
													onClick={() => {
														updateSelectedCard(card => {
															;[card.items[0], card.items[selectedSlot]] = [card.items[selectedSlot], card.items[0]]
														})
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

							{/* Still Frame Picker (for videos & Live Photos) */}
							{activeLib.proxy && (
								<div className="mt-3">
									<StillFramePicker
										item={activeLib}
										entry={activeEntry}
										videoEl={stageMode === "card" ? scrubVideoEl : null}
										onSetStillTime={stillTime =>
											updateSelectedCard(card => {
												const item = card.items[selectedSlot]
												if (!item) return
												if (stillTime === undefined) delete item.stillTime
												else item.stillTime = stillTime
											})
										}
									/>
								</div>
							)}

							{/* Exposure */}
							{(() => {
								const exposure = activeEntry.exposure ?? 0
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
													onClick={() =>
														updateSelectedCard(card => {
															const item = card.items[selectedSlot]
															if (item) delete item.exposure
														})
													}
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
											aria-label="Image exposure"
											min={-2}
											max={2}
											step={0.05}
											value={[exposure]}
											onValueChange={([v]) => {
												const skip = sliderDraggingRef.current
												sliderDraggingRef.current = true
												updateSelectedCard(card => {
													const item = card.items[selectedSlot]
													if (!item) return
													if (Math.abs(v) < 0.025) delete item.exposure
													else item.exposure = round2(v)
												}, skip)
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

					{/* Burst Pattern & Placement Controls */}
					<div className="mt-4">
						<BurstPatternPanel
							burst={burst}
							selection={selection}
							onSelectPattern={(pattern: BurstPatternId) => {
								onMutateBurst(d => {
									d.pattern = pattern
									if (pattern === "random" && !d.patternSeed) d.patternSeed = 1
									for (const card of d.frames) delete card.placement
								})
							}}
							onShuffleRandom={() => {
								onMutateBurst(d => {
									d.pattern = "random"
									d.patternSeed = ((d.patternSeed ?? 1) % 9999) + 1
								})
							}}
							onUpdatePlacement={(idx: number, placement: BurstPlacement | undefined, skipHistory?: boolean) => {
								onMutateBurst(d => {
									const card = d.frames[idx]
									if (!card) return
									if (placement) card.placement = placement
									else delete card.placement
								}, skipHistory)
							}}
							onResetAllPlacements={() => {
								onMutateBurst(d => {
									for (const card of d.frames) delete card.placement
								})
							}}
							onOpenStage={stageMode !== "stage" ? () => setStageMode("stage") : undefined}
						/>
					</div>
				</div>
			</section>

			<ResizeHandle
				value={inspectorWidth}
				min={300}
				max={560}
				defaultValue={410}
				label="Resize inspector panel"
				onChange={onInspectorWidthChange}
			/>

			{/* ZONE 3: Right Full-Height Studio Stage (Card | 9:16 Burst Stage | All Cards) */}
			<section className="studio-stage-bg relative flex min-w-0 flex-1 flex-col items-center justify-center p-4">
				{/* Top Stage Pill (mirrors FrameEditor's Beat Timing Banner!) */}
				<div className="mb-2.5 flex shrink-0 flex-wrap items-center justify-center gap-2">
					<div role="tablist" aria-label="Burst stage view" className="inline-flex rounded-full border border-border/80 bg-card/85 p-0.5 backdrop-blur-md">
						<button
							type="button"
							role="tab"
							aria-selected={stageMode === "card"}
							onClick={() => setStageMode("card")}
							className={cn(
								"pressable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer",
								stageMode === "card" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
							)}
						>
							<Image className="h-3 w-3" />
							<span>Card</span>
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={stageMode === "stage"}
							onClick={() => setStageMode("stage")}
							className={cn(
								"pressable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer",
								stageMode === "stage" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
							)}
						>
							<Square className="h-3 w-3" />
							<span>9:16 Stage</span>
						</button>
					</div>

					{beatInfo && (
						<div className="flex items-center gap-2 rounded-full border border-border/80 bg-card/80 px-3 py-1 text-[11px] backdrop-blur-md">
							<Music className={cn("h-3 w-3", beatInfo.isClosing ? "text-pink-400" : "text-sky-400")} />
							<span className="font-medium text-foreground tabular-nums">{beatInfo.label}</span>
							<span
								className={cn(
									"rounded px-1.5 py-px font-mono text-[10px] font-semibold tabular-nums",
									beatInfo.isClosing ? "bg-pink-500/15 text-pink-300" : "bg-sky-500/15 text-sky-300"
								)}
							>
								{beatInfo.detail}
							</span>
						</div>
					)}
				</div>

				{/* Stage Mode 1: Giant Interactive 3:4 Card Stage */}
				{stageMode === "card" ? (
					selectedCard && selection && selectedAsFrame && selectedCardItems.length > 0 ? (
						<>
							<div ref={cardStageWrapRef} className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
								<div
									style={fittedCardStyle}
									className={cn(
										"relative rounded-[28px] border border-white/30 bg-gradient-to-br from-white/25 via-white/10 to-white/20 p-2 shadow-[0_24px_80px_rgba(0,0,0,0.75)]",
										!fittedCardStyle && "aspect-[580/760] h-full max-h-full max-w-full"
									)}
								>
									<div className="relative h-full w-full overflow-hidden rounded-[20px] bg-black">
										<FrameCanvas
											frame={selectedAsFrame}
											byId={byId}
											interactive
											stillOnly
											aspectRatio={cardAspect}
											bubblePanMode={bubblePanMode}
											scrubbingSlot={activeSlotUsesScrubVideo ? selectedSlot : null}
											scrubTime={activeEntry?.stillTime ?? 0}
											onScrubVideoRef={setScrubVideoEl}
											selectedSlot={selectedSlot}
											onSelectSlot={setSelectedSlot}
											onUpdateFocus={(slotIdx, focus) =>
												updateSelectedCard(card => {
													const item = card.items[slotIdx]
													if (!item) return
													if (focus) item.focus = focus
													else delete item.focus
												})
											}
											onUpdateBubble={(bi, bubble, kind, all, skipHistory) =>
												updateSelectedCard(
													card => {
														card.layout = {
															...(card.layout ?? {}),
															kind,
															bubbles: all.map((b, i) => (i === bi ? bubble : b))
														}
													},
													skipHistory
												)
											}
											onOpenViewer={onOpenViewer}
										/>
									</div>
								</div>
							</div>

							{/* Bottom Stage Transport Pill (mirrors FrameEditor!) */}
							<div className="mt-3 flex shrink-0 flex-nowrap items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border/90 bg-card/85 px-2 py-1 shadow-xl backdrop-blur-md">
								<Tooltip>
									<TooltipTrigger asChild>
										<Button variant="ghost" size="xs" onClick={() => setStageMode("stage")} className="rounded-full px-2.5">
											<Sparkles className="h-3 w-3 text-sky-400" />
											<span>Place on 9:16</span>
										</Button>
									</TooltipTrigger>
									<TooltipContent>Switch to the 9:16 stage to drag this card&apos;s burst position &amp; preview 2026</TooltipContent>
								</Tooltip>

								{canResetCard && (
									<>
										<div className="h-3.5 w-px bg-border" />
										<Button
											variant="ghost"
											size="xs"
											onClick={() =>
												updateSelectedCard(card => {
													for (const x of card.items) {
														delete x.focus
														delete x.zoom
													}
													if (card.layout && isBubbleLayout(card.layout.kind)) {
														card.layout.bubbles = defaultBubbles(card.layout.kind)
													}
												})
											}
											className="rounded-full px-2.5 text-muted-foreground hover:text-foreground"
										>
											<RotateCcw className="h-3 w-3" />
											<span>Reset</span>
										</Button>
									</>
								)}

								<div className="h-3.5 w-px bg-border" />

								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="ghost"
											size="icon-xs"
											onClick={() => onUnplace(selectedCard.items.map(x => x.id))}
											aria-label="Remove card from burst"
											className="rounded-full text-muted-foreground hover:text-destructive"
										>
											<Trash2 className="h-3 w-3" />
										</Button>
									</TooltipTrigger>
									<TooltipContent>Remove this card from burst</TooltipContent>
								</Tooltip>
							</div>
						</>
					) : (
						<div className="flex aspect-[580/760] h-full max-h-[620px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/80 bg-card/30 p-6 text-center">
							<Sparkles className="h-5 w-5 text-sky-400/70" />
							<p className="text-sm font-medium text-foreground">No Burst Cards Yet</p>
							<p className="max-w-[230px] text-xs text-muted-foreground">
								Open the Media Library to drag photos or videos into the burst or closing stack.
							</p>
							<Button variant="default" size="sm" onClick={onToggleLibrary}>
								<ImagePlus className="h-3.5 w-3.5" />
								Add Media
							</Button>
						</div>
					)
				) : (
					/* Stage Mode 2: Full-Height 9:16 Burst Pattern & Placement Stage */
					<BurstStageCanvas
						onPlayBurst={onPlayBurst}
						burst={burst}
						year={year}
						byId={byId}
						backdropFrame={backdropFrame}
						selection={selection}
						modalOverlayOpen={modalOverlayOpen}
						onSelect={onSelect}
						onInspectCard={sel => {
							onSelect(sel)
							setStageMode("card")
						}}
						onUpdatePlacement={(idx, placement, skipHistory) => {
							onMutateBurst(d => {
								const card = d.frames[idx]
								if (!card) return
								if (placement) card.placement = placement
								else delete card.placement
							}, skipHistory)
						}}
					/>
				)}
			</section>
		</>
	)
}
