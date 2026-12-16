import {
	Check,
	ChevronLeft,
	ChevronRight,
	CircleDot,
	Heart,
	Loader2,
	Maximize2,
	Plus,
	X
} from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { MediaBadge } from "@/components/MediaBadge"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { type ItemPlacement, type MediaKind, type YearPhotoItem, type YearPhotosResponse } from "@/lib/types"
import { clock, cn, pad } from "@/lib/utils"

type AlbumFilter = "all" | "not-in-album" | "in-album"
type KindFilter = "all" | MediaKind

export interface YearPickerSummary {
	albumName: string
	albumTotalCount: number
	inAlbumCount: number
	notInAlbumCount: number
	totalCount: number
	unsyncedAdded: number
	unsyncedRemoved: number
	loading: boolean
}

interface YearPhotoPickerProps {
	year: string
	importedIds: Set<string>
	placement: Map<string, ItemPlacement>
	reloadToken: number
	onSummaryChange: (summary: YearPickerSummary) => void
}

interface PhotoTileProps {
	item: YearPhotoItem
	inAlbum: boolean
	focused: boolean
	dimUnselected: boolean
	pending: boolean
	imported: boolean
	placedAt?: ItemPlacement
	onToggle: (item: YearPhotoItem, e: React.MouseEvent) => void
	onPreview: (id: string) => void
	onFocus: (id: string) => void
	onKeyDown: (item: YearPhotoItem, e: React.KeyboardEvent) => void
}

