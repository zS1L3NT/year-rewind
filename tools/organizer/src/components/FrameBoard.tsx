import { AlertTriangle, CalendarClock, CheckCircle2, Crown, Film, MapPin, Sparkles, Timer, Trash2, User } from "lucide-react"
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import {
	BURST_ASPECT,
	CLOSING_ASPECT,
	BURST_CLOSING_TARGET,
	BURST_MAIN_TARGET,
	burstCardAsFrame,
	CLOSING_POSES,
	normalizeBurst,
	sortBurstCardsByDate
} from "@/lib/burst"
import { analyzeTimelineDates, formatOutlierReason, formatShortDate } from "@/lib/frameDates"
import {
	DEFAULT_AVATAR_FOCUS,
	DEFAULT_AVATAR_ZOOM,
	formatObjectPosition,
	getAvatarConfig,
	getIntroCard,
	getIntroDefaults,
	getIntroScrollFlicks,
	HIGHLIGHT_GRID_INDICES,
	introScrollTotalDistance,
	RECENT_DAY_GRID_INDICES,
	resolveIntroCardItem,
	resolveText,
	SECOND_ALBUM_GRID_INDEX
} from "@/lib/intro"
import { analyzeFrameTiming, MAIN_BEATS, OUTRO_BEATS, RAPID_BEATS, REWIND_TOTAL_DURATION } from "@/lib/rewindTiming"
import { BURST, CLOSING, type BurstCard, type FrameKey, type LibraryItem, type NormalizedBurst, type Plan } from "@/lib/types"
import { useFlipSort } from "@/lib/useFlipSort"
import { cn, mediaSrc, pad } from "@/lib/utils"
import type { BurstSelection } from "./BurstStagePreview"
import { FrameCanvas } from "./FrameCanvas"

interface FrameBoardProps {
	plan: Plan
	year: string
	items: LibraryItem[]
	byId: Map<string, LibraryItem>
	hasCustomAvatar: boolean
	avatarVersion: string | null
	nextEmptyFrame: number
	onOpenIntro: (mode?: "cards" | "timing") => void
	onOpenFrame: (key: FrameKey, burstSel?: BurstSelection) => void
	onPlace: (ids: string[], dest: FrameKey) => void
	onInsertFrameWithItems: (ids: string[], insertAt: number) => void
	onMoveFrame: (from: number, at: number, where: "over" | "gap-before" | "gap-after") => void
	onMutateBurst: (fn: (burst: NormalizedBurst) => void) => void
	onPlaceInBurst: (ids: string[], target: { group: "main" | "closing"; mode: "insert" | "pair"; idx?: number }) => void
}

type DragBurstPayload = { group: "main" | "closing"; idx: number }
type BurstDropHint = { group: "main" | "closing"; idx: number; mode: "before" | "after" | "pair" }

