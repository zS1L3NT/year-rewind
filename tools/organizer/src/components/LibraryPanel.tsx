import { Check, ImagePlus, PanelLeftClose, Plus, RefreshCw, Trash2, X } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { MediaBadge } from "@/components/MediaBadge"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { allBurstItems } from "@/lib/burst"
import { BURST, CLOSING, type FrameKey, type ItemPlacement, type LibraryItem, type MediaKind, type Plan, type UnplaceScope } from "@/lib/types"
import { clock, cn, microSrc, pad, previewVideoSrc } from "@/lib/utils"

export type FilterMode = "unplaced" | "all" | "placed" | "excluded"
export type KindFilter = "all" | MediaKind

interface LibraryPanelProps {
	items: LibraryItem[]
	plan: Plan
	placement: Map<string, ItemPlacement>
	filter: FilterMode
	kind: KindFilter
	tileSize: number
	selected: Set<string>
	activeFrame: FrameKey | null
	nextEmptyFrame: number
	drawerMode?: boolean
	syncing?: boolean
	onCloseDrawer?: () => void
	onCollapsePane?: () => void
	onSync?: () => void
	onOpenPicker?: () => void
	onFilterChange: (f: FilterMode) => void
	onKindChange: (k: KindFilter) => void
	onTileSizeChange: (px: number) => void
	onSelectClick: (id: string, e: React.MouseEvent, visibleOrder: string[]) => void
	onClearSelection: () => void
	onPlace: (ids: string[], dest: FrameKey) => void
	onExclude: (ids: string[]) => void
	onUnplace: (ids: string[], scope?: UnplaceScope) => void
	onRemoveFromLibrary?: (ids: string[]) => void
	removingFromLibrary?: boolean
	onOpenViewer: (id: string) => void
}