const thumbUrl = (id: string) => `/api/photos-picker/thumb/${encodeURIComponent(id)}`
const viewUrl = (id: string) => `/api/photos-picker/view/${encodeURIComponent(id)}`
const videoUrl = (id: string) => `/api/photos-picker/video/${encodeURIComponent(id)}`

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
	focused,
	dimUnselected,
	pending,
	imported,
	placedAt,
	onToggle,
	onPreview,
	onFocus,
	onKeyDown
}: PhotoTileProps) {
	const isUnsyncedAdd = inAlbum && !imported
	const isUnsyncedRemove = !inAlbum && imported

	return (
		<div
			data-id={item.id}
			role="option"
			tabIndex={focused ? 0 : -1}
			aria-selected={inAlbum}
			aria-label={`${item.filename}, ${inAlbum ? "in album" : "not in album"}`}
			onClick={e => {
				onFocus(item.id)
				onToggle(item, e)
			}}
			onFocus={() => onFocus(item.id)}
			onKeyDown={e => onKeyDown(item, e)}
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
				<MediaBadge kind={item.kind} compact className="rounded bg-black/75 px-1 py-0.5" />
			</div>

			{/* Top-right: album membership check toggle */}
			<div
				className={cn(
					"pointer-events-none absolute right-1.5 top-1.5 z-[3] flex h-5 w-5 items-center justify-center rounded-full border",
					inAlbum
						? "border-primary bg-primary text-primary-foreground shadow-sm"
						: "border-white/75 bg-black/55 text-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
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
					<span className="rounded bg-black/75 px-1 py-0.5 text-[10px] leading-none text-rose-400">
						♥
					</span>
				)}
				{placedAt?.frame !== undefined && (
					<span className="rounded bg-primary px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black tabular-nums">
						F{pad(placedAt.frame + 1)}
					</span>
				)}
				{placedAt?.inBurst && (
					<span
						title="Burst"
						className="rounded bg-sky-400 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black tabular-nums"
					>
						B
					</span>
				)}
				{placedAt?.inClosing && (
					<span
						title="Closing Stack"
						className="rounded bg-pink-400 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black tabular-nums"
					>
						C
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
				<span className="pointer-events-none absolute bottom-1 right-1 z-[2] rounded bg-black/75 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-white tabular-nums group-hover:opacity-0">
					{clock(item.duration)}
				</span>
			) : null}

			{/* Hover quick-preview button */}
			<button
				type="button"
				tabIndex={-1}
				onClick={e => {
					e.stopPropagation()
					onFocus(item.id)
					onPreview(item.id)
				}}
				aria-label={`Preview ${item.filename}`}
				title="Preview photo (Space)"
				className="pressable absolute bottom-1 right-1 z-[4] flex h-6 w-6 items-center justify-center rounded-md bg-black/80 text-white opacity-0 hover:bg-black group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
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
	reloadToken,
	onSummaryChange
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
	const [focusedId, setFocusedId] = useState<string | null>(null)
	const [previewId, setPreviewId] = useState<string | null>(null)
	const [mediaLoading, setMediaLoading] = useState(false)
	const [livePlaying, setLivePlaying] = useState(false)
	const [videoFailed, setVideoFailed] = useState(false)
	const liveVideoRef = useRef<HTMLVideoElement | null>(null)
	const lightboxRef = useRef<HTMLDivElement | null>(null)

	const lastToggledRef = useRef<string | null>(null)
	const scrollRef = useRef<HTMLDivElement | null>(null)
	const visibleRef = useRef<YearPhotoItem[]>([])
	const visibleOrderRef = useRef<string[]>([])
	const pendingFocusIdRef = useRef<string | null>(null)
	const [viewport, setViewport] = useState({ width: 1200, height: 800 })
	const [scrollTop, setScrollTop] = useState(0)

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
	}, [loadYearPhotos, reloadToken])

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

	useEffect(() => {
		onSummaryChange({
			albumName,
			albumTotalCount,
			inAlbumCount: counts.inAlbum,
			notInAlbumCount: counts.notInAlbum,
			totalCount: counts.total,
			unsyncedAdded: unsynced.added,
			unsyncedRemoved: unsynced.removed,
			loading
		})
	}, [
		onSummaryChange,
		albumName,
		albumTotalCount,
		counts.inAlbum,
		counts.notInAlbum,
		counts.total,
		unsynced.added,
		unsynced.removed,
		loading
	])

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
	visibleRef.current = visible
	visibleOrderRef.current = visibleOrder

	// Track scroll viewport size for virtualized row layout
	useEffect(() => {
		const el = scrollRef.current
		if (!el) return
		const update = () => {
			setViewport(prev =>
				prev.width === el.clientWidth && prev.height === el.clientHeight
					? prev
					: { width: el.clientWidth, height: el.clientHeight }
			)
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		return () => ro.disconnect()
	}, [])

	// Reset scroll to top when active filter changes
	useEffect(() => {
		if (scrollRef.current) scrollRef.current.scrollTop = 0
		setScrollTop(0)
	}, [albumFilter, kindFilter, favoritesOnly])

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
					const whereParts: string[] = []
					if (firstAt.frame !== undefined) whereParts.push(`Frame ${pad(firstAt.frame + 1)}`)
					if (firstAt.inBurst) whereParts.push("Burst")
					if (firstAt.inClosing) whereParts.push("Closing Stack")
					const where = whereParts.join(" & ") || "the timeline"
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
				const order = visibleOrderRef.current
				const a = order.indexOf(lastToggledRef.current)
				const b = order.indexOf(item.id)
				if (a !== -1 && b !== -1) {
					const [lo, hi] = a < b ? [a, b] : [b, a]
					const slice = visibleRef.current.slice(lo, hi + 1)
					targetIds = slice.filter(x => x.inAlbum !== nextInAlbum).map(x => x.id)
				}
			}

			lastToggledRef.current = item.id
			void applyAlbumChange(targetIds, nextInAlbum)
		},
		[applyAlbumChange]
	)

	const previewItem = useMemo(() => (previewId ? items.find(i => i.id === previewId) ?? null : null), [previewId, items])

	// Reset video/live playback state whenever the lightbox switches items
	useEffect(() => {
		if (!previewItem) return
		setVideoFailed(false)
		setMediaLoading(previewItem.kind === "video" || previewItem.kind === "live")
		setLivePlaying(previewItem.kind === "live")
	}, [previewItem?.id, previewItem?.kind])

	const replayLive = useCallback(() => {
		const v = liveVideoRef.current
		if (!v) return
		setVideoFailed(false)
		setLivePlaying(true)
		v.currentTime = 0
		void v.play().catch(() => {})
	}, [])

	const closePreview = useCallback(() => {
		const returnId = previewId
		setPreviewId(null)
		if (returnId) {
			pendingFocusIdRef.current = returnId
			setFocusedId(returnId)
		}
	}, [previewId])

	// Keyboard navigation for lightbox (capture phase so underlying focused grid tile never intercepts Space/Enter/Arrows)
	useEffect(() => {
		if (!previewId) return
		lightboxRef.current?.focus({ preventScroll: true })
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return
			const idx = visibleOrder.indexOf(previewId)
			if (e.key === "Escape" || e.key === " ") {
				e.preventDefault()
				e.stopPropagation()
				closePreview()
			} else if (e.key === "ArrowRight" && idx >= 0 && idx < visibleOrder.length - 1) {
				e.preventDefault()
				e.stopPropagation()
				setPreviewId(visibleOrder[idx + 1])
			} else if (e.key === "ArrowLeft" && idx > 0) {
				e.preventDefault()
				e.stopPropagation()
				setPreviewId(visibleOrder[idx - 1])
			} else if (e.key.toLowerCase() === "l") {
				e.preventDefault()
				e.stopPropagation()
				replayLive()
			} else if (e.key === "Enter" || e.key.toLowerCase() === "a") {
				e.preventDefault()
				e.stopPropagation()
				const cur = items.find(i => i.id === previewId)
				if (cur) void applyAlbumChange([cur.id], !cur.inAlbum)
			}
		}
		window.addEventListener("keydown", onKeyDown, true)
		return () => window.removeEventListener("keydown", onKeyDown, true)
	}, [previewId, visibleOrder, items, applyAlbumChange, replayLive, closePreview])

	const GRID_PAD_X = 16
	const GRID_GAP = 8
	const HEADER_HEIGHT = 34
	const MONTH_GAP = 14

	// Precompute virtual rows and exact Y offsets for every month header and tile row
	const virtualLayout = useMemo(() => {
		const innerWidth = Math.max(200, viewport.width - GRID_PAD_X * 2)
		const cols = Math.max(1, Math.floor((innerWidth + GRID_GAP) / (tileSize + GRID_GAP)))
		const cellSize = (innerWidth - GRID_GAP * (cols - 1)) / cols
		const rowStep = cellSize + GRID_GAP

		type VirtualRow =
			| { kind: "header"; key: string; monthKey: string; label: string; inCount: number; total: number; y: number; height: number }
			| { kind: "tiles"; key: string; monthKey: string; items: YearPhotoItem[]; y: number; height: number }

		const rows: VirtualRow[] = []
		const monthTops = new Map<string, number>()
		const itemPos = new Map<string, { rowIdx: number; colIdx: number; y: number; height: number }>()
		let y = 8

		for (let mIdx = 0; mIdx < months.length; mIdx++) {
			const [monthKey, g] = months[mIdx]
			if (mIdx > 0) y += MONTH_GAP
			monthTops.set(monthKey, y)
			rows.push({
				kind: "header",
				key: `h:${monthKey}`,
				monthKey,
				label: g.label,
				inCount: g.inCount,
				total: g.items.length,
				y,
				height: HEADER_HEIGHT
			})
			y += HEADER_HEIGHT

			for (let i = 0; i < g.items.length; i += cols) {
				const slice = g.items.slice(i, i + cols)
				const rowIdx = rows.length
				rows.push({
					kind: "tiles",
					key: `r:${monthKey}:${i}`,
					monthKey,
					items: slice,
					y,
					height: cellSize
				})
				for (let c = 0; c < slice.length; c++) {
					itemPos.set(slice[c].id, { rowIdx, colIdx: c, y, height: cellSize })
				}
				y += rowStep
			}
		}

		return { rows, monthTops, itemPos, totalHeight: y + 32, cols, cellSize }
	}, [months, viewport.width, tileSize])

	const virtualLayoutRef = useRef(virtualLayout)
	virtualLayoutRef.current = virtualLayout

	const activeFocusId = focusedId && visibleOrder.includes(focusedId) ? focusedId : (visibleOrder[0] ?? null)

	const focusTileById = useCallback((id: string) => {
		setFocusedId(id)
		const pos = virtualLayoutRef.current.itemPos.get(id)
		const scroller = scrollRef.current
		if (pos && scroller) {
			const top = scroller.scrollTop
			const bottom = top + scroller.clientHeight
			if (pos.y < top + 12) {
				const nextTop = Math.max(0, pos.y - 16)
				scroller.scrollTop = nextTop
				setScrollTop(nextTop)
			} else if (pos.y + pos.height > bottom - 12) {
				const nextTop = pos.y + pos.height - scroller.clientHeight + 16
				scroller.scrollTop = nextTop
				setScrollTop(nextTop)
			}
		}
		const el = scroller?.querySelector<HTMLElement>(`[data-id="${id}"]`)
		if (el) {
			el.focus({ preventScroll: true })
			pendingFocusIdRef.current = null
		} else {
			pendingFocusIdRef.current = id
		}
	}, [])

	// Complete focus transfer after closing preview or once a newly scrolled virtual row mounts
	useEffect(() => {
		if (previewId) return
		const targetId = pendingFocusIdRef.current
		if (!targetId) return
		const scroller = scrollRef.current
		const pos = virtualLayoutRef.current.itemPos.get(targetId)
		if (pos && scroller) {
			const top = scroller.scrollTop
			const bottom = top + scroller.clientHeight
			if (pos.y < top + 12) {
				const nextTop = Math.max(0, pos.y - 16)
				scroller.scrollTop = nextTop
				setScrollTop(nextTop)
			} else if (pos.y + pos.height > bottom - 12) {
				const nextTop = pos.y + pos.height - scroller.clientHeight + 16
				scroller.scrollTop = nextTop
				setScrollTop(nextTop)
			}
		}
		const el = scroller?.querySelector<HTMLElement>(`[data-id="${targetId}"]`)
		if (el) {
			el.focus({ preventScroll: true })
			pendingFocusIdRef.current = null
		}
	}, [previewId, focusedId, scrollTop, visibleOrder])

	const handleTileKeyDown = useCallback(
		(item: YearPhotoItem, e: React.KeyboardEvent) => {
			if (e.target !== e.currentTarget) return
			const order = visibleOrderRef.current
			const idx = order.indexOf(item.id)
			if (e.key === " ") {
				e.preventDefault()
				setPreviewId(item.id)
			} else if (e.key === "Enter") {
				e.preventDefault()
				handleToggle(item, e as unknown as React.MouseEvent)
			} else if (e.key === "ArrowRight" && idx >= 0 && idx < order.length - 1) {
				e.preventDefault()
				focusTileById(order[idx + 1])
			} else if (e.key === "ArrowLeft" && idx > 0) {
				e.preventDefault()
				focusTileById(order[idx - 1])
			} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault()
				const dir = e.key === "ArrowDown" ? 1 : -1
				const { rows, itemPos } = virtualLayoutRef.current
				const cur = itemPos.get(item.id)
				if (!cur) return
				for (let r = cur.rowIdx + dir; r >= 0 && r < rows.length; r += dir) {
					const row = rows[r]
					if (row.kind === "tiles" && row.items.length > 0) {
						const nextItem = row.items[Math.min(cur.colIdx, row.items.length - 1)]
						focusTileById(nextItem.id)
						break
					}
				}
			} else if (e.key === "Home" && order.length > 0) {
				e.preventDefault()
				focusTileById(order[0])
			} else if (e.key === "End" && order.length > 0) {
				e.preventDefault()
				focusTileById(order[order.length - 1])
			}
		},
		[handleToggle, focusTileById]
	)

	// Binary search the visible slice of virtual rows (+ overscan above & below)
	const { visibleRows, activeMonthKey } = useMemo(() => {
		const { rows } = virtualLayout
		if (!rows.length) return { visibleRows: rows, activeMonthKey: null as string | null }
		const overscan = Math.max(360, virtualLayout.cellSize * 2)
		const minY = Math.max(0, scrollTop - overscan)
		const maxY = scrollTop + viewport.height + overscan

		let lo = 0
		let hi = rows.length - 1
		while (lo < hi) {
			const mid = (lo + hi) >>> 1
			if (rows[mid].y + rows[mid].height < minY) lo = mid + 1
			else hi = mid
		}
		const startIdx = lo

		let endIdx = startIdx
		while (endIdx < rows.length && rows[endIdx].y <= maxY) endIdx++

		// Find active month for the top of the viewport
		let mLo = 0
		let mHi = rows.length - 1
		while (mLo < mHi) {
			const mid = (mLo + mHi + 1) >>> 1
			if (rows[mid].y <= scrollTop + 24) mLo = mid
			else mHi = mid - 1
		}

		return {
			visibleRows: rows.slice(startIdx, endIdx),
			activeMonthKey: rows[mLo]?.monthKey ?? null
		}
	}, [virtualLayout, scrollTop, viewport.height])

	const scrollToMonth = (key: string) => {
		const top = virtualLayout.monthTops.get(key)
		if (top !== undefined && scrollRef.current) {
			scrollRef.current.scrollTo({ top: Math.max(0, top - 8), behavior: "instant" })
		}
	}

	const rafScrollRef = useRef<number | null>(null)
	const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
		const nextTop = e.currentTarget.scrollTop
		if (rafScrollRef.current !== null) return
		rafScrollRef.current = requestAnimationFrame(() => {
			rafScrollRef.current = null
			setScrollTop(scrollRef.current?.scrollTop ?? nextTop)
		})
	}, [])

	useEffect(
		() => () => {
			if (rafScrollRef.current !== null) cancelAnimationFrame(rafScrollRef.current)
		},
		[]
	)

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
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
					Arrows move · Enter check · Space preview · ⇧-click range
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
							className={cn(
								"pressable inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] cursor-pointer",
								activeMonthKey === key
									? "border-primary/60 bg-primary/15 text-foreground"
									: "border-border/60 bg-card/70 text-muted-foreground hover:border-border hover:text-foreground"
							)}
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

			{/* Virtualized Main Photo Grid */}
			<div ref={scrollRef} onScroll={handleScroll} role="listbox" aria-label={`${year} Photos`} aria-multiselectable="true" className="flex-1 overflow-y-auto px-4">
				{loading && items.length === 0 ? (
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
					<div className="relative w-full" style={{ height: virtualLayout.totalHeight }}>
						{visibleRows.map(row =>
							row.kind === "header" ? (
								<div
									key={row.key}
									style={{ transform: `translate3d(0, ${row.y}px, 0)`, height: row.height }}
									className="absolute inset-x-0 top-0 flex items-center"
								>
									<h2 className="text-xs font-semibold text-foreground">
										{row.label}
										<span className="ml-2 font-normal text-muted-foreground tabular-nums">
											<span className={row.inCount > 0 ? "font-medium text-primary" : ""}>{row.inCount}</span> of {row.total} in album
										</span>
									</h2>
								</div>
							) : (
								<div
									key={row.key}
									style={{
										transform: `translate3d(0, ${row.y}px, 0)`,
										height: row.height,
										gridTemplateColumns: `repeat(${virtualLayout.cols}, minmax(0, 1fr))`
									}}
									className="absolute inset-x-0 top-0 grid gap-2"
								>
									{row.items.map(item => (
										<PhotoTile
											key={item.id}
											item={item}
											inAlbum={item.inAlbum}
											focused={activeFocusId === item.id}
											dimUnselected={albumFilter === "all"}
											pending={pendingIds.has(item.id)}
											imported={importedIds.has(item.id)}
											placedAt={placement.get(item.id)}
											onToggle={handleToggle}
											onPreview={setPreviewId}
											onFocus={setFocusedId}
											onKeyDown={handleTileKeyDown}
										/>
									))}
								</div>
							)
						)}
					</div>
				)}
			</div>

			{/* Lightbox Preview */}
			{previewItem && (
				<div
					ref={lightboxRef}
					tabIndex={-1}
					role="dialog"
					aria-modal="true"
					aria-label={previewItem.filename}
					onClick={closePreview}
					className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm outline-none"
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
							{placement.get(previewItem.id)?.frame !== undefined && (
								<span className="rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
									Frame {pad(placement.get(previewItem.id)!.frame! + 1)}
								</span>
							)}
							{placement.get(previewItem.id)?.inBurst && (
								<span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
									In Burst
								</span>
							)}
							{placement.get(previewItem.id)?.inClosing && (
								<span className="rounded bg-pink-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-pink-300">
									Closing Stack
								</span>
							)}
						</div>

						<div className="flex items-center gap-2">
							{previewItem.kind === "live" && !videoFailed && (
								<Button variant="secondary" size="sm" onClick={replayLive}>
									<CircleDot className={cn("h-3.5 w-3.5 text-emerald-400", livePlaying && "animate-pulse")} />
									<span>{livePlaying ? "Playing Live" : "Replay Live"}</span>
								</Button>
							)}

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

							<Button variant="ghost" size="icon-sm" onClick={closePreview} aria-label="Close preview">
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

						<div
							onClick={e => e.stopPropagation()}
							className={cn(
								"relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-lg shadow-2xl",
								previewItem.inAlbum && "ring-2 ring-primary"
							)}
						>
							{previewItem.kind === "video" && !videoFailed ? (
								<video
									key={previewItem.id}
									src={videoUrl(previewItem.id)}
									poster={viewUrl(previewItem.id)}
									controls
									autoPlay
									loop
									playsInline
									onCanPlay={() => setMediaLoading(false)}
									onError={() => {
										setMediaLoading(false)
										setVideoFailed(true)
									}}
									className="max-h-[calc(100vh-8rem)] max-w-[calc(100vw-8rem)] rounded-lg bg-black object-contain"
								/>
							) : (
								<>
									<img
										key={`img:${previewItem.id}`}
										src={viewUrl(previewItem.id)}
										alt={previewItem.filename}
										className="max-h-[calc(100vh-8rem)] max-w-[calc(100vw-8rem)] rounded-lg object-contain"
									/>
									{previewItem.kind === "live" && !videoFailed && (
										<video
											key={`live:${previewItem.id}`}
											ref={liveVideoRef}
											src={videoUrl(previewItem.id)}
											autoPlay
											playsInline
											muted
											onCanPlay={() => setMediaLoading(false)}
											onPlay={() => setLivePlaying(true)}
											onEnded={() => setLivePlaying(false)}
											onError={() => {
												setMediaLoading(false)
												setLivePlaying(false)
												setVideoFailed(true)
											}}
											className={cn(
												"pointer-events-none absolute inset-0 h-full w-full rounded-lg object-contain transition-opacity duration-200",
												livePlaying ? "opacity-100" : "opacity-0"
											)}
										/>
									)}
								</>
							)}

							{mediaLoading && (
								<div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1 text-[11px] text-white">
									<Loader2 className="h-3 w-3 animate-spin text-primary" />
									<span>{previewItem.kind === "video" ? "Loading video…" : "Loading Live Photo…"}</span>
								</div>
							)}
						</div>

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
						<span>
							← / → browse · Enter check{previewItem.kind === "live" ? " · L replay live" : ""} · Space / Esc close
						</span>
					</div>
				</div>
			)}
		</div>
	)
}
