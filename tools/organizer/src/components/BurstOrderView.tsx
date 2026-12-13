import {
	AlignCenterHorizontal,
	ArrowDown,
	ArrowDownToLine,
	ArrowLeft,
	ArrowLeftRight,
	ArrowRight,
	ArrowUp,
	ArrowUpToLine,
	ChevronDown,
	CircleDot,
	Combine,
	Crown,
	Film,
	GripVertical,
	Hand,
	Image,
	ImagePlus,
	LayoutGrid,
	MapPin,
	Maximize2,
	Move,
	Music,
	RotateCcw,
	Sparkles,
	Split,
	Square,
	Trash2,
	X,
	ZoomIn
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
	BURST_CARD_H,
	BURST_CARD_W,
	BURST_CLOSING_TARGET,
	BURST_MAIN_TARGET,
	burstCardAsFrame,
	burstStillUrl,
	CLOSING_POSES
} from "@/lib/burst"
import { defaultBubbles, isBubbleLayout, resolveLayout } from "@/lib/layouts"
import { OUTRO_BEATS, RAPID_BEATS } from "@/lib/rewindTiming"
import type { BurstCard, BurstPatternId, BurstPlacement, Frame, LibraryItem, NormalizedBurst } from "@/lib/types"
import { cn, pad, round2 } from "@/lib/utils"
import { BurstPatternPanel, type BurstSelection, BurstStageCanvas } from "./BurstStagePreview"
import { clampBubble, FrameCanvas } from "./FrameCanvas"
import { LayoutGlyph } from "./LayoutGlyph"
import { MediaBadge } from "./MediaBadge"
import { ResizeHandle } from "./ResizeHandle"
import { StillFramePicker } from "./StillFramePicker"

interface BurstOrderViewProps {
	burst: NormalizedBurst
	year: string
	mainFrameCount: number
	byId: Map<string, LibraryItem>
	backdropFrame?: Frame
	selection: BurstSelection | null
	onSelect: (sel: BurstSelection | null) => void
	railOpen: boolean
	railWidth: number
	inspectorWidth: number
	modalOverlayOpen: boolean
	onRailWidthChange: (w: number) => void
	onInspectorWidthChange: (w: number) => void
	onJumpToMainTimeline: () => void
	onMutateBurst: (fn: (burst: NormalizedBurst) => void, skipHistory?: boolean) => void
	onPlaceInBurst: (ids: string[], target: { group: "main" | "closing"; mode: "insert" | "pair"; idx?: number }) => void
	onUnplace: (ids: string[]) => void
	onOpenViewer: (itemId: string) => void
	onToggleLibrary: () => void
}

type StageMode = "card" | "stage" | "board"
type DragCardPayload = { group: "main" | "closing"; idx: number }
type DropHint = { group: "main" | "closing"; idx: number; mode: "before" | "after" | "pair" }

const CARD_ASPECT = BURST_CARD_W / BURST_CARD_H

