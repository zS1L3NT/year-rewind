import {
	ArrowLeft,
	Check,
	ChevronLeft,
	ChevronRight,
	Heart,
	Loader2,
	Maximize2,
	Plus,
	RefreshCw,
	X
} from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { MediaBadge } from "@/components/MediaBadge"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { BURST, type FrameKey, type MediaKind, type YearPhotoItem, type YearPhotosResponse } from "@/lib/types"
import { clock, cn, pad } from "@/lib/utils"

type AlbumFilter = "all" | "not-in-album" | "in-album"
type KindFilter = "all" | MediaKind

interface YearPhotoPickerProps {
	year: string
	importedIds: Set<string>
	placement: Map<string, FrameKey>
	syncing: boolean
	saveStatus: string
	onBack: () => void
	onSync: () => Promise<void>
}

interface PhotoTileProps {
	item: YearPhotoItem
	inAlbum: boolean
	dimUnselected: boolean
	pending: boolean
	imported: boolean
	placedAt?: FrameKey
	onToggle: (item: YearPhotoItem, e: React.MouseEvent) => void
	onPreview: (id: string) => void
}

const thumbUrl = (id: string) => `/api/photos-picker/thumb/${encodeURIComponent(id)}`
const viewUrl = (id: string) => `/api/photos-picker/view/${encodeURIComponent(id)}`

const formatDateTime = (iso: string) => {
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return ""
	return d.toLocaleString("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
		hour: "numeric",
		minute: "2-digit"
	})
}

const PhotoTile = memo(function PhotoTile({
	item,
	inAlbum,
	dimUnselected,
	pending,
	imported,
	placedAt,
	onToggle,
	onPreview
}: PhotoTileProps) {
	const isUnsyncedAdd = inAlbum && !imported
	const isUnsyncedRemove = !inAlbum && imported

	return (
		<div
			role="button"
			tabIndex={0}
			aria-pressed={inAlbum}
			aria-label={`${item.filename}, ${inAlbum ? "in album" : "not in album"}`}
			onClick={e => onToggle(item, e)}
			onKeyDown={e => {
				if (e.key === "Enter") {
					e.preventDefault()
					onToggle(item, e as unknown as React.MouseEvent)
				} else if (e.key === " ") {
					e.preventDefault()
					onPreview(item.id)
				}
			}}
			className={cn(
				"group relative aspect-square overflow-hidden rounded-lg bg-card cursor-pointer select-none outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background",
				inAlbum ? "shadow-[0_0_0_1px_rgba(255,159,10,0.45)]" : "ring-1 ring-border/50 hover:ring-foreground/40"
			)}
		>
			<img
				src={thumbUrl(item.id)}
				loading="lazy"
				decoding="async"
				draggable={false}
				alt=""
				className={cn(
					"pointer-events-none h-full w-full object-contain transition-opacity duration-150",
					!inAlbum && dimUnselected && "opacity-55 group-hover:opacity-100"
				)}
			/>

			{/* Crisp border overlay rendered above the image so it's never occluded */}
			{inAlbum && (
				<div className="pointer-events-none absolute inset-0 z-[2] rounded-lg border-[3px] border-primary shadow-[inset_0_0_0_1px_rgba(0,0,0,0.45)]" />
			)}

			{/* Top-left: media kind badge */}
			<div className="pointer-events-none absolute left-1 top-1 z-[2]">
				<MediaBadge kind={item.kind} compact className="rounded bg-black/65 px-1 py-0.5 backdrop-blur-sm" />
			</div>

			{/* Top-right: album membership check toggle */}
			<div
				className={cn(
					"pointer-events-none absolute right-1.5 top-1.5 z-[3] flex h-5 w-5 items-center justify-center rounded-full border transition-all duration-150",
					inAlbum
						? "border-primary bg-primary text-primary-foreground shadow-md"
						: "border-white/75 bg-black/45 text-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
				)}
			>
				{pending ? (
					<Loader2 className="h-3 w-3 animate-spin text-current" />
				) : (
					<Check className="h-3 w-3 stroke-[3]" />
				)}
			</div>

			{/* Bottom-left: favorite + frame placement / unsynced status */}
			<div className="pointer-events-none absolute bottom-1 left-1 z-[2] flex items-center gap-1">
				{item.favorite && (
					<span className="rounded bg-black/65 px-1 py-0.5 text-[10px] leading-none text-rose-400 backdrop-blur-sm">
						♥
					</span>
				)}
				{placedAt !== undefined && (
					<span
						className={cn(
							"rounded px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black tabular-nums",
							placedAt === BURST ? "bg-sky-400" : "bg-primary"
						)}
					>
						{placedAt === BURST ? "B" : `F${pad(placedAt + 1)}`}
					</span>
				)}
				{isUnsyncedAdd && (
					<span className="rounded bg-emerald-500/90 px-1 py-0.5 text-[9px] font-semibold leading-none text-black">
						New
					</span>
				)}
				{isUnsyncedRemove && (
					<span className="rounded bg-destructive/90 px-1 py-0.5 text-[9px] font-semibold leading-none text-white">
						Removed
					</span>
				)}
			</div>

			{/* Video duration (shifts left when hover preview button appears) */}
			{item.kind === "video" && item.duration ? (
				<span className="pointer-events-none absolute bottom-1 right-1 z-[2] rounded bg-black/70 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-white backdrop-blur-sm tabular-nums group-hover:opacity-0">
					{clock(item.duration)}
				</span>
			) : null}

			{/* Hover quick-preview button */}
			<button
				type="button"
				onClick={e => {
					e.stopPropagation()
					onPreview(item.id)
				}}
				aria-label={`Preview ${item.filename}`}
				title="Preview photo (Space)"
				className="pressable absolute bottom-1 right-1 z-[4] flex h-6 w-6 items-center justify-center rounded-md bg-black/75 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-black group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
			>
				<Maximize2 className="h-3 w-3" />
			</button>
		</div>
	)
})