function LibraryTile({
	item,
	selected,
	focused,
	excluded,
	placedAt,
	trim,
	still,
	activeFrame,
	onClick,
	onDoubleClick,
	onKeyDown,
	onFocus,
	onDragStart,
	onQuickAdd
}: {
	item: LibraryItem
	selected: boolean
	focused: boolean
	excluded: boolean
	placedAt?: ItemPlacement
	trim?: { start: number; end: number }
	still?: boolean
	activeFrame: FrameKey | null
	onClick: (e: React.MouseEvent) => void
	onDoubleClick: () => void
	onKeyDown: (e: React.KeyboardEvent) => void
	onFocus: () => void
	onDragStart: (e: React.DragEvent) => void
	onQuickAdd?: () => void
}) {
	const [hovered, setHovered] = useState(false)
	const showHoverVideo = hovered && Boolean(item.proxy) && !still
	const whereParts: string[] = []
	if (placedAt?.frame !== undefined) whereParts.push(`Frame ${pad(placedAt.frame + 1)}`)
	if (placedAt?.inBurst) whereParts.push("Burst")
	if (placedAt?.inClosing) whereParts.push("Closing Stack")
	const whereLabel = whereParts.length ? `, in ${whereParts.join(" and ")}` : excluded ? ", excluded" : ", unplaced"
	const alreadyInActive =
		activeFrame !== null &&
		(activeFrame === BURST
			? Boolean(placedAt?.inBurst)
			: activeFrame === CLOSING
				? Boolean(placedAt?.inClosing)
				: placedAt?.frame === activeFrame)
	const keptSecondary =
		placedAt?.inBurst && placedAt?.inClosing
			? "Burst & Closing Stack"
			: placedAt?.inBurst
				? "Burst"
				: placedAt?.inClosing
					? "Closing Stack"
					: ""
	const quickAddLabel =
		activeFrame === BURST
			? placedAt?.frame !== undefined
				? `Also add to Burst (keeps Frame ${pad(placedAt.frame + 1)})`
				: "Add to Burst"
			: activeFrame === CLOSING
				? placedAt?.frame !== undefined
					? `Also add to Closing Stack (keeps Frame ${pad(placedAt.frame + 1)})`
					: "Add to Closing Stack"
				: activeFrame !== null
					? placedAt?.frame !== undefined && placedAt.frame !== activeFrame
						? `Move from Frame ${pad(placedAt.frame + 1)} to Frame ${pad(activeFrame + 1)}`
						: keptSecondary
							? `Also add to Frame ${pad(activeFrame + 1)} (keeps ${keptSecondary})`
							: `Add to Frame ${pad(activeFrame + 1)}`
					: ""

	return (
		<div
			data-id={item.id}
			role="option"
			tabIndex={focused ? 0 : -1}
			aria-selected={selected}
			aria-label={`${item.filename}, ${item.kind}${whereLabel}`}
			draggable
			onClick={onClick}
			onDoubleClick={onDoubleClick}
			onKeyDown={onKeyDown}
			onFocus={onFocus}
			onDragStart={onDragStart}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => setHovered(false)}
			className={cn(
				"group relative aspect-square overflow-hidden rounded-md bg-card cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background",
				selected && "ring-2 ring-primary ring-inset"
			)}
		>
			<img
				src={microSrc(item.thumb)}
				loading="lazy"
				draggable={false}
				alt=""
				className={cn(
					"pointer-events-none absolute inset-0 m-auto max-h-full max-w-full object-contain",
					excluded && "opacity-30 grayscale"
				)}
			/>
			{showHoverVideo && item.proxy && (
				<video
					src={previewVideoSrc(item.proxy)}
					muted
					autoPlay
					loop
					playsInline
					onLoadedMetadata={e => {
						if (trim?.start) e.currentTarget.currentTime = trim.start
					}}
					onTimeUpdate={e => {
						if (trim && (e.currentTarget.currentTime >= trim.end || e.currentTarget.currentTime < trim.start - 0.25)) {
							e.currentTarget.currentTime = trim.start
						}
					}}
					className="pointer-events-none absolute inset-0 z-[1] h-full w-full object-contain"
				/>
			)}

			{selected && (
				<div className="pointer-events-none absolute inset-0 z-[2] rounded-md border-2 border-primary bg-primary/12" />
			)}

			{/* Consistent MediaBadge (Photo / Video / Live / Still) */}
			<div className="pointer-events-none absolute left-1 top-1 z-[3]">
				<MediaBadge kind={item.kind} still={Boolean(still)} compact className="backdrop-blur-sm shadow-sm" />
			</div>

			{/* Video duration sits in bottom-right (or bottom-left next to fav) so it never collides with top-right frame chip */}
			{item.kind === "video" && item.duration ? (
				<span className="pointer-events-none absolute bottom-1 right-1 z-[3] rounded bg-black/70 px-1 py-0.5 font-mono text-[9px] font-semibold text-white backdrop-blur-sm tabular-nums">
					{clock(item.duration)}
				</span>
			) : null}

			{/* Favorite */}
			{item.favorite && (
				<span className="pointer-events-none absolute bottom-1 left-1 z-[3] rounded bg-black/60 px-1 py-0.5 text-[10px] text-rose-400 backdrop-blur-sm">
					♥
				</span>
			)}

			{/* Top-right: selection check + placed chips */}
			<div className="pointer-events-none absolute right-1 top-1 z-[3] flex items-center gap-1">
				{placedAt?.frame !== undefined && (
					<span className="rounded bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold text-black tabular-nums">
						{pad(placedAt.frame + 1)}
					</span>
				)}
				{placedAt?.inBurst && (
					<span
						title="Burst"
						className="rounded bg-sky-400 px-1.5 py-0.5 font-mono text-[10px] font-bold text-black tabular-nums"
					>
						B
					</span>
				)}
				{placedAt?.inClosing && (
					<span
						title="Closing Stack"
						className="rounded bg-pink-400 px-1.5 py-0.5 font-mono text-[10px] font-bold text-black tabular-nums"
					>
						C
					</span>
				)}
				{selected && (
					<span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
						<Check className="h-2.5 w-2.5 stroke-[3]" />
					</span>
				)}
			</div>

			{/* Quick add/move button when browsing inside Frame Editor drawer */}
			{activeFrame !== null && onQuickAdd && !alreadyInActive && (
				<button
					type="button"
					tabIndex={-1}
					onClick={e => {
						e.stopPropagation()
						onQuickAdd()
					}}
					aria-label={quickAddLabel}
					title={quickAddLabel}
					className="pressable absolute bottom-1 right-1 z-[4] flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-foreground opacity-0 shadow-md transition-opacity group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
				>
					<Plus className="h-3.5 w-3.5" />
				</button>
			)}
		</div>
	)
}