export function BurstOrderView({
	burst,
	year,
	mainFrameCount,
	byId,
	backdropFrame,
	selection,
	onSelect,
	railOpen,
	railWidth,
	inspectorWidth,
	modalOverlayOpen,
	onRailWidthChange,
	onInspectorWidthChange,
	onJumpToMainTimeline,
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
	const [dropIntoCardPanel, setDropIntoCardPanel] = useState(false)
	const [liveAnnouncement, setLiveAnnouncement] = useState("")

	const activeRailItemRef = useRef<HTMLDivElement>(null)
	const cardStageWrapRef = useRef<HTMLDivElement>(null)
	const sliderDraggingRef = useRef(false)
	const notesDirtyRef = useRef(false)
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

	useEffect(() => {
		setSelectedSlot(0)
		setBubblePanMode(false)
		setScrubVideoEl(null)
	}, [selection?.group, selection?.idx])

	useEffect(() => {
		if (selectedCardItems.length === 0) setSelectedSlot(0)
		else if (selectedSlot >= selectedCardItems.length) setSelectedSlot(selectedCardItems.length - 1)
	}, [selectedCardItems.length, selectedSlot])

	// Left / Right arrow keys step across all burst & closing cards (identical to Main Timeline Editor!)
	useEffect(() => {
		if (modalOverlayOpen) return
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
			const target = e.target as HTMLElement | null
			if (target?.closest("input, textarea, select, [contenteditable='true'], [role='slider'], [role='separator'], [role='menu'], [role='listbox']")) return
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return

			const flat: BurstSelection[] = [
				...burst.frames.map((_, idx): BurstSelection => ({ group: "main", idx })),
				...burst.closing.map((_, idx): BurstSelection => ({ group: "closing", idx }))
			]
			if (!flat.length) return
			const curFlat = selection ? flat.findIndex(s => s.group === selection.group && s.idx === selection.idx) : -1
			if (e.key === "ArrowLeft" && curFlat > 0) {
				e.preventDefault()
				onSelect(flat[curFlat - 1])
			} else if (e.key === "ArrowRight" && curFlat < flat.length - 1) {
				e.preventDefault()
				onSelect(flat[curFlat + 1])
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [modalOverlayOpen, burst.frames.length, burst.closing.length, selection, onSelect])

	const clearDrag = () => {
		setDragCard(null)
		setDropHint(null)
		setDropZoneGroup(null)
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

	const moveCard = (from: DragCardPayload, toGroup: "main" | "closing", insertIdx: number) => {
		let finalIdx = insertIdx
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
		setLiveAnnouncement(`Moved card to ${toGroup === "closing" ? `Closing C${finalIdx + 1}` : `Burst #${finalIdx + 1}`}`)
	}

	const nudgeCard = (group: "main" | "closing", idx: number, delta: -1 | 1) => {
		const list = group === "main" ? burst.frames : burst.closing
		const nextIdx = idx + delta
		if (nextIdx < 0 || nextIdx >= list.length) return
		onMutateBurst(draft => {
			const arr = group === "main" ? draft.frames : draft.closing
			const [moved] = arr.splice(idx, 1)
			arr.splice(nextIdx, 0, moved)
		})
		onSelect({ group, idx: nextIdx })
		setLiveAnnouncement(`Moved card to position ${nextIdx + 1}`)
	}

	const pairWithNextCard = (group: "main" | "closing", idx: number) => {
		const list = group === "main" ? burst.frames : burst.closing
		if (idx < 0 || idx + 1 >= list.length) return
		onMutateBurst(draft => {
			const arr = group === "main" ? draft.frames : draft.closing
			const current = arr[idx]
			const next = arr[idx + 1]
			if (!current || !next) return
			current.items.push(...next.items)
			arr.splice(idx + 1, 1)
		})
		onSelect({ group, idx })
	}

	const splitSlotOut = (group: "main" | "closing", cardIdx: number, slotIdx: number) => {
		onMutateBurst(draft => {
			const arr = group === "main" ? draft.frames : draft.closing
			const card = arr[cardIdx]
			if (!card || card.items.length <= 1 || slotIdx < 0 || slotIdx >= card.items.length) return
			const [removed] = card.items.splice(slotIdx, 1)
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
			if (card) fn(card)
		}, skipHistory)
	}

	const handleCardDragStart = (e: React.DragEvent, group: "main" | "closing", idx: number, card: BurstCard) => {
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
		setDropZoneGroup(null)
		if (dragCard && dragCard.group === group) {
			const insertIdx = mode === "before" ? idx : idx + 1
			if (insertIdx === dragCard.idx || insertIdx === dragCard.idx + 1) {
				setDropHint(null)
				return
			}
		}
		if (dropHint?.group !== group || dropHint.idx !== idx || dropHint.mode !== mode) {
			setDropHint({ group, idx, mode })
		}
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
				moveCard(from, group, insertIdx)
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
		clearDrag()
		const dstLen = group === "main" ? burst.frames.length : burst.closing.length

		if (rawCard !== "") {
			try {
				const from = JSON.parse(rawCard) as DragCardPayload
				moveCard(from, group, dstLen)
			} catch {}
			return
		}

		try {
			const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
			if (ids.length) {
				onPlaceInBurst(ids, { group, mode: "insert", idx: dstLen })
				onSelect({ group, idx: dstLen })
			}
		} catch {}
	}

	// Selected card derived values for Inspector & Card Stage
	const selectedAsFrame = selectedCard ? burstCardAsFrame(selectedCard) : null
	const cardLayout = selectedAsFrame ? resolveLayout(selectedAsFrame, byId) : null
	const cardIsBubble = Boolean(cardLayout && isBubbleLayout(cardLayout.kind))
	const activeEntry = selectedCardItems[selectedSlot] ?? null
	const activeLib = activeEntry ? (byId.get(activeEntry.id) ?? null) : null
	const selectedBubbleIdx = cardIsBubble && selectedSlot > 0 ? selectedSlot - 1 : -1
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

	const fittedCardStyle: React.CSSProperties | undefined = (() => {
		if (cardStageSize.w <= 0 || cardStageSize.h <= 0) return undefined
		const widthLimited = cardStageSize.w / cardStageSize.h < CARD_ASPECT
		return widthLimited
			? { width: Math.max(160, Math.floor(cardStageSize.w)), aspectRatio: `${BURST_CARD_W} / ${BURST_CARD_H}` }
			: { height: Math.max(220, Math.floor(cardStageSize.h)), aspectRatio: `${BURST_CARD_W} / ${BURST_CARD_H}` }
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
			detail: t !== undefined ? `${t.toFixed(2)}s – ${nextT.toFixed(2)}s · ${Math.round((nextT - t) * 1000)}ms` : "Past 24 burst beats",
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
					isDragging && "opacity-35",
					isDropBefore && "border-t-2 border-t-primary",
					isDropAfter && "border-b-2 border-b-primary"
				)}
			>
				<div className="relative h-12 w-9 shrink-0 overflow-hidden rounded-[4px] bg-black ring-1 ring-white/10">
					<FrameCanvas frame={burstCardAsFrame(card)} byId={byId} stillOnly aspectRatio={CARD_ASPECT} />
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

	const renderBoardCard = (card: BurstCard, group: "main" | "closing", idx: number) => {
		const validItems = card.items.filter(x => byId.has(x.id))
		const primaryLib = validItems[0] ? byId.get(validItems[0].id) : undefined
		const isSelected = selection?.group === group && selection.idx === idx
		const isDragging = dragCard?.group === group && dragCard.idx === idx
		const isDropBefore = dropHint?.group === group && dropHint.idx === idx && dropHint.mode === "before"
		const isDropAfter = dropHint?.group === group && dropHint.idx === idx && dropHint.mode === "after"
		const isDropPair = dropHint?.group === group && dropHint.idx === idx && dropHint.mode === "pair"
		const listLen = group === "main" ? burst.frames.length : burst.closing.length
		const hasCustomFrame = validItems.some(x => x.stillTime !== undefined)
		const beatTime = group === "main" ? (RAPID_BEATS[idx] ?? null) : (OUTRO_BEATS[idx] ?? null)
		const closingScale = group === "closing" ? CLOSING_POSES[idx]?.scale : undefined

		return (
			<div
				key={`board-${group}-${idx}-${validItems[0]?.id ?? "empty"}`}
				role="button"
				tabIndex={0}
				draggable
				onClick={() => onSelect({ group, idx })}
				onDoubleClick={() => {
					onSelect({ group, idx })
					setStageMode("card")
				}}
				onDragStart={e => handleCardDragStart(e, group, idx, card)}
				onDragEnd={clearDrag}
				onDragOver={e => handleCardDragOver(e, group, idx, "x")}
				onDrop={e => handleCardDrop(e, group, idx, "x")}
				className={cn(
					"group relative flex cursor-grab flex-col rounded-xl border p-1.5 outline-none transition-all active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-ring",
					isSelected
						? "border-primary bg-primary/12"
						: isDropPair
							? "border-primary bg-primary/15 ring-2 ring-primary/50"
							: group === "closing"
								? "border-primary/25 bg-background/75 hover:border-primary/60"
								: "border-border/65 bg-background/60 hover:border-zinc-600 hover:bg-accent/40",
					isDragging && "scale-[0.97] opacity-35"
				)}
			>
				{isDropBefore && (
					<div className="pointer-events-none absolute -left-2 inset-y-1 z-20 w-1 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.8)]" />
				)}
				{isDropAfter && (
					<div className="pointer-events-none absolute -right-2 inset-y-1 z-20 w-1 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.8)]" />
				)}

				<div className="relative aspect-[580/760] w-full overflow-hidden rounded-lg bg-black ring-1 ring-white/10">
					<FrameCanvas frame={burstCardAsFrame(card)} byId={byId} stillOnly aspectRatio={CARD_ASPECT} />

					{isDropPair && (
						<div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
							<span className="rounded-md bg-primary px-2 py-1 text-[10px] font-bold text-primary-foreground shadow">
								+ Pair in {group === "closing" ? `C${idx + 1}` : `#${pad(idx + 1)}`}
							</span>
						</div>
					)}

					<span
						className={cn(
							"pointer-events-none absolute left-1.5 top-1.5 z-[6] rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums shadow backdrop-blur-sm",
							isSelected
								? "bg-primary text-primary-foreground"
								: group === "closing"
									? "bg-primary/85 text-primary-foreground"
									: "bg-black/75 text-white"
						)}
					>
						{group === "closing" ? `C${idx + 1}` : pad(idx + 1)}
					</span>

					<div className="pointer-events-none absolute right-1.5 top-1.5 z-[6] flex items-center gap-1">
						{validItems.length > 1 && (
							<span className="rounded bg-black/80 px-1 py-0.5 font-mono text-[9px] font-bold text-primary shadow backdrop-blur-sm">
								{validItems.length}×
							</span>
						)}
						{hasCustomFrame && (
							<span className="flex h-4 w-4 items-center justify-center rounded bg-black/80 text-sky-300 shadow backdrop-blur-sm">
								<Film className="h-2.5 w-2.5" />
							</span>
						)}
						{group === "main" && card.placement && (
							<span className="flex h-4 w-4 items-center justify-center rounded bg-black/80 text-primary shadow backdrop-blur-sm">
								<MapPin className="h-2.5 w-2.5" />
							</span>
						)}
					</div>

					<div
						className={cn(
							"absolute inset-x-1 bottom-1 z-[7] flex items-center justify-between gap-0.5 rounded-md bg-black/80 p-0.5 backdrop-blur-md transition-opacity duration-150",
							isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
						)}
					>
						<div className="flex items-center gap-0.5">
							<button
								type="button"
								disabled={idx === 0}
								onClick={e => {
									e.stopPropagation()
									nudgeCard(group, idx, -1)
								}}
								aria-label="Move earlier"
								className="flex h-5 w-5 items-center justify-center rounded text-white/90 hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-default"
							>
								<ArrowLeft className="h-3 w-3" />
							</button>
							<button
								type="button"
								disabled={idx === listLen - 1}
								onClick={e => {
									e.stopPropagation()
									nudgeCard(group, idx, 1)
								}}
								aria-label="Move later"
								className="flex h-5 w-5 items-center justify-center rounded text-white/90 hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-default"
							>
								<ArrowRight className="h-3 w-3" />
							</button>
						</div>
						<div className="flex items-center gap-0.5">
							<button
								type="button"
								title={group === "main" ? "Move to Closing 4" : "Move to Main Burst"}
								onClick={e => {
									e.stopPropagation()
									if (group === "main") moveCard({ group: "main", idx }, "closing", burst.closing.length)
									else moveCard({ group: "closing", idx }, "main", burst.frames.length)
								}}
								className="flex h-5 w-5 items-center justify-center rounded text-white/90 hover:bg-white/15 cursor-pointer"
							>
								{group === "main" ? <ArrowDownToLine className="h-3 w-3 text-primary" /> : <ArrowUpToLine className="h-3 w-3 text-sky-300" />}
							</button>
							<button
								type="button"
								title="Remove card"
								onClick={e => {
									e.stopPropagation()
									onUnplace(card.items.map(x => x.id))
								}}
								className="flex h-5 w-5 items-center justify-center rounded text-white/80 hover:bg-destructive/80 hover:text-white cursor-pointer"
							>
								<X className="h-3 w-3" />
							</button>
						</div>
					</div>
				</div>

				<div className="mt-1.5 flex items-center justify-between gap-1 px-0.5">
					<span className="truncate text-[10px] font-medium text-foreground">
						{validItems.length > 1 ? `${validItems.length} images` : primaryLib?.filename ?? "Empty"}
					</span>
					{closingScale ? (
						<span className="font-mono text-[9px] font-semibold text-primary tabular-nums">{Math.round(closingScale * 100)}%</span>
					) : beatTime !== null ? (
						<span className="font-mono text-[9px] text-muted-foreground tabular-nums">{beatTime.toFixed(1)}s</span>
					) : null}
				</div>
			</div>
		)
	}

	return (
		<>
			<div aria-live="polite" className="sr-only">
				{liveAnnouncement}
			</div>

			{/* ZONE 1: Left Collapsible + Resizable Burst & Closing Filmstrip Rail (mirrors FrameEditor Zone 1) */}
			{railOpen && (
				<>
					<aside style={{ width: railWidth }} className="hidden shrink-0 flex-col bg-card/60 lg:flex">
						<div className="flex items-center justify-between border-b border-border/60 px-2.5 py-2 text-[11px] font-medium text-muted-foreground">
							<span>Burst</span>
							<span className="tabular-nums">
								<span className="text-sky-300">{burst.frames.length}</span>+{burst.closing.length}
							</span>
						</div>

						<div className="flex-1 overflow-y-auto p-1.5 space-y-2">
							{/* Main Burst group */}
							<div
								onDragOver={e => {
									e.preventDefault()
									setDropHint(null)
									setDropZoneGroup("main")
								}}
								onDragLeave={e => {
									if (!e.currentTarget.contains(e.relatedTarget as Node)) {
										setDropHint(null)
										setDropZoneGroup(null)
									}
								}}
								onDrop={e => handleSectionDrop(e, "main")}
								className={cn("space-y-1 rounded-lg transition-colors", dropZoneGroup === "main" && "bg-sky-500/10 ring-1 ring-sky-400/50")}
							>
								<div className="flex items-center justify-between px-1.5 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
									<span>Main Burst</span>
									<span className="font-mono tabular-nums">{burst.frames.length}/{BURST_MAIN_TARGET}</span>
								</div>
								{burst.frames.map((card, idx) => renderRailRow(card, "main", idx))}
								{burst.frames.length === 0 && (
									<div className="rounded-md border border-dashed border-border px-2 py-3 text-center text-[10px] text-muted-foreground">
										Drop shots here
									</div>
								)}
							</div>

							{/* Closing Stack (Last 4) group */}
							<div
								onDragOver={e => {
									e.preventDefault()
									setDropHint(null)
									setDropZoneGroup("closing")
								}}
								onDragLeave={e => {
									if (!e.currentTarget.contains(e.relatedTarget as Node)) {
										setDropHint(null)
										setDropZoneGroup(null)
									}
								}}
								onDrop={e => handleSectionDrop(e, "closing")}
								className={cn(
									"space-y-1 rounded-lg border border-primary/30 bg-primary/[0.04] p-1 transition-colors",
									dropZoneGroup === "closing" && "border-primary bg-primary/12"
								)}
							>
								<div className="flex items-center justify-between px-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
									<span className="flex items-center gap-1">
										<Crown className="h-2.5 w-2.5" />
										Closing 4
									</span>
									<span className="font-mono tabular-nums">{burst.closing.length}/{BURST_CLOSING_TARGET}</span>
								</div>
								{burst.closing.map((card, idx) => renderRailRow(card, "closing", idx))}
								{Array.from({ length: Math.max(0, BURST_CLOSING_TARGET - burst.closing.length) }, (_, ei) => (
									<div
										key={`rail-closing-empty-${ei}`}
										className="rounded-md border border-dashed border-primary/30 px-2 py-2 text-center font-mono text-[10px] text-primary/70"
									>
										C{burst.closing.length + ei + 1} · Drop here
									</div>
								))}
							</div>
						</div>

						{/* Footer link back to Main Timeline (symmetric with Main Timeline rail footer!) */}
						<div className="shrink-0 border-t border-border/60 p-1.5">
							<button
								type="button"
								onClick={onJumpToMainTimeline}
								className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
							>
								<span>Main Timeline</span>
								<span className="font-mono text-[10px] tabular-nums">{mainFrameCount}</span>
							</button>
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
							<div className="space-y-2">
								<div className="flex items-center justify-between">
									<h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Layout</h2>
									<span className="text-[11px] text-muted-foreground tabular-nums">
										{selectedCardItems.length} images · still card
									</span>
								</div>
								<div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
									{cardLayout.presets.map(p => {
										const active = p.kind === cardLayout.kind
										return (
											<button
												key={p.kind}
												type="button"
												aria-pressed={active}
												onClick={() =>
													updateSelectedCard(card => {
														const next = { ...(card.layout ?? {}), kind: p.kind }
														if (isBubbleLayout(p.kind)) {
															const defaults = defaultBubbles(p.kind)
															next.bubbles = defaults.map((d, i) => ({ ...d, ...(cardLayout.bubbles[i] ?? {}) }))
														} else {
															delete next.bubbles
														}
														card.layout = next
													})
												}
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
						) : (
							<div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border/80 bg-background/50 px-2.5 py-2">
								<span className="text-[11px] text-muted-foreground">Single image · add a 2nd?</span>
								<div className="flex items-center gap-1">
									{selection.idx < selectedList.length - 1 && (
										<Button variant="secondary" size="xs" onClick={() => pairWithNextCard(selection.group, selection.idx)}>
											<Combine className="h-3 w-3" />
											Pair next
										</Button>
									)}
									<Button variant="secondary" size="xs" onClick={onToggleLibrary}>
										<ImagePlus className="h-3 w-3" />
										Library
									</Button>
								</div>
							</div>
						)
					)}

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
										onDragOver={e => {
											if (e.dataTransfer.types.includes("application/x-rewind-burst-card")) return
											e.preventDefault()
											setDropIntoCardPanel(true)
										}}
										onDragLeave={e => {
											if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropIntoCardPanel(false)
										}}
										onDrop={e => {
											setDropIntoCardPanel(false)
											if (e.dataTransfer.types.includes("application/x-rewind-burst-card")) return
											e.preventDefault()
											try {
												const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
												if (ids.length) onPlaceInBurst(ids, { group: selection.group, mode: "pair", idx: selection.idx })
											} catch {}
										}}
										className={cn(
											"space-y-1.5 rounded-lg transition-colors",
											dropIntoCardPanel && "ring-1 ring-primary/60 bg-primary/5 p-1"
										)}
									>
										{selectedCardItems.map((x, idx) => {
											const m = byId.get(x.id)
											if (!m) return null
											const isSlotSelected = selectedSlot === idx
											const role = cardIsBubble ? (idx === 0 ? "Main" : `B${idx}`) : String(idx + 1)
											return (
												<div
													key={x.id}
													onDoubleClick={() => onOpenViewer(x.id)}
													className={cn(
														"group flex items-center gap-1.5 rounded-lg border p-1.5 transition-colors",
														isSlotSelected
															? "border-primary/70 bg-primary/10"
															: "border-border/70 bg-background/70 hover:border-zinc-600 hover:bg-accent/40"
													)}
												>
													<GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
													<button
														type="button"
														aria-pressed={isSlotSelected}
														onClick={() => setSelectedSlot(idx)}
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
																<span>· {m.width > m.height * 1.15 ? "Landscape" : m.height > m.width * 1.15 ? "Portrait" : "Square"}</span>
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
															<TooltipContent>Remove from burst (back to unplaced)</TooltipContent>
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
											{cardIsBubble ? (selectedSlot === 0 ? "Main" : `B${selectedSlot}`) : `#${selectedSlot + 1}`}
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
													const next = clampBubble({ ...displayBubble.bubble, size: v / 100 }, CARD_ASPECT)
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
														const next = clampBubble({ ...displayBubble.bubble, x: 0.5 }, CARD_ASPECT)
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

					{/* Burst Notes (identical to Frame Notes in FrameEditor) */}
					<div className="mt-4 space-y-1.5">
						<label htmlFor="burst-notes" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
							Burst Notes
						</label>
						<textarea
							id="burst-notes"
							rows={3}
							value={burst.notes}
							onChange={e => {
								const skip = notesDirtyRef.current
								notesDirtyRef.current = true
								onMutateBurst(d => {
									d.notes = e.target.value
								}, skip)
							}}
							onBlur={() => {
								notesDirtyRef.current = false
							}}
							placeholder="Notes for later: burst pace, closing hero picks, pattern ideas…"
							className="w-full resize-y rounded-lg border border-border bg-background/80 px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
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
						<button
							type="button"
							role="tab"
							aria-selected={stageMode === "board"}
							onClick={() => setStageMode("board")}
							className={cn(
								"pressable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer",
								stageMode === "board" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
							)}
						>
							<LayoutGrid className="h-3 w-3" />
							<span>All Cards</span>
						</button>
					</div>

					{beatInfo && (
						<div className="flex items-center gap-2 rounded-full border border-border/80 bg-card/80 px-3 py-1 text-[11px] backdrop-blur-md">
							<Music className={cn("h-3 w-3", beatInfo.isClosing ? "text-primary" : "text-sky-400")} />
							<span className="font-medium text-foreground tabular-nums">{beatInfo.label}</span>
							<span
								className={cn(
									"rounded px-1.5 py-px font-mono text-[10px] font-semibold tabular-nums",
									beatInfo.isClosing ? "bg-primary/15 text-primary" : "bg-sky-500/15 text-sky-300"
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
											aspectRatio={CARD_ASPECT}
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
										<Button
											variant="ghost"
											size="xs"
											onClick={() => {
												if (selection.group === "main") moveCard(selection, "closing", burst.closing.length)
												else moveCard(selection, "main", burst.frames.length)
											}}
											className="rounded-full px-2.5"
										>
											{selection.group === "main" ? (
												<>
													<Crown className="h-3 w-3 text-primary" />
													<span>Move to Closing 4</span>
												</>
											) : (
												<>
													<ArrowUpToLine className="h-3 w-3 text-sky-300" />
													<span>Move to Main Burst</span>
												</>
											)}
										</Button>
									</TooltipTrigger>
									<TooltipContent>
										{selection.group === "main" ? "Promote into the last 4 hero closing frames" : "Move back into the 24-card burst body"}
									</TooltipContent>
								</Tooltip>

								{selection.idx < selectedList.length - 1 && (
									<>
										<div className="h-3.5 w-px bg-border" />
										<Tooltip>
											<TooltipTrigger asChild>
												<Button
													variant="ghost"
													size="xs"
													onClick={() => pairWithNextCard(selection.group, selection.idx)}
													className="rounded-full px-2.5"
												>
													<Combine className="h-3 w-3" />
													<span>Pair Next</span>
												</Button>
											</TooltipTrigger>
											<TooltipContent>Combine the next card into this frame (2 images in 1 card)</TooltipContent>
										</Tooltip>
									</>
								)}

								<div className="h-3.5 w-px bg-border" />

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
				) : stageMode === "stage" ? (
					/* Stage Mode 2: Full-Height 9:16 Burst Pattern & Placement Stage */
					<BurstStageCanvas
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
				) : (
					/* Stage Mode 3: All Cards Spatial Board (Main Burst 24 + Separated Closing 4) */
					<div className="w-full flex-1 overflow-y-auto px-1 pb-2 space-y-5">
						<div
							onDragOver={e => {
								e.preventDefault()
								setDropHint(null)
								setDropZoneGroup("main")
							}}
							onDragLeave={e => {
								if (!e.currentTarget.contains(e.relatedTarget as Node)) {
									setDropHint(null)
									setDropZoneGroup(null)
								}
							}}
							onDrop={e => handleSectionDrop(e, "main")}
							className={cn(
								"rounded-2xl border border-border/70 bg-card/55 p-3.5 backdrop-blur-sm transition-colors",
								dropZoneGroup === "main" && "border-sky-400/60 bg-sky-500/[0.06]"
							)}
						>
							<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<Sparkles className="h-3.5 w-3.5 text-sky-400" />
									<span className="text-xs font-semibold text-foreground">Main Burst</span>
									<span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300 tabular-nums">
										{burst.frames.length} / {BURST_MAIN_TARGET}
									</span>
								</div>
								<span className="text-[10px] text-muted-foreground">
									Drag to reorder · double-click to edit · drop library photo on center to pair
								</span>
							</div>

							{burst.frames.length === 0 ? (
								<div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
									<p className="text-xs text-muted-foreground">No main burst cards yet</p>
									<Button variant="secondary" size="xs" onClick={onToggleLibrary}>
										<ImagePlus className="h-3 w-3" />
										Open Media Library
									</Button>
								</div>
							) : (
								<div className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2.5">
									{burst.frames.map((card, idx) => renderBoardCard(card, "main", idx))}
								</div>
							)}
						</div>

						<div
							onDragOver={e => {
								e.preventDefault()
								setDropHint(null)
								setDropZoneGroup("closing")
							}}
							onDragLeave={e => {
								if (!e.currentTarget.contains(e.relatedTarget as Node)) {
									setDropHint(null)
									setDropZoneGroup(null)
								}
							}}
							onDrop={e => handleSectionDrop(e, "closing")}
							className={cn(
								"rounded-2xl border border-primary/35 bg-primary/[0.05] p-3.5 backdrop-blur-sm transition-colors",
								dropZoneGroup === "closing" && "border-primary bg-primary/12"
							)}
						>
							<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<Crown className="h-3.5 w-3.5 text-primary" />
									<span className="text-xs font-semibold text-foreground">Closing Stack · Last 4 Hero Frames</span>
									<span className="rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary tabular-nums">
										{burst.closing.length} / {BURST_CLOSING_TARGET}
									</span>
								</div>
								<span className="text-[11px] text-muted-foreground">Overlays on top of {year} &amp; the burst</span>
							</div>

							<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
								{burst.closing.map((card, idx) => renderBoardCard(card, "closing", idx))}
								{Array.from({ length: Math.max(0, BURST_CLOSING_TARGET - burst.closing.length) }, (_, ei) => {
									const slotNum = burst.closing.length + ei + 1
									return (
										<div
											key={`board-empty-closing-${slotNum}`}
											className="flex aspect-[580/760] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-primary/35 bg-background/40 p-3 text-center text-muted-foreground"
										>
											<span className="font-mono text-xs font-bold text-primary/80">C{slotNum}</span>
											<span className="text-[10px]">Drag card or photo here</span>
										</div>
									)
								})}
							</div>
						</div>
					</div>
				)}
			</section>
		</>
	)
}