export function YearPhotoPicker({
	year,
	importedIds,
	placement,
	syncing,
	saveStatus,
	onBack,
	onSync
}: YearPhotoPickerProps) {
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState<string | null>(null)
	const [albumName, setAlbumName] = useState(`${year} Rewind`)
	const [albumFound, setAlbumFound] = useState(true)
	const [albumTotalCount, setAlbumTotalCount] = useState(0)
	const [items, setItems] = useState<YearPhotoItem[]>([])

	const [albumFilter, setAlbumFilter] = useState<AlbumFilter>("all")
	const [kindFilter, setKindFilter] = useState<KindFilter>("all")
	const [favoritesOnly, setFavoritesOnly] = useState(false)
	const [tileSize, setTileSize] = useState(144)
	const [pendingIds, setPendingIds] = useState<Set<string>>(new Set())
	const [previewId, setPreviewId] = useState<string | null>(null)

	const lastToggledRef = useRef<string | null>(null)
	const scrollRef = useRef<HTMLDivElement | null>(null)
	const monthRefs = useRef<Map<string, HTMLElement>>(new Map())

	const loadYearPhotos = useCallback(async () => {
		setLoading(true)
		setError(null)
		try {
			const res = await fetch("/api/photos-picker")
			const text = await res.text()
			if (!res.ok) {
				let msg = text.trim() || `HTTP ${res.status}`
				try {
					msg = (JSON.parse(text) as { error?: string }).error || msg
				} catch {}
				if (res.status === 404) {
					msg = "Picker API not available — restart `bun tools/organizer/server.ts 2026` and try again."
				}
				throw new Error(msg)
			}
			const data = JSON.parse(text) as YearPhotosResponse
			setAlbumName(data.albumName)
			setAlbumFound(data.albumFound)
			setAlbumTotalCount(data.albumTotalCount)
			setItems(data.items)
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load Apple Photos library")
		} finally {
			setLoading(false)
		}
	}, [])

	useEffect(() => {
		loadYearPhotos()
	}, [loadYearPhotos])

	const kindAndFavItems = useMemo(
		() =>
			items.filter(i => {
				if (kindFilter !== "all" && i.kind !== kindFilter) return false
				if (favoritesOnly && !i.favorite) return false
				return true
			}),
		[items, kindFilter, favoritesOnly]
	)

	const counts = useMemo(() => {
		let inAlbum = 0
		let favorites = 0
		for (const i of items) {
			if (i.inAlbum) inAlbum++
			if (i.favorite) favorites++
		}
		let filteredIn = 0
		for (const i of kindAndFavItems) {
			if (i.inAlbum) filteredIn++
		}
		return {
			total: items.length,
			inAlbum,
			notInAlbum: items.length - inAlbum,
			favorites,
			filteredAll: kindAndFavItems.length,
			filteredIn,
			filteredNotIn: kindAndFavItems.length - filteredIn
		}
	}, [items, kindAndFavItems])

	const unsynced = useMemo(() => {
		let added = 0
		let removed = 0
		for (const i of items) {
			if (i.inAlbum && !importedIds.has(i.id)) added++
			else if (!i.inAlbum && importedIds.has(i.id)) removed++
		}
		return { added, removed, total: added + removed }
	}, [items, importedIds])

	const visible = useMemo(
		() =>
			kindAndFavItems.filter(i => {
				if (albumFilter === "in-album") return i.inAlbum
				if (albumFilter === "not-in-album") return !i.inAlbum
				return true
			}),
		[kindAndFavItems, albumFilter]
	)

	const visibleOrder = useMemo(() => visible.map(i => i.id), [visible])

	const months = useMemo(() => {
		const groups = new Map<string, { label: string; short: string; items: YearPhotoItem[]; inCount: number }>()
		for (const item of visible) {
			const d = new Date(item.date)
			const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
			let g = groups.get(key)
			if (!g) {
				g = {
					label: d.toLocaleString("en-US", { month: "long", year: "numeric" }),
					short: d.toLocaleString("en-US", { month: "short" }),
					items: [],
					inCount: 0
				}
				groups.set(key, g)
			}
			g.items.push(item)
			if (item.inAlbum) g.inCount++
		}
		return [...groups.entries()]
	}, [visible])

	const applyAlbumChange = useCallback(
		async (ids: string[], nextInAlbum: boolean) => {
			if (!ids.length) return
			const idSet = new Set(ids)

			// Warn if removing items currently placed in a frame or burst
			if (!nextInAlbum) {
				const placedHit = ids.filter(id => placement.has(id))
				if (placedHit.length > 0) {
					const firstAt = placement.get(placedHit[0])!
					const where = firstAt === BURST ? "the Burst" : `Frame ${pad(firstAt + 1)}`
					toast.warning(
						placedHit.length === 1
							? `Removed from ${albumName} — currently placed in ${where}`
							: `Removed ${placedHit.length} placed items from ${albumName}`,
						{
							description: "Syncing with Photos will remove them from their frames.",
							action: {
								label: "Put back",
								onClick: () => {
									void applyAlbumChange(ids, true)
								}
							}
						}
					)
				}
			}

			// Optimistic update
			setItems(prev => prev.map(item => (idSet.has(item.id) ? { ...item, inAlbum: nextInAlbum } : item)))
			setAlbumTotalCount(c => Math.max(0, c + (nextInAlbum ? ids.length : -ids.length)))
			setPendingIds(prev => {
				const next = new Set(prev)
				for (const id of ids) next.add(id)
				return next
			})

			try {
				const res = await fetch("/api/photos-picker/album", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(nextInAlbum ? { add: ids } : { remove: ids })
				})
				const text = await res.text()
				let data: { ok?: boolean; error?: string } = {}
				try {
					data = JSON.parse(text)
				} catch {}
				if (!res.ok || !data.ok) throw new Error(data.error || text.trim() || "Failed to update Apple Photos album")
			} catch (err) {
				// Roll back on failure
				setItems(prev => prev.map(item => (idSet.has(item.id) ? { ...item, inAlbum: !nextInAlbum } : item)))
				setAlbumTotalCount(c => Math.max(0, c + (nextInAlbum ? -ids.length : ids.length)))
				toast.error(err instanceof Error ? err.message : "Could not update Apple Photos album")
			} finally {
				setPendingIds(prev => {
					const next = new Set(prev)
					for (const id of ids) next.delete(id)
					return next
				})
			}
		},
		[albumName, placement]
	)

	const handleToggle = useCallback(
		(item: YearPhotoItem, e: React.MouseEvent) => {
			const nextInAlbum = !item.inAlbum
			let targetIds = [item.id]

			if (e.shiftKey && lastToggledRef.current) {
				const a = visibleOrder.indexOf(lastToggledRef.current)
				const b = visibleOrder.indexOf(item.id)
				if (a !== -1 && b !== -1) {
					const [lo, hi] = a < b ? [a, b] : [b, a]
					const slice = visible.slice(lo, hi + 1)
					targetIds = slice.filter(x => x.inAlbum !== nextInAlbum).map(x => x.id)
				}
			}

			lastToggledRef.current = item.id
			void applyAlbumChange(targetIds, nextInAlbum)
		},
		[visibleOrder, visible, applyAlbumChange]
	)

	const previewItem = useMemo(() => (previewId ? items.find(i => i.id === previewId) ?? null : null), [previewId, items])

	// Keyboard navigation for lightbox and Escape-to-board
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented) return
			if (previewId) {
				const idx = visibleOrder.indexOf(previewId)
				if (e.key === "Escape") {
					e.preventDefault()
					setPreviewId(null)
				} else if (e.key === "ArrowRight" && idx >= 0 && idx < visibleOrder.length - 1) {
					e.preventDefault()
					setPreviewId(visibleOrder[idx + 1])
				} else if (e.key === "ArrowLeft" && idx > 0) {
					e.preventDefault()
					setPreviewId(visibleOrder[idx - 1])
				} else if (e.key === " " || e.key === "Enter" || e.key.toLowerCase() === "a") {
					e.preventDefault()
					const cur = items.find(i => i.id === previewId)
					if (cur) void applyAlbumChange([cur.id], !cur.inAlbum)
				}
				return
			}
			if (e.key === "Escape") {
				e.preventDefault()
				onBack()
			}
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [previewId, visibleOrder, items, applyAlbumChange, onBack])

	const scrollToMonth = (key: string) => {
		const el = monthRefs.current.get(key)
		if (el) el.scrollIntoView({ behavior: "smooth", block: "start" })
	}

	const syncBadge =
		unsynced.total > 0
			? [unsynced.added > 0 ? `+${unsynced.added}` : "", unsynced.removed > 0 ? `-${unsynced.removed}` : ""]
					.filter(Boolean)
					.join(" / ")
			: null

	return (
		<div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
			{/* Top Header */}
			<header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-card/90 px-4">
				<Button variant="ghost" size="sm" onClick={onBack}>
					<ArrowLeft className="h-3.5 w-3.5" />
					<span>Board</span>
				</Button>

				<div className="h-4 w-px bg-border" />

				<div className="flex items-center gap-2 min-w-0">
					<h1 className="text-sm font-semibold tracking-tight whitespace-nowrap">
						{year} <span className="text-primary">Photos</span>
					</h1>
					<span className="hidden rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground sm:inline whitespace-nowrap">
						Album: <b className="font-medium text-foreground">{albumName}</b>
					</span>
				</div>

				<div className="hidden min-w-0 flex-1 items-center gap-3 overflow-hidden text-xs text-muted-foreground md:flex">
					<span className="whitespace-nowrap tabular-nums">
						<b className="font-semibold text-primary">{counts.inAlbum}</b> in album
						{albumTotalCount > counts.inAlbum && (
							<span className="ml-1 text-[11px] opacity-75">({albumTotalCount} total)</span>
						)}
					</span>
					<span className="whitespace-nowrap tabular-nums">
						<b className="font-semibold text-foreground">{counts.notInAlbum}</b> not in album
					</span>
					<span className="hidden whitespace-nowrap tabular-nums xl:inline">
						<b className="font-semibold text-foreground">{counts.total}</b> in {year}
					</span>
				</div>

				<div className="flex-1 md:hidden" />

				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant="ghost" size="icon-sm" disabled={loading} onClick={loadYearPhotos} aria-label="Reload from Apple Photos">
							<RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
						</Button>
					</TooltipTrigger>
					<TooltipContent>Reload from Apple Photos</TooltipContent>
				</Tooltip>

				<Button
					variant={unsynced.total > 0 ? "default" : "secondary"}
					size="sm"
					disabled={syncing}
					onClick={async () => {
						await onSync()
						await loadYearPhotos()
					}}
				>
					<RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
					<span>{syncing ? "Syncing…" : "Sync to Organizer"}</span>
					{syncBadge && !syncing && (
						<span className="ml-0.5 rounded-full bg-black/20 px-1.5 py-px font-mono text-[10px] font-bold tabular-nums">
							{syncBadge}
						</span>
					)}
				</Button>

				{syncing && <span className="hidden text-[11px] text-muted-foreground lg:inline whitespace-nowrap">{saveStatus}</span>}
			</header>

			{/* Filter Toolbar */}
			<div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-card/40 px-4 py-2">
				<div className="inline-flex rounded-lg border border-border bg-card p-0.5">
					{(
						[
							["all", "All", counts.filteredAll],
							["not-in-album", "Not in album", counts.filteredNotIn],
							["in-album", "In album", counts.filteredIn]
						] as const
					).map(([mode, label, count]) => (
						<button
							key={mode}
							type="button"
							onClick={() => setAlbumFilter(mode)}
							className={cn(
								"pressable rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer",
								albumFilter === mode ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
							)}
						>
							{label} <span className="ml-0.5 text-[10px] opacity-70 tabular-nums">{count}</span>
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
							onClick={() => setKindFilter(k)}
							className={cn(
								"pressable rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer",
								kindFilter === k ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
							)}
						>
							{lbl}
						</button>
					))}
				</div>

				<button
					type="button"
					onClick={() => setFavoritesOnly(v => !v)}
					className={cn(
						"pressable inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer",
						favoritesOnly
							? "border-rose-500/50 bg-rose-500/15 text-rose-300"
							: "border-border bg-card text-muted-foreground hover:text-foreground"
					)}
				>
					<Heart className={cn("h-3 w-3", favoritesOnly && "fill-rose-400 text-rose-400")} />
					<span>Favorites</span>
					<span className="text-[10px] opacity-70 tabular-nums">{counts.favorites}</span>
				</button>

				<span className="hidden text-[11px] text-muted-foreground xl:inline">
					Click to toggle · ⇧-click range · Space to preview
				</span>

				<div className="ml-auto flex w-28 items-center gap-2">
					<Slider min={96} max={220} step={8} value={[tileSize]} onValueChange={([v]) => setTileSize(v)} aria-label="Thumbnail size" />
				</div>
			</div>

			{/* Month Jump Bar */}
			{months.length > 1 && (
				<div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/50 bg-background px-4 py-1.5">
					{months.map(([key, g]) => (
						<button
							key={key}
							type="button"
							onClick={() => scrollToMonth(key)}
							className="pressable inline-flex shrink-0 items-center gap-1 rounded-md border border-border/60 bg-card/70 px-2 py-0.5 text-[11px] text-muted-foreground hover:border-border hover:text-foreground cursor-pointer"
						>
							<span className="font-medium text-foreground">{g.short}</span>
							<span className="font-mono text-[10px] tabular-nums">
								<span className={g.inCount > 0 ? "text-primary" : ""}>{g.inCount}</span>/{g.items.length}
							</span>
						</button>
					))}
				</div>
			)}

			{!albumFound && !loading && !error && (
				<div className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive">
					Album &ldquo;{albumName}&rdquo; was not found in Apple Photos. Create it in Photos first so toggles can save to it.
				</div>
			)}

			{/* Main Photo Grid */}
			<div ref={scrollRef} className="flex-1 overflow-y-auto px-4 pb-10 pt-2">
				{loading ? (
					<div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
						<Loader2 className="h-5 w-5 animate-spin text-primary" />
						<span>Loading {year} photos from Apple Photos…</span>
					</div>
				) : error ? (
					<div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
						<p className="max-w-md text-xs text-destructive">{error}</p>
						<Button variant="secondary" size="sm" onClick={loadYearPhotos}>
							Try again
						</Button>
					</div>
				) : months.length === 0 ? (
					<div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
						<p className="text-xs font-medium text-foreground">No photos match this filter.</p>
						<Button
							variant="secondary"
							size="xs"
							onClick={() => {
								setAlbumFilter("all")
								setKindFilter("all")
								setFavoritesOnly(false)
							}}
						>
							Reset filters
						</Button>
					</div>
				) : (
					months.map(([key, g]) => (
						<section
							key={key}
							ref={el => {
								if (el) monthRefs.current.set(key, el)
								else monthRefs.current.delete(key)
							}}
							style={{ contentVisibility: "auto", containIntrinsicSize: "auto 420px" }}
							className="mt-5 first:mt-2"
						>
							<div className="mb-2 flex items-baseline justify-between gap-2">
								<h2 className="text-xs font-semibold text-foreground">
									{g.label}
									<span className="ml-2 font-normal text-muted-foreground tabular-nums">
										<span className={g.inCount > 0 ? "font-medium text-primary" : ""}>{g.inCount}</span> of {g.items.length} in album
									</span>
								</h2>
							</div>
							<div
								className="grid gap-2"
								style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tileSize}px, 1fr))` }}
							>
								{g.items.map(item => (
									<PhotoTile
										key={item.id}
										item={item}
										inAlbum={item.inAlbum}
										dimUnselected={albumFilter === "all"}
										pending={pendingIds.has(item.id)}
										imported={importedIds.has(item.id)}
										placedAt={placement.get(item.id)}
										onToggle={handleToggle}
										onPreview={setPreviewId}
									/>
								))}
							</div>
						</section>
					))
				)}
			</div>

			{/* Lightbox Preview */}
			{previewItem && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label={previewItem.filename}
					onClick={() => setPreviewId(null)}
					className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm"
				>
					<div
						onClick={e => e.stopPropagation()}
						className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/60 px-4"
					>
						<div className="flex min-w-0 items-center gap-2.5 text-xs">
							<MediaBadge kind={previewItem.kind} />
							<span className="truncate font-medium text-foreground">{previewItem.filename}</span>
							<span className="hidden text-muted-foreground sm:inline">{formatDateTime(previewItem.date)}</span>
							{previewItem.favorite && <span className="text-rose-400">♥</span>}
							{placement.has(previewItem.id) && (
								<span className="rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
									{placement.get(previewItem.id) === BURST
										? "In Burst"
										: `Frame ${pad((placement.get(previewItem.id) as number) + 1)}`}
								</span>
							)}
						</div>

						<div className="flex items-center gap-2">
							<Button
								variant={previewItem.inAlbum ? "default" : "secondary"}
								size="sm"
								disabled={pendingIds.has(previewItem.id)}
								onClick={() => void applyAlbumChange([previewItem.id], !previewItem.inAlbum)}
							>
								{pendingIds.has(previewItem.id) ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : previewItem.inAlbum ? (
									<Check className="h-3.5 w-3.5" />
								) : (
									<Plus className="h-3.5 w-3.5" />
								)}
								<span>{previewItem.inAlbum ? `In ${albumName}` : `Add to ${albumName}`}</span>
							</Button>

							<Button variant="ghost" size="icon-sm" onClick={() => setPreviewId(null)} aria-label="Close preview">
								<X className="h-4 w-4" />
							</Button>
						</div>
					</div>

					<div className="relative flex min-h-0 flex-1 items-center justify-center p-6">
						{visibleOrder.indexOf(previewItem.id) > 0 && (
							<button
								type="button"
								onClick={e => {
									e.stopPropagation()
									const idx = visibleOrder.indexOf(previewItem.id)
									if (idx > 0) setPreviewId(visibleOrder[idx - 1])
								}}
								aria-label="Previous photo"
								className="pressable absolute left-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black cursor-pointer"
							>
								<ChevronLeft className="h-5 w-5" />
							</button>
						)}

						<img
							src={viewUrl(previewItem.id)}
							alt={previewItem.filename}
							onClick={e => e.stopPropagation()}
							className={cn(
								"max-h-full max-w-full rounded-lg object-contain shadow-2xl",
								previewItem.inAlbum && "ring-2 ring-primary"
							)}
						/>

						{visibleOrder.indexOf(previewItem.id) < visibleOrder.length - 1 && (
							<button
								type="button"
								onClick={e => {
									e.stopPropagation()
									const idx = visibleOrder.indexOf(previewItem.id)
									if (idx >= 0 && idx < visibleOrder.length - 1) setPreviewId(visibleOrder[idx + 1])
								}}
								aria-label="Next photo"
								className="pressable absolute right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black cursor-pointer"
							>
								<ChevronRight className="h-5 w-5" />
							</button>
						)}
					</div>

					<div className="flex h-9 shrink-0 items-center justify-center gap-4 text-[11px] text-muted-foreground">
						<span className="tabular-nums">
							{visibleOrder.indexOf(previewItem.id) + 1} / {visibleOrder.length}
						</span>
						<span>← / → browse · Space / Enter toggle album · Esc close</span>
					</div>
				</div>
			)}
		</div>
	)
}