export function LibraryPanel({
	items,
	plan,
	placement,
	filter,
	kind,
	tileSize,
	selected,
	activeFrame,
	nextEmptyFrame,
	drawerMode = false,
	syncing = false,
	onCloseDrawer,
	onCollapsePane,
	onSync,
	onOpenPicker,
	onFilterChange,
	onKindChange,
	onTileSizeChange,
	onSelectClick,
	onClearSelection,
	onPlace,
	onExclude,
	onUnplace,
	onRemoveFromLibrary,
	removingFromLibrary = false,
	onOpenViewer
}: LibraryPanelProps) {
	const [dropOver, setDropOver] = useState(false)
	const [focusedId, setFocusedId] = useState<string | null>(null)
	const gridRef = useRef<HTMLDivElement>(null)

	const excludedSet = useMemo(() => new Set(plan.excluded), [plan.excluded])

	const entryMap = useMemo(() => {
		const m = new Map<string, { trim?: { start: number; end: number }; still?: boolean }>()
		for (const x of allBurstItems(plan.burst)) m.set(x.id, x)
		for (const f of plan.frames) {
			for (const x of f.items) m.set(x.id, x)
		}
		return m
	}, [plan])

	const kindItems = useMemo(() => items.filter(i => kind === "all" || i.kind === kind), [items, kind])

	const counts = useMemo(
		() => ({
			unplaced: kindItems.filter(i => !placement.has(i.id) && !excludedSet.has(i.id)).length,
			all: kindItems.length,
			placed: kindItems.filter(i => placement.has(i.id)).length,
			excluded: kindItems.filter(i => excludedSet.has(i.id)).length
		}),
		[kindItems, placement, excludedSet]
	)

	const visible = useMemo(
		() =>
			kindItems.filter(i => {
				if (filter === "unplaced") return !placement.has(i.id) && !excludedSet.has(i.id)
				if (filter === "placed") return placement.has(i.id)
				if (filter === "excluded") return excludedSet.has(i.id)
				return true
			}),
		[kindItems, filter, placement, excludedSet]
	)

	const visibleOrder = useMemo(() => visible.map(i => i.id), [visible])

	const months = useMemo(() => {
		const groups = new Map<string, LibraryItem[]>()
		for (const item of visible) {
			const key = new Date(item.date).toLocaleString("en", { month: "long", year: "numeric" })
			const list = groups.get(key)
			if (list) list.push(item)
			else groups.set(key, [item])
		}
		return [...groups.entries()]
	}, [visible])

	const activeFocusId = focusedId && visibleOrder.includes(focusedId) ? focusedId : (visibleOrder[0] ?? null)

	const focusTile = (id: string) => {
		setFocusedId(id)
		const el = gridRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)
		if (el) {
			el.focus()
			el.scrollIntoView({ block: "nearest" })
		}
	}

	const moveVertical = (itemId: string, dir: 1 | -1) => {
		const container = gridRef.current
		if (!container) return
		const curEl = container.querySelector<HTMLElement>(`[data-id="${itemId}"]`)
		if (!curEl) return
		const curRect = curEl.getBoundingClientRect()
		const curCx = curRect.left + curRect.width / 2
		const all = [...container.querySelectorAll<HTMLElement>('[role="option"]')]
		const candidates = all
			.map(el => ({ el, r: el.getBoundingClientRect() }))
			.filter(({ r }) => (dir === 1 ? r.top >= curRect.bottom - 2 : r.bottom <= curRect.top + 2))
		if (!candidates.length) return
		// Pick the nearest row in the requested direction, then the tile closest horizontally (handles month boundaries cleanly).
		const targetRowTop =
			dir === 1
				? Math.min(...candidates.map(c => c.r.top))
				: Math.max(...candidates.map(c => c.r.top))
		const row = candidates.filter(c => Math.abs(c.r.top - targetRowTop) < 12)
		row.sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - curCx) - Math.abs(b.r.left + b.r.width / 2 - curCx))
		const nextId = row[0]?.el.dataset.id
		if (nextId) focusTile(nextId)
	}

	const handleTileKeyDown = (itemId: string, e: React.KeyboardEvent) => {
		if (e.target !== e.currentTarget) return
		const idx = visibleOrder.indexOf(itemId)
		if (e.key === "ArrowRight" && idx < visibleOrder.length - 1) {
			e.preventDefault()
			focusTile(visibleOrder[idx + 1])
		} else if (e.key === "ArrowLeft" && idx > 0) {
			e.preventDefault()
			focusTile(visibleOrder[idx - 1])
		} else if (e.key === "ArrowDown") {
			e.preventDefault()
			moveVertical(itemId, 1)
		} else if (e.key === "ArrowUp") {
			e.preventDefault()
			moveVertical(itemId, -1)
		} else if (e.key === "Home" && visibleOrder.length > 0) {
			e.preventDefault()
			focusTile(visibleOrder[0])
		} else if (e.key === "End" && visibleOrder.length > 0) {
			e.preventDefault()
			focusTile(visibleOrder[visibleOrder.length - 1])
		} else if (e.key === " ") {
			e.preventDefault()
			onOpenViewer(itemId)
		} else if (e.key === "Enter") {
			e.preventDefault()
			// Toggle selection like a checkbox so arrows + Enter can check multiple items
			onSelectClick(itemId, { ...e, metaKey: true, shiftKey: e.shiftKey } as unknown as React.MouseEvent, visibleOrder)
		}
	}

	const hasSelectedPlaced = useMemo(() => [...selected].some(id => placement.has(id)), [selected, placement])

	return (
		<section
			onDragOver={e => {
				if (e.dataTransfer.types.includes("application/x-rewind-slot")) {
					e.preventDefault()
					setDropOver(true)
				}
			}}
			onDragLeave={e => {
				if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOver(false)
			}}
			onDrop={e => {
				setDropOver(false)
				if (!e.dataTransfer.types.includes("application/x-rewind-slot")) return
				e.preventDefault()
				const fromBurst =
					e.dataTransfer.types.includes("application/x-rewind-burst-card") ||
					e.dataTransfer.types.includes("application/x-rewind-card-slot")
				try {
					const dropped: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
					if (dropped.length) onUnplace(dropped, fromBurst ? "burst" : "main")
				} catch {}
			}}
			className={cn(
				"flex min-h-0 flex-col bg-background",
				drawerMode ? "h-full w-full shadow-2xl" : "h-full w-full",
				dropOver && "bg-primary/10"
			)}
		>
			{drawerMode ? (
				<div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
					<span className="text-xs font-semibold text-foreground">Media Library</span>
					<Button variant="ghost" size="icon-xs" onClick={onCloseDrawer} aria-label="Close library drawer">
						<X className="h-3.5 w-3.5" />
					</Button>
				</div>
			) : (
				<div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-card/40 px-3">
					<div className="flex items-center gap-2 min-w-0">
						<span className="text-xs font-semibold text-foreground">Media Library</span>
						{counts.unplaced > 0 && (
							<span className="rounded-full bg-primary/15 px-1.5 py-px font-mono text-[10px] font-semibold text-primary tabular-nums">
								{counts.unplaced} unplaced
							</span>
						)}
					</div>
					<div className="flex items-center gap-0.5">
						{onSync && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant="ghost" size="icon-xs" disabled={syncing} onClick={onSync} aria-label="Sync with Apple Photos">
										<RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
									</Button>
								</TooltipTrigger>
								<TooltipContent>Sync with Apple Photos</TooltipContent>
							</Tooltip>
						)}
						{onCollapsePane && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button variant="ghost" size="icon-xs" onClick={onCollapsePane} aria-label="Hide library panel">
										<PanelLeftClose className="h-3.5 w-3.5" />
									</Button>
								</TooltipTrigger>
								<TooltipContent>Hide library panel</TooltipContent>
							</Tooltip>
						)}
					</div>
				</div>
			)}

			{/* Filter & Kind Toolbar */}
			<div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2">
				<div className="inline-flex rounded-lg border border-border bg-card p-0.5">
					{(["unplaced", "all", "placed", "excluded"] as const).map(f => (
						<button
							key={f}
							type="button"
							onClick={() => onFilterChange(f)}
							className={cn(
								"pressable rounded-md px-2 py-1 text-[11px] font-medium capitalize cursor-pointer",
								filter === f ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
							)}
						>
							{f} <span className="ml-0.5 text-[10px] opacity-70 tabular-nums">{counts[f]}</span>
						</button>
					))}
				</div>

				<div className="inline-flex rounded-lg border border-border bg-card p-0.5">
					{(
						[
							["all", "Any"],
							["photo", "Photos"],
							["live", "Live"],
							["video", "Videos"]
						] as const
					).map(([k, lbl]) => (
						<button
							key={k}
							type="button"
							onClick={() => onKindChange(k)}
							className={cn(
								"pressable rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer",
								kind === k ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
							)}
						>
							{lbl}
						</button>
					))}
				</div>

				{!drawerMode && (
					<div className="ml-auto flex w-24 items-center gap-2">
						<Slider min={80} max={220} step={8} value={[tileSize]} onValueChange={([v]) => onTileSizeChange(v)} aria-label="Thumbnail size" />
					</div>
				)}
			</div>

			{/* Selection Bar */}
			<div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1.5 border-b border-border/50 px-3 py-1.5 text-xs">
				{selected.size > 0 ? (
					<>
						<span className="font-semibold text-primary tabular-nums">{selected.size} selected</span>
						{activeFrame !== null ? (
							<Button variant="default" size="xs" onClick={() => onPlace([...selected], activeFrame)}>
								<Plus className="h-3 w-3" />
								Add to {activeFrame === BURST ? "Burst" : activeFrame === CLOSING ? "Closing Stack" : `Frame ${pad(activeFrame + 1)}`}
							</Button>
						) : (
							<span className="text-[11px] text-muted-foreground">Drag onto or between frames</span>
						)}
						<div className="ml-auto flex items-center gap-1">
							{hasSelectedPlaced && (
								<Button variant="secondary" size="xs" onClick={() => onUnplace([...selected])}>
									Unplace
								</Button>
							)}
							<Button variant="secondary" size="xs" onClick={() => onExclude([...selected])}>
								Exclude
							</Button>
							<Button variant="ghost" size="xs" onClick={onClearSelection}>
								Clear
							</Button>
							{onRemoveFromLibrary && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="destructive"
											size="xs"
											disabled={removingFromLibrary}
											onClick={() => onRemoveFromLibrary([...selected])}
										>
											<Trash2 className="h-3 w-3" />
											<span>Remove</span>
										</Button>
									</TooltipTrigger>
									<TooltipContent>Remove from entire library &amp; Apple Photos album</TooltipContent>
								</Tooltip>
							)}
						</div>
					</>
				) : (
					<span className="text-[11px] leading-snug text-muted-foreground">
						{activeFrame !== null
							? "Click to select · Space preview · Drag or + to add"
							: "Click to select · ⇧-click range · Drag onto or between frames"}
					</span>
				)}
			</div>

			{/* Library Grid */}
			<div ref={gridRef} role="listbox" aria-label="Media library" aria-multiselectable="true" className="flex-1 overflow-y-auto px-3 pb-6 pt-1">
				{months.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
						<p className="text-xs font-medium text-foreground">
							{filter === "unplaced" ? "All items are placed!" : "No items match this filter."}
						</p>
						{filter === "unplaced" && (
							<div className="flex items-center gap-2">
								{counts.all > 0 && (
									<Button variant="secondary" size="xs" onClick={() => onFilterChange("all")}>
										Show all {counts.all} items
									</Button>
								)}
								{onOpenPicker && (
									<Button variant="ghost" size="xs" onClick={onOpenPicker}>
										<ImagePlus className="h-3 w-3 text-primary" />
										Pick more photos
									</Button>
								)}
							</div>
						)}
					</div>
				) : (
					months.map(([month, group]) => (
						<div key={month} className="mt-3 first:mt-2">
							<h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">
								{month} <span className="ml-1 font-normal opacity-75 tabular-nums">{group.length}</span>
							</h3>
							<div
								className="grid gap-1"
								style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${drawerMode ? 96 : tileSize}px, 1fr))` }}
							>
								{group.map(item => {
									const e = entryMap.get(item.id)
									return (
										<LibraryTile
											key={item.id}
											item={item}
											selected={selected.has(item.id)}
											focused={activeFocusId === item.id}
											excluded={excludedSet.has(item.id)}
											placedAt={placement.get(item.id)}
											trim={e?.trim}
											still={e?.still}
											activeFrame={activeFrame}
											onClick={ev => {
												setFocusedId(item.id)
												onSelectClick(item.id, ev, visibleOrder)
											}}
											onDoubleClick={() => onOpenViewer(item.id)}
											onKeyDown={ev => handleTileKeyDown(item.id, ev)}
											onFocus={() => setFocusedId(item.id)}
											onQuickAdd={activeFrame !== null ? () => onPlace([item.id], activeFrame) : undefined}
											onDragStart={ev => {
												const dragged = selected.has(item.id) ? [...selected] : [item.id]
												ev.dataTransfer.setData("text/plain", JSON.stringify(dragged))
												ev.dataTransfer.effectAllowed = "move"
											}}
										/>
									)
								})}
							</div>
						</div>
					))
				)}
			</div>
		</section>
	)
}