export function FrameBoard({
	plan,
	year,
	items,
	byId,
	hasCustomAvatar,
	avatarVersion,
	nextEmptyFrame,
	onOpenIntro,
	onOpenFrame,
	onPlace,
	onInsertFrameWithItems,
	onMoveFrame,
	onMutateBurst,
	onPlaceInBurst
}: FrameBoardProps) {
	const [dragFrame, setDragFrame] = useState<number | null>(null)
	const [frameDropTarget, setFrameDropTarget] = useState<{ idx: number; spot: "over" | "gap-before" | "gap-after" } | null>(null)

	const [dragBurst, setDragBurst] = useState<DragBurstPayload | null>(null)
	const [burstDropHint, setBurstDropHint] = useState<BurstDropHint | null>(null)
	const [burstDropGroup, setBurstDropGroup] = useState<"main" | "closing" | null>(null)
	const [showDateCurve, setShowDateCurve] = useState(false)

	const target = plan.target ?? MAIN_BEATS.length
	const burst = useMemo(() => normalizeBurst(plan.burst), [plan.burst])
	const { containerRef: boardRef, recordGrab, capture: captureFlip } = useFlipSort(plan)
	const judderByFrame = useMemo(
		() => plan.frames.map((f, i) => analyzeFrameTiming(f, byId, i).hasJudder),
		[plan.frames, byId]
	)
	const dateAnalysis = useMemo(
		() => analyzeTimelineDates(plan.frames, byId, target, year),
		[plan.frames, byId, target, year]
	)
	const filledCount = plan.frames.filter(f => f.items.length > 0).length
	const doneCount = plan.frames.filter(f => f.done).length
	const deletedMediaIndices = useMemo(
		() => plan.frames.reduce<number[]>((acc, f, i) => (f.removedMedia?.length ? [...acc, i] : acc), []),
		[plan.frames]
	)
	const burstDoneCount = burst.frames.filter(c => c.done).length
	const closingDoneCount = burst.closing.filter(c => c.done).length

	const introPreview = useMemo(() => {
		const defaults = getIntroDefaults(year, items.length)
		const intro = plan.intro
		const avatarCfg = getAvatarConfig(intro)
		const heroFirst = plan.frames[0]?.items.find(x => byId.has(x.id))
		const heroLib = heroFirst ? byId.get(heroFirst.id) : undefined
		const heroSrc = heroLib ? mediaSrc(heroLib.thumb) : "/rewind-assets/placeholders/p01.jpg"
		const avatarLib = avatarCfg.itemId ? byId.get(avatarCfg.itemId) : undefined
		const avatarSrc = avatarLib
			? mediaSrc(avatarLib.thumb)
			: hasCustomAvatar
				? `/rewind-assets/avatar.jpg${avatarVersion ? `?v=${avatarVersion}` : ""}`
				: heroSrc
		const secondCard = getIntroCard(intro, "secondAlbum")
		const secondLib = resolveIntroCardItem(secondCard, byId, items, SECOND_ALBUM_GRID_INDEX)
		const cards = [
			{ title: resolveText(intro?.heroAlbumTitle, defaults.heroAlbumTitle), src: heroSrc },
			{
				title: resolveText(secondCard.title, defaults.secondAlbumTitle),
				src: secondLib ? mediaSrc(secondLib.thumb) : heroSrc
			},
			...defaults.highlightTitles.map((t, i) => {
				const c = getIntroCard(intro, "highlights", i)
				const m = resolveIntroCardItem(c, byId, items, HIGHLIGHT_GRID_INDICES[i])
				return { title: resolveText(c.title, t), src: m ? mediaSrc(m.thumb) : heroSrc }
			}),
			...defaults.recentDayTitles.map((t, i) => {
				const c = getIntroCard(intro, "recentDays", i)
				const m = resolveIntroCardItem(c, byId, items, RECENT_DAY_GRID_INDICES[i])
				return { title: resolveText(c.title, t), src: m ? mediaSrc(m.thumb) : heroSrc }
			})
		]
		return {
			coverTitle: resolveText(intro?.coverTitle, defaults.coverTitle),
			coverSubtitle: resolveText(intro?.coverSubtitle, defaults.coverSubtitle),
			handle: resolveText(intro?.handle, defaults.handle),
			avatarSrc,
			avatarPos: formatObjectPosition(avatarCfg.focus, DEFAULT_AVATAR_FOCUS),
			avatarZoom: avatarCfg.zoom ?? DEFAULT_AVATAR_ZOOM,
			flicks: getIntroScrollFlicks(intro),
			cards
		}
	}, [plan.intro, plan.frames, year, items, byId, hasCustomAvatar, avatarVersion])

	const frameFlipId = (idx: number) => {
		const f = plan.frames[idx]
		return f?.items.length ? `f:${f.items.map(x => x.id).join("+")}` : `f-empty:${idx}`
	}
	const burstFlipId = (card: BurstCard, group: "main" | "closing", idx: number) =>
		card.items.length ? `b:${card.items.map(x => x.id).join("+")}` : `b-empty:${group}:${idx}`

	const spotForFrame = (e: React.DragEvent, el: HTMLElement): "over" | "gap-before" | "gap-after" => {
		const r = el.getBoundingClientRect()
		const x = (e.clientX - r.left) / Math.max(1, r.width)
		return x < 0.25 ? "gap-before" : x > 0.75 ? "gap-after" : "over"
	}

	const clearBurstDrag = () => {
		setDragBurst(null)
		setBurstDropHint(null)
		setBurstDropGroup(null)
	}

	const burstDropMode = (e: React.DragEvent, el: HTMLElement, isCardReorder: boolean): "before" | "after" | "pair" => {
		const r = el.getBoundingClientRect()
		const frac = (e.clientX - r.left) / Math.max(1, r.width)
		if (isCardReorder) return frac < 0.5 ? "before" : "after"
		if (frac < 0.25) return "before"
		if (frac > 0.75) return "after"
		return "pair"
	}

	const moveBurstCard = (from: DragBurstPayload, toGroup: "main" | "closing", insertIdx: number, dropEvent?: React.DragEvent) => {
		const srcList = from.group === "main" ? burst.frames : burst.closing
		const movedCard = srcList[from.idx]
		if (movedCard) captureFlip(burstFlipId(movedCard, from.group, from.idx), dropEvent)
		onMutateBurst(draft => {
			const src = from.group === "main" ? draft.frames : draft.closing
			const dst = toGroup === "main" ? draft.frames : draft.closing
			if (from.idx < 0 || from.idx >= src.length) return
			if (from.group === toGroup) {
				const targetIdx = from.idx < insertIdx ? insertIdx - 1 : insertIdx
				if (targetIdx === from.idx || targetIdx < 0 || targetIdx >= src.length) return
				const [moved] = src.splice(from.idx, 1)
				src.splice(targetIdx, 0, moved)
				return
			}
			const [moved] = src.splice(from.idx, 1)
			if (toGroup === "closing") delete moved.placement
			if (toGroup === "main") {
				draft.frames = sortBurstCardsByDate([...draft.frames, moved], byId)
			} else {
				dst.splice(Math.max(0, Math.min(dst.length, insertIdx)), 0, moved)
			}
		})
	}

	const handleBurstSectionDrop = (e: React.DragEvent, group: "main" | "closing") => {
		if (dragFrame !== null) return
		e.preventDefault()
		const rawCard = e.dataTransfer.getData("application/x-rewind-burst-card")
		const activeHint = group === "closing" && burstDropHint?.group === group ? burstDropHint : null
		clearBurstDrag()
		const dstLen = group === "main" ? burst.frames.length : burst.closing.length
		const insertIdx = activeHint ? (activeHint.mode === "before" ? activeHint.idx : activeHint.idx + 1) : undefined
		if (rawCard !== "") {
			try {
				const payload = JSON.parse(rawCard) as DragBurstPayload
				if (group === "main" && payload.group === "main") return
				moveBurstCard(payload, group, insertIdx ?? dstLen, e)
			} catch {}
			return
		}
		try {
			const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
			if (!ids.length) return
			if (activeHint?.mode === "pair") onPlaceInBurst(ids, { group, mode: "pair", idx: activeHint.idx })
			else onPlaceInBurst(ids, { group, mode: "insert", idx: group === "main" ? undefined : insertIdx })
		} catch {}
	}

	const renderBurstCard = (card: BurstCard, group: "main" | "closing", idx: number) => {
		const validItems = card.items.filter(x => byId.has(x.id))
		const primaryLib = validItems[0] ? byId.get(validItems[0].id) : undefined
		const isDragging = dragBurst?.group === group && dragBurst.idx === idx
		const isBefore = burstDropHint?.group === group && burstDropHint.idx === idx && burstDropHint.mode === "before"
		const isAfter = burstDropHint?.group === group && burstDropHint.idx === idx && burstDropHint.mode === "after"
		const isPair = burstDropHint?.group === group && burstDropHint.idx === idx && burstDropHint.mode === "pair"
		const hasCustomStill = validItems.some(x => x.stillTime !== undefined)
		const beatTime = group === "main" ? (RAPID_BEATS[idx] ?? null) : (OUTRO_BEATS[idx] ?? null)
		const closingScale = group === "closing" ? CLOSING_POSES[idx]?.scale : undefined

		return (
			<div
				key={`board-${group}-${idx}-${validItems[0]?.id ?? "empty"}`}
				data-flip-id={burstFlipId(card, group, idx)}
				role="button"
				tabIndex={0}
				aria-label={group === "closing" ? `Closing C${idx + 1}` : `Burst #${pad(idx + 1)}`}
				draggable
				onClick={() => onOpenFrame(group === "closing" ? CLOSING : BURST, { group, idx })}
				onKeyDown={e => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault()
						onOpenFrame(group === "closing" ? CLOSING : BURST, { group, idx })
					}
				}}
				onDragStart={e => {
					recordGrab(e)
					setDragBurst({ group, idx })
					e.dataTransfer.setData("application/x-rewind-burst-card", JSON.stringify({ group, idx }))
					e.dataTransfer.setData("application/x-rewind-slot", String(idx))
					e.dataTransfer.setData("text/plain", JSON.stringify(card.items.map(x => x.id)))
					e.dataTransfer.effectAllowed = "move"
				}}
				onDragEnd={clearBurstDrag}
				onDragOver={
					group === "closing"
						? e => {
								if (dragFrame !== null) return
								e.preventDefault()
								e.stopPropagation()
								const isCardReorder = dragBurst !== null || e.dataTransfer.types.includes("application/x-rewind-burst-card")
								const mode = burstDropMode(e, e.currentTarget, isCardReorder)
								setBurstDropGroup(prev => (prev === null ? prev : null))
								if (dragBurst && dragBurst.group === group) {
									const insertIdx = mode === "before" ? idx : idx + 1
									if (insertIdx === dragBurst.idx || insertIdx === dragBurst.idx + 1) {
										setBurstDropHint(prev => (prev === null ? prev : null))
										return
									}
								}
								setBurstDropHint(prev => (prev?.group === group && prev.idx === idx && prev.mode === mode ? prev : { group, idx, mode }))
							}
						: undefined
				}
				onDrop={
					group === "closing"
						? e => {
								if (dragFrame !== null) return
								e.preventDefault()
								e.stopPropagation()
								const rawCard = e.dataTransfer.getData("application/x-rewind-burst-card")
								const isCardReorder = rawCard !== ""
								const mode = burstDropMode(e, e.currentTarget, isCardReorder)
								clearBurstDrag()
								if (isCardReorder) {
									try {
										moveBurstCard(JSON.parse(rawCard) as DragBurstPayload, group, mode === "before" ? idx : idx + 1, e)
									} catch {}
									return
								}
								try {
									const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
									if (!ids.length) return
									if (mode === "pair") onPlaceInBurst(ids, { group, mode: "pair", idx })
									else onPlaceInBurst(ids, { group, mode: "insert", idx: mode === "before" ? idx : idx + 1 })
								} catch {}
							}
						: undefined
				}
				className={cn(
					"group relative flex cursor-pointer flex-col rounded-xl border p-1.5 transition-colors hover:bg-accent/50",
					isPair
						? group === "closing"
							? "border-pink-400 bg-pink-500/12"
							: "border-sky-400 bg-sky-500/12"
						: "border-transparent hover:border-border/80",
					isDragging && "opacity-35"
				)}
			>
				{isBefore && (
					<div
						className={cn(
							"pointer-events-none absolute -left-2 inset-y-1 z-20 w-1 rounded-full",
							group === "closing" ? "bg-pink-400" : "bg-sky-400"
						)}
					/>
				)}
				{isAfter && (
					<div
						className={cn(
							"pointer-events-none absolute -right-2 inset-y-1 z-20 w-1 rounded-full",
							group === "closing" ? "bg-pink-400" : "bg-sky-400"
						)}
					/>
				)}

				<div
					style={{ aspectRatio: group === "closing" ? CLOSING_ASPECT : BURST_ASPECT }}
					className={cn(
						"relative w-full overflow-hidden rounded-lg bg-black ring-1 ring-white/10 transition-transform duration-150 group-hover:ring-white/25",
						card.done && "ring-emerald-400/50",
						!card.done && card.removedMedia?.length && "ring-red-400/75"
					)}
				>
					<FrameCanvas frame={burstCardAsFrame(card)} byId={byId} stillOnly aspectRatio={group === "closing" ? CLOSING_ASPECT : BURST_ASPECT} />

					{isPair && (
						<div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
							<span
								className={cn(
									"rounded-md px-2 py-0.5 text-[10px] font-bold text-black shadow",
									group === "closing" ? "bg-pink-400" : "bg-sky-400"
								)}
							>
								+ Pair
							</span>
						</div>
					)}

					<div className="pointer-events-none absolute right-1.5 top-1.5 z-[6] flex items-center gap-1">
						{card.removedMedia?.length ? (
							<span
								title={`Media deleted from Apple Photos: ${card.removedMedia.join(", ")}`}
								className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-white shadow-md"
							>
								<Trash2 className="h-3 w-3" />
							</span>
						) : null}
						{hasCustomStill && (
							<span className="flex h-4 w-4 items-center justify-center rounded bg-black/80 text-sky-300 shadow">
								<Film className="h-2.5 w-2.5" />
							</span>
						)}
						{group === "main" && card.placement && (
							<span className="flex h-4 w-4 items-center justify-center rounded bg-black/80 text-sky-300 shadow">
								<MapPin className="h-2.5 w-2.5" />
							</span>
						)}
						{card.done && (
							<span
								title="Marked done"
								className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-black shadow-md"
							>
								<CheckCircle2 className="h-3.5 w-3.5" />
							</span>
						)}
					</div>
				</div>

				<div className="mt-1.5 flex items-baseline gap-1.5 px-0.5 text-xs">
					<span className={cn("font-mono font-semibold tabular-nums", group === "closing" ? "text-pink-300" : "text-foreground")}>
						{group === "closing" ? `C${idx + 1}` : pad(idx + 1)}
					</span>
					<span className="min-w-0 flex-1 truncate text-muted-foreground">
						{validItems.length > 1 ? `${validItems.length} images` : primaryLib?.filename ?? ""}
					</span>
					{validItems.length > 1 ? (
						<span className={cn("font-mono text-[11px] font-semibold tabular-nums", group === "closing" ? "text-pink-300" : "text-sky-300")}>
							{validItems.length}
						</span>
					) : closingScale ? (
						<span className="font-mono text-[10px] font-semibold text-pink-300/90 tabular-nums">{Math.round(closingScale * 100)}%</span>
					) : beatTime !== null ? (
						<span className="font-mono text-[10px] text-muted-foreground tabular-nums">{beatTime.toFixed(1)}s</span>
					) : null}
				</div>
			</div>
		)
	}

	return (
		<div ref={boardRef} className="flex-1 overflow-y-auto bg-card/40 p-4 space-y-5">
			{/* SECTION 0: Intro (Act 1) */}
			<section className="rounded-2xl border border-border/80 bg-card/70 p-3.5">
				<div className="mb-3 flex flex-wrap items-center gap-2 px-1">
					<User className="h-3.5 w-3.5 text-violet-400" />
					<h2 className="text-xs font-semibold text-foreground">Intro · Library & Collections</h2>
					<span className="text-xs text-muted-foreground tabular-nums">
						{introPreview.coverTitle} · {introPreview.coverSubtitle} · {introPreview.handle}
					</span>
					<div className="ml-auto flex items-center gap-2">
						<Button variant="secondary" size="xs" onClick={() => onOpenIntro("timing")}>
							<Timer className="h-3 w-3 text-sky-400" />
							<span>
								Scroll Timing ({introPreview.flicks.length} · {introScrollTotalDistance(introPreview.flicks)}px)
							</span>
						</Button>
						<span className="font-mono text-[11px] text-muted-foreground tabular-nums">
							0.0s – {MAIN_BEATS[0].toFixed(1)}s
						</span>
					</div>
				</div>

				<div
					role="button"
					tabIndex={0}
					onClick={() => onOpenIntro("cards")}
					onKeyDown={e => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault()
							onOpenIntro("cards")
						}
					}}
					className="group flex flex-wrap items-center gap-3 rounded-xl border border-border/60 bg-background/50 p-2.5 transition-colors hover:border-violet-400/50 hover:bg-accent/40 cursor-pointer"
				>
					<div className="flex items-center gap-2.5 pr-2 border-r border-border/60">
						<div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-white/25 bg-black">
							<img
								src={introPreview.avatarSrc}
								alt=""
								style={{
									objectPosition: introPreview.avatarPos,
									transformOrigin: introPreview.avatarPos,
									transform: introPreview.avatarZoom > 1 ? `scale(${introPreview.avatarZoom})` : undefined
								}}
								className="h-full w-full object-cover"
							/>
						</div>
						<div className="min-w-0">
							<div className="text-xs font-semibold text-foreground">{introPreview.handle}</div>
							<div className="text-[11px] text-muted-foreground">Profile & text</div>
						</div>
					</div>

					<div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
						{introPreview.cards.map((c, idx) => (
							<div key={idx} className="flex shrink-0 items-center gap-1.5 rounded-lg border border-border/50 bg-card/70 p-1 pr-2">
								<div className="h-8 w-8 overflow-hidden rounded-md bg-black">
									<img src={c.src} alt="" className="h-full w-full object-cover" />
								</div>
								<span className="max-w-[92px] truncate text-[11px] font-medium text-foreground/90">{c.title}</span>
							</div>
						))}
					</div>
				</div>
			</section>

			{/* SECTION 1: Main Timeline (Act 2) */}
			<section
				onDragOver={e => {
					if (dragBurst !== null) return
					e.preventDefault()
				}}
				onDragLeave={e => {
					if (!e.currentTarget.contains(e.relatedTarget as Node)) setFrameDropTarget(null)
				}}
				onDrop={e => {
					if (dragBurst !== null) return
					e.preventDefault()
					const targetSpot = frameDropTarget
					setFrameDropTarget(null)
					if (dragFrame !== null) {
						const from = dragFrame
						setDragFrame(null)
						if (!targetSpot) return
						captureFlip(frameFlipId(from), e)
						onMoveFrame(from, targetSpot.idx, targetSpot.spot)
						return
					}
					try {
						const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
						if (!ids.length) return
						if (!targetSpot) {
							captureFlip()
							onInsertFrameWithItems(ids, plan.frames.length)
							return
						}
						if (targetSpot.spot === "over") onPlace(ids, targetSpot.idx)
						else {
							captureFlip()
							onInsertFrameWithItems(ids, targetSpot.idx + (targetSpot.spot === "gap-after" ? 1 : 0))
						}
					} catch {}
				}}
				className="rounded-2xl border border-border/80 bg-card/70 p-3.5"
			>
				<div className="mb-3 flex flex-wrap items-center gap-2 px-1">
					<Film className="h-3.5 w-3.5 text-primary" />
					<h2 className="text-xs font-semibold text-foreground">Main Timeline</h2>
					<span className="text-xs text-muted-foreground tabular-nums">
						{filledCount}/{plan.frames.length} frames
						{doneCount > 0 ? ` · ${doneCount} done` : ""}
					</span>
					{deletedMediaIndices.length > 0 && (
						<button
							type="button"
							onClick={() => onOpenFrame(deletedMediaIndices[0])}
							title={`Media was deleted from ${deletedMediaIndices.map(i => `#${pad(i + 1)}`).join(", ")} — click to inspect`}
							className="pressable inline-flex items-center gap-1 rounded-full border border-red-400/50 bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300 transition-colors hover:bg-red-500/25 cursor-pointer"
						>
							<Trash2 className="h-3 w-3" />
							<span className="tabular-nums">
								{deletedMediaIndices.length} media deleted
							</span>
						</button>
					)}
					<button
						type="button"
						aria-pressed={showDateCurve}
						onClick={() => setShowDateCurve(v => !v)}
						title={
							dateAnalysis.outlierIndices.length > 0
								? `${dateAnalysis.outlierIndices.length} frame${dateAnalysis.outlierIndices.length === 1 ? "" : "s"} out of date order — click to ${showDateCurve ? "hide" : "inspect"} date curve`
								: `All frame dates are in order — click to ${showDateCurve ? "hide" : "inspect"} date curve`
						}
						className={cn(
							"pressable inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
							dateAnalysis.outlierIndices.length > 0
								? "border-amber-400/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
								: "border-border/70 bg-secondary/50 text-muted-foreground hover:text-foreground",
							showDateCurve && "ring-1 ring-amber-400/40"
						)}
					>
						<CalendarClock className="h-3 w-3" />
						<span className="tabular-nums">
							{dateAnalysis.outlierIndices.length > 0
								? `${dateAnalysis.outlierIndices.length} date ${dateAnalysis.outlierIndices.length === 1 ? "jump" : "jumps"}`
								: "Dates in order"}
						</span>
					</button>
					<span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">{MAIN_BEATS[0].toFixed(1)}s – {RAPID_BEATS[0].toFixed(1)}s</span>
				</div>

				{showDateCurve && (() => {
					const activeCount = Math.min(plan.frames.length, target)
					const points = dateAnalysis.frames.slice(0, activeCount)
					const svgPoints = points
						.map((info, idx) => {
							if (info.yearProgress === null) return null
							const x = activeCount > 1 ? (idx / (activeCount - 1)) * 100 : 50
							const y = 8 + info.yearProgress * 84
							return `${x.toFixed(2)},${y.toFixed(2)}`
						})
						.filter(Boolean)
						.join(" ")
					return (
						<div className="mb-3 rounded-xl border border-border/70 bg-background/60 px-3 py-2">
							<div className="mb-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
								<span>Timeline date curve (Jan → Dec) · click any point to open frame</span>
								{dateAnalysis.outlierIndices.length > 0 && (
									<span className="flex flex-wrap items-center gap-1">
										{dateAnalysis.outlierIndices.map(idx => (
											<button
												key={idx}
												type="button"
												onClick={() => onOpenFrame(idx)}
												title={formatOutlierReason(dateAnalysis.frames[idx])}
												className="pressable rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer tabular-nums"
											>
												#{pad(idx + 1)} {formatShortDate(dateAnalysis.frames[idx].dateKey)}
											</button>
										))}
									</span>
								)}
							</div>
							<div className="flex items-stretch gap-2">
								<div className="flex flex-col justify-between py-0.5 font-mono text-[9px] text-muted-foreground/80">
									<span>JAN</span>
									<span>DEC</span>
								</div>
								<div className="relative h-14 flex-1">
									<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
										<polyline
											fill="none"
											stroke="rgba(255,255,255,0.22)"
											strokeWidth="1.5"
											vectorEffect="non-scaling-stroke"
											points={svgPoints}
										/>
									</svg>
									<div className="relative flex h-full w-full items-stretch">
										{points.map((info, idx) => {
											const f = plan.frames[idx]
											const topPct = info.yearProgress !== null ? 8 + info.yearProgress * 84 : 50
											const label = `#${pad(idx + 1)}${f?.title ? ` · ${f.title}` : ""} · ${formatShortDate(info.dateKey) || "No date"}${info.outOfOrder ? ` — ${formatOutlierReason(info)}` : ""}`
											return (
												<button
													key={idx}
													type="button"
													title={label}
													onClick={() => onOpenFrame(idx)}
													className="group/pt relative flex-1 cursor-pointer hover:bg-white/5"
												>
													{info.yearProgress !== null && (
														<span
															style={{ top: `${topPct}%` }}
															className={cn(
																"absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform group-hover/pt:scale-150",
																info.outOfOrder
																	? "h-2.5 w-2.5 bg-amber-400 ring-2 ring-amber-400/35"
																	: info.isCustom
																		? "h-2 w-2 bg-sky-400"
																		: "h-1.5 w-1.5 bg-white/75"
															)}
														/>
													)}
												</button>
											)
										})}
									</div>
								</div>
							</div>
						</div>
					)
				})()}

				<div className="grid grid-cols-[repeat(auto-fill,minmax(122px,1fr))] gap-3">
					{plan.frames.map((frame, i) => {
						const isNext = i === nextEmptyFrame && frame.items.length === 0
						const isTarget = frameDropTarget?.idx === i
						const hasJudder = judderByFrame[i]
						const dateInfo = dateAnalysis.frames[i]
						const shortDate = formatShortDate(dateInfo?.dateKey)
						return (
							<div key={i} className="contents">
								{i === target && (
									<div className="col-span-full mt-2 flex items-center gap-2 border-t border-dashed border-primary/80 pt-2 text-xs font-medium text-primary">
										<span>Past target of {target} frames — cut, merge, or move frames above this line</span>
									</div>
								)}
								<div
									data-frame={i}
									data-flip-id={frameFlipId(i)}
									role="button"
									tabIndex={0}
									aria-label={`Frame ${pad(i + 1)}${frame.title ? `: ${frame.title}` : ""}, ${frame.items.length} clips`}
									draggable
									onClick={() => onOpenFrame(i)}
									onKeyDown={e => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault()
											onOpenFrame(i)
										}
									}}
									onDragStart={e => {
										recordGrab(e)
										setDragFrame(i)
										e.dataTransfer.setData("application/x-rewind-frame", String(i))
										e.dataTransfer.effectAllowed = "move"
									}}
									onDragEnd={() => {
										setDragFrame(null)
										setFrameDropTarget(null)
									}}
									onDragOver={e => {
										if (dragBurst !== null) return
										e.preventDefault()
										e.stopPropagation()
										const spot = spotForFrame(e, e.currentTarget)
										if (dragFrame !== null) {
											const to = i + (spot === "gap-after" ? 1 : 0)
											const isNoop = spot === "over" ? dragFrame === i : to === dragFrame || to === dragFrame + 1
											if (isNoop) {
												setFrameDropTarget(prev => (prev === null ? prev : null))
												return
											}
										}
										setFrameDropTarget(prev => (prev?.idx === i && prev.spot === spot ? prev : { idx: i, spot }))
									}}
									onDrop={e => {
										if (dragBurst !== null) return
										e.preventDefault()
										e.stopPropagation()
										const spot = spotForFrame(e, e.currentTarget)
										setFrameDropTarget(null)
										if (dragFrame !== null) {
											const to = i + (spot === "gap-after" ? 1 : 0)
											const isNoop = spot === "over" ? dragFrame === i : to === dragFrame || to === dragFrame + 1
											if (!isNoop) {
												captureFlip(frameFlipId(dragFrame), e)
												onMoveFrame(dragFrame, i, spot)
											}
											setDragFrame(null)
											return
										}
										try {
											const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
											if (!ids.length) return
											if (spot === "over") {
												onPlace(ids, i)
											} else {
												captureFlip()
												onInsertFrameWithItems(ids, i + (spot === "gap-after" ? 1 : 0))
											}
										} catch {}
									}}
									className={cn(
										"group relative flex cursor-pointer flex-col rounded-xl border p-1.5 transition-colors hover:bg-accent/50",
										isTarget && frameDropTarget?.spot === "over"
											? "border-primary bg-primary/12"
											: "border-transparent hover:border-border/80"
									)}
								>
									{isTarget && frameDropTarget?.spot === "gap-before" && (
										<div className="pointer-events-none absolute -left-2 inset-y-1 z-20 w-1.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.8)]" />
									)}
									{isTarget && frameDropTarget?.spot === "gap-after" && (
										<div className="pointer-events-none absolute -right-2 inset-y-1 z-20 w-1.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,159,10,0.8)]" />
									)}

									<div
										className={cn(
											"relative aspect-[9/16] w-full overflow-hidden rounded-lg bg-black ring-1 ring-white/10 transition-transform duration-150 group-hover:ring-white/25",
											frame.items.length === 0 && "bg-background ring-0 border border-dashed border-border",
											isNext && "border-primary bg-primary/10",
											frame.done && "ring-emerald-400/50",
											!frame.done && frame.removedMedia?.length && "ring-red-400/75"
										)}
									>
										<FrameCanvas frame={frame} byId={byId} />
										{frame.done && (
											<span
												title="Marked done"
												className="pointer-events-none absolute right-1.5 top-1.5 z-[6] flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-black shadow-md"
											>
												<CheckCircle2 className="h-3.5 w-3.5" />
											</span>
										)}
										{(hasJudder || dateInfo?.outOfOrder || Boolean(frame.removedMedia?.length)) && (
											<div className="pointer-events-none absolute left-1.5 top-1.5 z-[6] flex items-center gap-1">
												{frame.removedMedia?.length ? (
													<span
														title={`Media deleted from Apple Photos: ${frame.removedMedia.join(", ")}`}
														className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-white shadow-md"
													>
														<Trash2 className="h-3 w-3" />
													</span>
												) : null}
												{hasJudder && (
													<span
														title="A clip in this frame stutters at its trim length"
														className="flex h-5 w-5 items-center justify-center rounded-full bg-warning text-white shadow-md"
													>
														<AlertTriangle className="h-3 w-3" />
													</span>
												)}
												{dateInfo?.outOfOrder && (
													<span
														title={formatOutlierReason(dateInfo)}
														className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-black shadow-md"
													>
														<CalendarClock className="h-3 w-3" />
													</span>
												)}
											</div>
										)}
									</div>

									<div className="mt-1.5 flex items-baseline gap-1.5 px-0.5 text-xs">
										<span className="font-mono font-semibold text-foreground tabular-nums">{pad(i + 1)}</span>
										<span className="min-w-0 flex-1 truncate text-muted-foreground">{frame.title || ""}</span>
										{frame.items.length > 0 && (
											<span className="font-mono text-[11px] font-semibold text-primary tabular-nums">{frame.items.length}</span>
										)}
									</div>
									{shortDate && (
										<div className="mt-0.5 flex items-center justify-between gap-1 px-0.5 text-[10px]">
											<span
												title={dateInfo.outOfOrder ? formatOutlierReason(dateInfo) : undefined}
												className={cn(
													"font-mono tabular-nums",
													dateInfo.outOfOrder
														? "font-semibold text-amber-300"
														: dateInfo.isCustom
															? "text-sky-300"
															: "text-muted-foreground/75"
												)}
											>
												{shortDate}
											</span>
											{dateInfo.hasMultipleDates && (
												<span className="font-mono text-[9px] text-muted-foreground/70 tabular-nums">
													{dateInfo.itemDates.length} dates
												</span>
											)}
										</div>
									)}
								</div>
							</div>
						)
					})}
				</div>
			</section>

			{/* SECTION 2: Burst Sequence (Act 3 — comes after Main Timeline; single drop zone sorted by date) */}
			<section
				data-frame={BURST}
				onDragOver={e => {
					if (dragFrame !== null || dragBurst?.group === "main") return
					e.preventDefault()
					setBurstDropHint(prev => (prev?.group === "main" ? null : prev))
					setBurstDropGroup(prev => (prev === "main" ? prev : "main"))
				}}
				onDragLeave={e => {
					if (!e.currentTarget.contains(e.relatedTarget as Node)) {
						setBurstDropHint(prev => (prev?.group === "main" ? null : prev))
						setBurstDropGroup(prev => (prev === "main" ? null : prev))
					}
				}}
				onDrop={e => handleBurstSectionDrop(e, "main")}
				className={cn(
					"rounded-2xl border bg-card/70 p-3.5 transition-colors",
					burstDropGroup === "main" ? "border-sky-400 bg-sky-500/10 ring-1 ring-sky-400/40" : "border-border/80"
				)}
			>
				<div className="mb-3 flex flex-wrap items-center gap-2 px-1">
					<Sparkles className="h-3.5 w-3.5 text-sky-400" />
					<h2 className="text-xs font-semibold text-foreground">Burst Sequence</h2>
					<span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-300 tabular-nums">
						{burst.frames.length} / {BURST_MAIN_TARGET}
					</span>
					{burstDoneCount > 0 && (
						<span className="text-xs text-muted-foreground tabular-nums">· {burstDoneCount} done</span>
					)}
					{burstDropGroup === "main" && (
						<span className="rounded-md bg-sky-400/20 px-2 py-0.5 text-[11px] font-medium text-sky-300">
							Drop anywhere to add (sorted by date)
						</span>
					)}
					<span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
						{RAPID_BEATS[0].toFixed(1)}s – {OUTRO_BEATS[0].toFixed(1)}s
					</span>
				</div>

				{burst.frames.length > 0 ? (
					<div className="grid grid-cols-[repeat(auto-fill,minmax(122px,1fr))] gap-3">
						{burst.frames.map((card, idx) => renderBurstCard(card, "main", idx))}
					</div>
				) : (
					<div
						onClick={() => onOpenFrame(BURST)}
						className="flex h-28 cursor-pointer items-center justify-center rounded-xl border border-dashed border-border bg-background/50 text-xs text-muted-foreground hover:border-sky-400/50 hover:text-foreground"
					>
						Drop burst shots here, or select items and press B
					</div>
				)}
			</section>

			{/* SECTION 3: Closing Stack · Last 4 Hero Frames (Act 4 — finale) */}
			<section
				onDragOver={e => {
					if (dragFrame !== null) return
					e.preventDefault()
					if (burst.closing.length === 0 || (dragBurst && dragBurst.group !== "closing")) {
						setBurstDropGroup(prev => (prev === "closing" ? prev : "closing"))
					}
				}}
				onDragLeave={e => {
					if (!e.currentTarget.contains(e.relatedTarget as Node)) {
						setBurstDropHint(prev => (prev?.group === "closing" ? null : prev))
						setBurstDropGroup(prev => (prev === "closing" ? null : prev))
					}
				}}
				onDrop={e => handleBurstSectionDrop(e, "closing")}
				className={cn(
					"rounded-2xl border bg-card/70 p-3.5 transition-colors",
					burstDropGroup === "closing" ? "border-pink-400/70 bg-pink-500/[0.05]" : "border-border/80"
				)}
			>
				<div className="mb-3 flex flex-wrap items-center gap-2 px-1">
					<Crown className="h-3.5 w-3.5 text-pink-400" />
					<h2 className="text-xs font-semibold text-foreground">Closing Stack · Last 4</h2>
					<span className="rounded bg-pink-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-pink-300 tabular-nums">
						{burst.closing.length} / {BURST_CLOSING_TARGET}
					</span>
					{closingDoneCount > 0 && (
						<span className="text-xs text-muted-foreground tabular-nums">· {closingDoneCount} done</span>
					)}
					<span className="text-xs text-muted-foreground">Overlays on top of {year || "2026"} &amp; burst</span>
					<span className="ml-auto font-mono text-[11px] text-muted-foreground tabular-nums">
						{OUTRO_BEATS[0].toFixed(1)}s – {REWIND_TOTAL_DURATION.toFixed(1)}s
					</span>
				</div>

				<div className="grid grid-cols-[repeat(auto-fill,minmax(122px,1fr))] gap-3">
					{burst.closing.map((card, idx) => renderBurstCard(card, "closing", idx))}
					{Array.from({ length: Math.max(0, BURST_CLOSING_TARGET - burst.closing.length) }, (_, ei) => {
						const slotNum = burst.closing.length + ei + 1
						return (
							<div
								key={`board-closing-empty-${slotNum}`}
								onClick={() => onOpenFrame(CLOSING)}
								className="flex flex-col p-1.5 cursor-pointer"
							>
								<div className="flex aspect-[580/760] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-pink-400/35 bg-background/50 p-2 text-center text-muted-foreground transition-colors hover:border-pink-400/60">
									<span className="font-mono text-xs font-bold text-pink-300/80">C{slotNum}</span>
									<span className="text-[10px]">Drop here</span>
								</div>
							</div>
						)
					})}
				</div>
			</section>
		</div>
	)
}
