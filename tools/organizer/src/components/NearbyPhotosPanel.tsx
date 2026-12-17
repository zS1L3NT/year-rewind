import {
	ArrowLeftRight,
	CalendarDays,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	CircleDot,
	Film,
	Heart,
	Loader2,
	Plus,
	RefreshCw,
	X
} from "lucide-react"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { MediaBadge } from "@/components/MediaBadge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { slotRole } from "@/lib/layouts"
import {
	type Frame,
	type ItemPlacement,
	type LibraryItem,
	type NearbyPhotosResponse,
	type YearPhotoItem
} from "@/lib/types"
import { clock, cn, mediaSrc, pad } from "@/lib/utils"

type StatusFilter = "all" | "not-added"

const DAY_WINDOWS = [
	{ days: 0, label: "Day" },
	{ days: 1, label: "±1d" },
	{ days: 3, label: "±3d" },
	{ days: 7, label: "±7d" }
] as const

const STORAGE_DAYS_KEY = "organizer-nearby-days"
const nearbyCache = new Map<string, NearbyPhotosResponse>()

const readStoredDays = (): number => {
	try {
		const raw = Number(localStorage.getItem(STORAGE_DAYS_KEY))
		if (DAY_WINDOWS.some(w => w.days === raw)) return raw
	} catch {}
	return 1
}

const localDayKey = (d: Date) =>
	`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

const formatShortDay = (iso: string) => {
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return ""
	return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

const formatDayHeading = (dayKey: string) => {
	const [y, m, d] = dayKey.split("-").map(Number)
	const date = new Date(y, (m || 1) - 1, d || 1)
	return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
}

const formatDateTime = (iso: string) => {
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return ""
	return d.toLocaleString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit"
	})
}

const pickerThumbUrl = (id: string) => `/api/photos-picker/thumb/${encodeURIComponent(id)}`
const pickerViewUrl = (id: string) => `/api/photos-picker/view/${encodeURIComponent(id)}`
const pickerVideoUrl = (id: string) => `/api/photos-picker/video/${encodeURIComponent(id)}`

interface NearbyPhotosPanelProps {
	frameIdx: number
	frame: Frame
	frames: Frame[]
	selectedSlot: number
	selectedSlotLabel: string | null
	layoutKind: string
	libraryItems: LibraryItem[]
	byId: Map<string, LibraryItem>
	placement: Map<string, ItemPlacement>
	excludedIds: Set<string>
	onAddToFrame: (id: string) => void
	onReplaceSlot: (slotIdx: number, id: string) => void
	onSelectSlot: (slotIdx: number) => void
	onImportItem: (id: string) => Promise<LibraryItem | null>
	onPreviewOpenChange: (open: boolean) => void
}

interface NearbyTileProps {
	item: YearPhotoItem
	libItem?: LibraryItem
	slotIdxInFrame: number
	slotRoleLabel?: string
	placedAt?: ItemPlacement
	excluded: boolean
	importing: boolean
	canReplace: boolean
	selectedSlotLabel: string | null
	frameNumber: number
	onPreview: (id: string) => void
	onAdd: (item: YearPhotoItem) => void
	onReplace: (item: YearPhotoItem) => void
}

const NearbyTile = memo(function NearbyTile({
	item,
	libItem,
	slotIdxInFrame,
	slotRoleLabel,
	placedAt,
	excluded,
	importing,
	canReplace,
	selectedSlotLabel,
	frameNumber,
	onPreview,
	onAdd,
	onReplace
}: NearbyTileProps) {
	const inThisFrame = slotIdxInFrame >= 0
	const inOtherMainFrame = placedAt?.frame !== undefined && !inThisFrame
	const inBurst = Boolean(placedAt?.inBurst)
	const inClosing = Boolean(placedAt?.inClosing)
	const inAnyBurst = inBurst || inClosing
	const imported = Boolean(libItem)
	const thumbSrc = libItem ? mediaSrc(libItem.thumb) : pickerThumbUrl(item.id)

	const otherLabel = inOtherMainFrame ? `Frame ${pad(placedAt!.frame! + 1)}` : ""
	const keepLabel = inBurst && inClosing ? "Burst & Closing Stack" : inClosing ? "Closing Stack" : "Burst"
	const addTitle = !imported
		? `Import from Photos & add to Frame ${pad(frameNumber)}`
		: inOtherMainFrame
			? `Move from ${otherLabel} to Frame ${pad(frameNumber)}`
			: inAnyBurst
				? `Add to Frame ${pad(frameNumber)} (keeps ${keepLabel})`
				: `Add to Frame ${pad(frameNumber)}`
	const replaceTitle = !imported
		? `Import from Photos & replace ${selectedSlotLabel}`
		: inOtherMainFrame
			? `Move from ${otherLabel} to replace ${selectedSlotLabel}`
			: inAnyBurst
				? `Replace ${selectedSlotLabel} (keeps ${keepLabel})`
				: `Replace ${selectedSlotLabel}`

	return (
		<div
			role="button"
			tabIndex={0}
			draggable={imported && !inThisFrame}
			onDragStart={e => {
				if (!imported || inThisFrame) return
				e.dataTransfer.setData("text/plain", JSON.stringify([item.id]))
				e.dataTransfer.effectAllowed = "move"
			}}
			onClick={() => onPreview(item.id)}
			onKeyDown={e => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault()
					onPreview(item.id)
				}
			}}
			title={`${item.filename} · ${formatDateTime(item.date)}${!imported ? " · Not in Rewind album yet" : ""}`}
			className={cn(
				"group relative aspect-square overflow-hidden rounded-md bg-background/90 cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-primary",
				inThisFrame
					? "ring-2 ring-primary ring-inset"
					: imported
						? "ring-1 ring-inset ring-border/80 hover:ring-foreground/50"
						: "ring-1 ring-inset ring-border/40 hover:ring-foreground/50"
			)}
		>
			<img
				src={thumbSrc}
				loading="lazy"
				decoding="async"
				draggable={false}
				alt={item.filename}
				className={cn(
					"pointer-events-none h-full w-full object-contain transition-opacity duration-150",
					excluded && "opacity-45 grayscale",
					importing && "opacity-40"
				)}
			/>

			{inThisFrame && (
				<div className="pointer-events-none absolute inset-0 z-[2] rounded-md border-2 border-primary" />
			)}

			{/* Top-left: compact video/live indicator so photos stay uncluttered */}
			{item.kind !== "photo" && (
				<span
					className={cn(
						"pointer-events-none absolute left-1 top-1 z-[3] flex items-center gap-0.5 rounded bg-black/75 px-1 py-0.5 text-[9px] font-medium leading-none backdrop-blur-sm",
						item.kind === "live" ? "text-emerald-400" : "text-indigo-300"
					)}
				>
					{item.kind === "live" ? <CircleDot className="h-2.5 w-2.5" /> : <Film className="h-2.5 w-2.5" />}
				</span>
			)}

			{/* Top-right: placement / library status badge */}
			<div className="pointer-events-none absolute right-1 top-1 z-[3] flex items-center gap-0.5">
				{inThisFrame ? (
					<span className="rounded bg-primary px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-primary-foreground shadow tabular-nums">
						{slotRoleLabel}
					</span>
				) : inOtherMainFrame ? (
					<span className="rounded bg-primary/90 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black shadow tabular-nums">
						F{pad(placedAt!.frame! + 1)}
					</span>
				) : !inAnyBurst && excluded ? (
					<span className="rounded bg-zinc-800/90 px-1 py-0.5 font-mono text-[8px] font-semibold leading-none text-zinc-300">
						Excl
					</span>
				) : !inAnyBurst && imported ? (
					<span
						title="Already in Rewind library (unplaced)"
						className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_0_1.5px_rgba(0,0,0,0.75)]"
					/>
				) : null}
				{inBurst && (
					<span
						title="Burst"
						className="rounded bg-sky-400 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black shadow tabular-nums"
					>
						B
					</span>
				)}
				{inClosing && (
					<span
						title="Closing Stack"
						className="rounded bg-pink-400 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-black shadow tabular-nums"
					>
						C
					</span>
				)}
			</div>

			{/* Bottom-left: favorite heart */}
			{item.favorite && (
				<span className="pointer-events-none absolute bottom-1 left-1 z-[3] rounded bg-black/70 px-1 py-0.5 text-[9px] leading-none text-rose-400">
					♥
				</span>
			)}

			{/* Bottom-right: video duration (hides on hover when action buttons show) */}
			{item.kind === "video" && item.duration ? (
				<span
					className={cn(
						"pointer-events-none absolute bottom-1 right-1 z-[3] rounded bg-black/75 px-1 py-0.5 font-mono text-[8px] font-semibold leading-none text-white tabular-nums",
						!inThisFrame && "group-hover:opacity-0"
					)}
				>
					{clock(item.duration)}
				</span>
			) : null}

			{/* Hover quick-actions for photos not already in this frame */}
			{!inThisFrame && !importing && (
				<div className="absolute bottom-1 right-1 z-[4] flex items-center gap-0.5 opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100">
					{canReplace && selectedSlotLabel && (
						<button
							type="button"
							tabIndex={-1}
							onClick={e => {
								e.stopPropagation()
								onReplace(item)
							}}
							title={replaceTitle}
							aria-label={replaceTitle}
							className="pressable flex h-5 w-5 items-center justify-center rounded bg-zinc-900/90 text-white ring-1 ring-white/25 hover:bg-zinc-800 cursor-pointer"
						>
							<ArrowLeftRight className="h-2.5 w-2.5" />
						</button>
					)}
					<button
						type="button"
						tabIndex={-1}
						onClick={e => {
							e.stopPropagation()
							onAdd(item)
						}}
						title={addTitle}
						aria-label={addTitle}
						className="pressable flex h-5 w-5 items-center justify-center rounded bg-primary text-primary-foreground shadow hover:bg-primary/90 cursor-pointer"
					>
						<Plus className="h-3 w-3 stroke-[2.5]" />
					</button>
				</div>
			)}

			{importing && (
				<div className="absolute inset-0 z-[5] flex items-center justify-center bg-black/55">
					<Loader2 className="h-4 w-4 animate-spin text-primary" />
				</div>
			)}
		</div>
	)
})

export function NearbyPhotosPanel({
	frameIdx,
	frame,
	frames,
	selectedSlot,
	selectedSlotLabel,
	layoutKind,
	libraryItems,
	byId,
	placement,
	excludedIds,
	onAddToFrame,
	onReplaceSlot,
	onSelectSlot,
	onImportItem,
	onPreviewOpenChange
}: NearbyPhotosPanelProps) {
	const [collapsed, setCollapsed] = useState(false)
	const [days, setDays] = useState<number>(readStoredDays)
	const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
	const [favoritesOnly, setFavoritesOnly] = useState(false)
	const [reloadNonce, setReloadNonce] = useState(0)

	const [loading, setLoading] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [photosAvailable, setPhotosAvailable] = useState(true)
	const [albumName, setAlbumName] = useState("")
	const [remoteItems, setRemoteItems] = useState<YearPhotoItem[]>([])
	const [importingIds, setImportingIds] = useState<Set<string>>(new Set())

	const [previewId, setPreviewId] = useState<string | null>(null)
	const [mediaLoading, setMediaLoading] = useState(false)
	const [livePlaying, setLivePlaying] = useState(false)
	const [videoFailed, setVideoFailed] = useState(false)
	const liveVideoRef = useRef<HTMLVideoElement | null>(null)
	const lightboxRef = useRef<HTMLDivElement | null>(null)

	useEffect(() => {
		try {
			localStorage.setItem(STORAGE_DAYS_KEY, String(days))
		} catch {}
	}, [days])

	useEffect(() => {
		onPreviewOpenChange(previewId !== null)
		return () => onPreviewOpenChange(false)
	}, [previewId, onPreviewOpenChange])

	// Determine the anchor date: selected clip -> first clip in frame -> nearest neighboring frame.
	const anchor = useMemo(() => {
		const validItems = frame.items.filter(x => byId.has(x.id))
		const selectedLib = validItems[selectedSlot] ? byId.get(validItems[selectedSlot].id) : undefined
		if (selectedLib?.date) {
			const d = new Date(selectedLib.date)
			if (!Number.isNaN(d.getTime())) return { iso: selectedLib.date, dayKey: localDayKey(d), inferredFrom: null as number | null }
		}
		for (const x of validItems) {
			const m = byId.get(x.id)
			if (m?.date) {
				const d = new Date(m.date)
				if (!Number.isNaN(d.getTime())) return { iso: m.date, dayKey: localDayKey(d), inferredFrom: null as number | null }
			}
		}
		for (let offset = 1; offset < frames.length; offset++) {
			for (const idx of [frameIdx - offset, frameIdx + offset]) {
				if (idx < 0 || idx >= frames.length) continue
				for (const x of frames[idx].items) {
					const m = byId.get(x.id)
					if (m?.date) {
						const d = new Date(m.date)
						if (!Number.isNaN(d.getTime())) return { iso: m.date, dayKey: localDayKey(d), inferredFrom: idx }
					}
				}
			}
		}
		return null
	}, [frame.items, selectedSlot, frames, frameIdx, byId])

	const anchorDayKey = anchor?.dayKey ?? null
	const anchorIso = anchor?.iso ?? null

	// Fetch nearby photos from Apple Photos SQLite (cached per dayKey + window).
	useEffect(() => {
		if (!anchorDayKey || !anchorIso) {
			setRemoteItems([])
			setLoading(false)
			setError(null)
			return
		}

		const cacheKey = `${anchorDayKey}:${days}`
		const cached = reloadNonce === 0 ? nearbyCache.get(cacheKey) : undefined
		if (cached) {
			setRemoteItems(cached.items)
			setPhotosAvailable(cached.photosAvailable)
			setAlbumName(cached.albumName)
			setError(null)
			setLoading(false)
			return
		}

		const controller = new AbortController()
		setLoading(true)
		setError(null)

		fetch(`/api/photos-picker/nearby?date=${encodeURIComponent(anchorIso)}&days=${days}`, { signal: controller.signal })
			.then(async res => {
				const text = await res.text()
				if (!res.ok) {
					let msg = text.trim() || `HTTP ${res.status}`
					try {
						msg = (JSON.parse(text) as { error?: string }).error || msg
					} catch {}
					if (res.status === 404) {
						msg = "Nearby Photos API not available — restart `bun tools/organizer/server.ts` and reload."
					}
					throw new Error(msg)
				}
				return JSON.parse(text) as NearbyPhotosResponse
			})
			.then(data => {
				if (controller.signal.aborted) return
				nearbyCache.set(cacheKey, data)
				if (nearbyCache.size > 40) {
					const oldest = nearbyCache.keys().next().value
					if (oldest) nearbyCache.delete(oldest)
				}
				setRemoteItems(data.items)
				setPhotosAvailable(data.photosAvailable)
				setAlbumName(data.albumName)
			})
			.catch(err => {
				if (controller.signal.aborted) return
				setError(err instanceof Error ? err.message : "Could not load nearby photos")
			})
			.finally(() => {
				if (!controller.signal.aborted) setLoading(false)
			})

		return () => controller.abort()
	}, [anchorDayKey, anchorIso, days, reloadNonce])

	// Merge Apple Photos results with imported library items in the same local date window.
	const allNearby = useMemo(() => {
		if (!anchorDayKey) return []
		const [y, m, d] = anchorDayKey.split("-").map(Number)
		const startMs = new Date(y, m - 1, d - days, 0, 0, 0, 0).getTime()
		const endMs = new Date(y, m - 1, d + days + 1, 0, 0, 0, 0).getTime()

		const merged = new Map<string, YearPhotoItem>()
		for (const item of remoteItems) merged.set(item.id, item)
		for (const lib of libraryItems) {
			const t = new Date(lib.date).getTime()
			if (Number.isNaN(t) || t < startMs || t >= endMs) continue
			if (!merged.has(lib.id)) {
				merged.set(lib.id, {
					id: lib.id,
					filename: lib.filename,
					date: lib.date,
					width: lib.width,
					height: lib.height,
					favorite: Boolean(lib.favorite),
					kind: lib.kind,
					duration: lib.duration,
					inAlbum: true
				})
			}
		}

		return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date) || a.filename.localeCompare(b.filename))
	}, [anchorDayKey, days, remoteItems, libraryItems])

	const counts = useMemo(() => {
		let notAdded = 0
		let favorites = 0
		for (const i of allNearby) {
			if (!byId.has(i.id)) notAdded++
			if (i.favorite) favorites++
		}
		return { total: allNearby.length, notAdded, favorites }
	}, [allNearby, byId])

	const visibleItems = useMemo(
		() =>
			allNearby.filter(i => {
				if (statusFilter === "not-added" && byId.has(i.id)) return false
				if (favoritesOnly && !i.favorite) return false
				return true
			}),
		[allNearby, statusFilter, favoritesOnly, byId]
	)

	const visibleOrder = useMemo(() => visibleItems.map(i => i.id), [visibleItems])

	const dayGroups = useMemo(() => {
		const groups = new Map<string, YearPhotoItem[]>()
		for (const item of visibleItems) {
			const k = localDayKey(new Date(item.date))
			let arr = groups.get(k)
			if (!arr) {
				arr = []
				groups.set(k, arr)
			}
			arr.push(item)
		}
		return [...groups.entries()]
	}, [visibleItems])

	const frameSlotIndex = useMemo(() => {
		const map = new Map<string, number>()
		const valid = frame.items.filter(x => byId.has(x.id))
		valid.forEach((x, idx) => map.set(x.id, idx))
		return map
	}, [frame.items, byId])

	const roleForSlot = useCallback((idx: number) => slotRole(layoutKind, idx, "#"), [layoutKind])

	const ensureImportedAndRun = useCallback(
		async (item: YearPhotoItem, action: (id: string) => void) => {
			if (byId.has(item.id)) {
				action(item.id)
				return
			}
			if (importingIds.has(item.id)) return

			setImportingIds(prev => new Set(prev).add(item.id))
			const toastId = toast.loading(`Importing ${item.filename} from Apple Photos…`)
			try {
				const imported = await onImportItem(item.id)
				if (!imported) {
					toast.dismiss(toastId)
					return
				}
				// Mark cached nearby entries as inAlbum so UI reflects album membership immediately.
				setRemoteItems(prev => prev.map(x => (x.id === item.id ? { ...x, inAlbum: true } : x)))
				for (const entry of nearbyCache.values()) {
					for (const x of entry.items) {
						if (x.id === item.id) x.inAlbum = true
					}
				}
				toast.dismiss(toastId)
				action(imported.id)
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Failed to import photo", { id: toastId })
			} finally {
				setImportingIds(prev => {
					const next = new Set(prev)
					next.delete(item.id)
					return next
				})
			}
		},
		[byId, importingIds, onImportItem]
	)

	const handleAdd = useCallback(
		(item: YearPhotoItem) => {
			void ensureImportedAndRun(item, id => onAddToFrame(id))
		},
		[ensureImportedAndRun, onAddToFrame]
	)

	const handleReplace = useCallback(
		(item: YearPhotoItem) => {
			if (selectedSlotLabel === null) {
				handleAdd(item)
				return
			}
			void ensureImportedAndRun(item, id => onReplaceSlot(selectedSlot, id))
		},
		[ensureImportedAndRun, handleAdd, onReplaceSlot, selectedSlot, selectedSlotLabel]
	)

	const previewItem = useMemo(() => (previewId ? allNearby.find(i => i.id === previewId) ?? null : null), [previewId, allNearby])

	// Reset video/live playback state whenever the lightbox switches items.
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

	// Capture-phase lightbox keyboard navigation so FrameEditor / App shortcuts never fire underneath.
	useEffect(() => {
		if (!previewId || !previewItem) return
		lightboxRef.current?.focus({ preventScroll: true })
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return
			const idx = visibleOrder.indexOf(previewId)
			if (e.key === "Escape" || e.key === " ") {
				e.preventDefault()
				e.stopPropagation()
				setPreviewId(null)
			} else if (e.key === "ArrowRight" && idx >= 0 && idx < visibleOrder.length - 1) {
				e.preventDefault()
				e.stopPropagation()
				setPreviewId(visibleOrder[idx + 1])
			} else if (e.key === "ArrowLeft" && idx > 0) {
				e.preventDefault()
				e.stopPropagation()
				setPreviewId(visibleOrder[idx - 1])
			} else if (e.key.toLowerCase() === "l" && previewItem.kind === "live") {
				e.preventDefault()
				e.stopPropagation()
				replayLive()
			} else if (e.key === "Enter") {
				e.preventDefault()
				e.stopPropagation()
				if (!frameSlotIndex.has(previewItem.id)) handleAdd(previewItem)
			} else if (e.key.toLowerCase() === "r" && selectedSlotLabel && !frameSlotIndex.has(previewItem.id)) {
				e.preventDefault()
				e.stopPropagation()
				handleReplace(previewItem)
			}
		}
		window.addEventListener("keydown", onKeyDown, true)
		return () => window.removeEventListener("keydown", onKeyDown, true)
	}, [previewId, previewItem, visibleOrder, frameSlotIndex, selectedSlotLabel, replayLive, handleAdd, handleReplace])

	const canReplace = selectedSlotLabel !== null

	const previewLib = previewItem ? byId.get(previewItem.id) : undefined
	const previewViewSrc = previewItem ? (previewLib ? mediaSrc(previewLib.view) : pickerViewUrl(previewItem.id)) : ""
	const previewVideoSrc = previewItem
		? previewLib?.proxy
			? mediaSrc(previewLib.proxy)
			: pickerVideoUrl(previewItem.id)
		: ""
	const previewInThisFrame = previewItem ? frameSlotIndex.get(previewItem.id) : undefined
	const previewPlacedAt = previewItem ? placement.get(previewItem.id) : undefined
	const previewImporting = previewItem ? importingIds.has(previewItem.id) : false

	return (
		<div className="mt-4 flex flex-col border-t border-border/70 pt-3.5">
			{/* Section Header */}
			<div className="flex items-center justify-between gap-2">
				<button
					type="button"
					onClick={() => setCollapsed(c => !c)}
					aria-expanded={!collapsed}
					className="flex min-w-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground cursor-pointer"
				>
					<ChevronDown className={cn("h-3 w-3 shrink-0 transition-transform duration-200", collapsed && "-rotate-90")} />
					<CalendarDays className="h-3 w-3 shrink-0 text-primary/80" />
					<span className="truncate">
						{anchorIso ? `Around ${formatShortDay(anchorIso)}` : "Around This Day"}
					</span>
					{anchorIso && (
						<span className="shrink-0 font-normal opacity-70 tabular-nums">({counts.total})</span>
					)}
				</button>

				<div className="flex shrink-0 items-center gap-1">
					<div
						role="group"
						aria-label="Nearby day range"
						className="inline-flex rounded-md border border-border bg-background/80 p-0.5"
					>
						{DAY_WINDOWS.map(w => (
							<button
								key={w.days}
								type="button"
								aria-pressed={days === w.days}
								onClick={() => setDays(w.days)}
								className={cn(
									"pressable rounded px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums cursor-pointer",
									days === w.days
										? "bg-secondary text-foreground shadow-sm"
										: "text-muted-foreground hover:text-foreground"
								)}
							>
								{w.label}
							</button>
						))}
					</div>

					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								disabled={loading || !anchorDayKey}
								onClick={() => {
									if (anchorDayKey) nearbyCache.delete(`${anchorDayKey}:${days}`)
									setReloadNonce(n => n + 1)
								}}
								aria-label="Refresh nearby photos"
								className="pressable flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer"
							>
								<RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
							</button>
						</TooltipTrigger>
						<TooltipContent>Refresh from Apple Photos</TooltipContent>
					</Tooltip>
				</div>
			</div>

			{anchor?.inferredFrom !== null && anchor?.inferredFrom !== undefined && !collapsed && (
				<p className="mt-1 text-[10px] text-muted-foreground">
					Date inferred from Frame {pad(anchor.inferredFrom + 1)}
				</p>
			)}

			<div className={cn("collapse-panel", !collapsed ? "mt-2" : "mt-0")} data-open={!collapsed} aria-hidden={collapsed}>
				<div className="collapse-inner">
					{!anchor ? (
						<p className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-center text-[11px] text-muted-foreground">
							Place a clip on the timeline to browse photos from around that day.
						</p>
					) : (
						<div className="space-y-2">
							{/* Compact Filter Bar */}
							<div className="flex flex-wrap items-center justify-between gap-1.5">
								<div className="inline-flex items-center gap-1">
									<button
										type="button"
										aria-pressed={statusFilter === "all"}
										onClick={() => setStatusFilter("all")}
										className={cn(
											"pressable rounded-md border px-2 py-0.5 text-[10px] font-medium tabular-nums cursor-pointer",
											statusFilter === "all"
												? "border-border bg-secondary text-foreground"
												: "border-transparent text-muted-foreground hover:text-foreground"
										)}
									>
										All <span className="opacity-65">{counts.total}</span>
									</button>
									<button
										type="button"
										aria-pressed={statusFilter === "not-added"}
										onClick={() => setStatusFilter(s => (s === "not-added" ? "all" : "not-added"))}
										className={cn(
											"pressable rounded-md border px-2 py-0.5 text-[10px] font-medium tabular-nums cursor-pointer",
											statusFilter === "not-added"
												? "border-primary/50 bg-primary/15 text-primary"
												: "border-transparent text-muted-foreground hover:text-foreground"
										)}
									>
										Not added <span className="opacity-65">{counts.notAdded}</span>
									</button>
									<button
										type="button"
										aria-pressed={favoritesOnly}
										onClick={() => setFavoritesOnly(f => !f)}
										title="Favorites only"
										className={cn(
											"pressable inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums cursor-pointer",
											favoritesOnly
												? "border-rose-400/50 bg-rose-500/15 text-rose-300"
												: "border-transparent text-muted-foreground hover:text-foreground"
										)}
									>
										<Heart className={cn("h-2.5 w-2.5", favoritesOnly && "fill-current")} />
										<span className="opacity-75">{counts.favorites}</span>
									</button>
								</div>

								{!photosAvailable && (
									<span className="text-[10px] text-muted-foreground">Library only</span>
								)}
							</div>

							{error && (
								<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
									{error}
								</div>
							)}

							{loading && visibleItems.length === 0 ? (
								<div className="flex items-center justify-center gap-2 py-6 text-[11px] text-muted-foreground">
									<Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
									<span>Loading photos…</span>
								</div>
							) : visibleItems.length === 0 ? (
								<div className="rounded-lg border border-dashed border-border/80 px-3 py-5 text-center text-[11px] text-muted-foreground">
									{counts.total === 0
										? `No photos found ${days === 0 ? "on this day" : `within ±${days}d`}.`
										: "No photos match the current filter."}
								</div>
							) : (
								<div className="space-y-2.5 pb-2">
									{dayGroups.map(([dayKey, groupItems]) => {
										const isAnchorDay = dayKey === anchorDayKey
										return (
											<div key={dayKey} className="space-y-1">
												{days > 0 && (
													<div className="flex items-center justify-between text-[10px]">
														<span
															className={cn(
																"font-medium",
																isAnchorDay ? "text-primary" : "text-muted-foreground"
															)}
														>
															{formatDayHeading(dayKey)}
															{isAnchorDay ? " · This day" : ""}
														</span>
														<span className="font-mono text-[9px] text-muted-foreground/75 tabular-nums">
															{groupItems.length}
														</span>
													</div>
												)}
												<div
													className="grid gap-1.5 p-0.5"
													style={{ gridTemplateColumns: "repeat(auto-fill, minmax(74px, 1fr))" }}
												>
													{groupItems.map(item => {
														const slotIdx = frameSlotIndex.get(item.id) ?? -1
														return (
															<NearbyTile
																key={item.id}
																item={item}
																libItem={byId.get(item.id)}
																slotIdxInFrame={slotIdx}
																slotRoleLabel={slotIdx >= 0 ? roleForSlot(slotIdx) : undefined}
																placedAt={placement.get(item.id)}
																excluded={excludedIds.has(item.id)}
																importing={importingIds.has(item.id)}
																canReplace={canReplace}
																selectedSlotLabel={selectedSlotLabel}
																frameNumber={frameIdx + 1}
																onPreview={setPreviewId}
																onAdd={handleAdd}
																onReplace={handleReplace}
															/>
														)
													})}
												</div>
											</div>
										)
									})}
								</div>
							)}
						</div>
					)}
				</div>
			</div>

			{/* Full-Resolution Nearby Photo Lightbox */}
			{previewItem && (
				<div
					ref={lightboxRef}
					tabIndex={-1}
					role="dialog"
					aria-modal="true"
					aria-label={previewItem.filename}
					onClick={() => setPreviewId(null)}
					className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm outline-none"
				>
					<div
						onClick={e => e.stopPropagation()}
						className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/60 px-4"
					>
						<div className="flex min-w-0 items-center gap-2 text-xs">
							<MediaBadge kind={previewItem.kind} />
							<span className="truncate font-medium text-foreground">{previewItem.filename}</span>
							<span className="hidden text-muted-foreground sm:inline">{formatDateTime(previewItem.date)}</span>
							{previewItem.favorite && <span className="text-rose-400">♥</span>}
							{previewInThisFrame !== undefined ? (
								<span className="rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
									In Frame {pad(frameIdx + 1)} ({roleForSlot(previewInThisFrame)})
								</span>
							) : previewPlacedAt?.frame !== undefined ? (
								<span className="rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
									In Frame {pad(previewPlacedAt.frame + 1)}
								</span>
							) : !(previewPlacedAt?.inBurst || previewPlacedAt?.inClosing) && excludedIds.has(previewItem.id) ? (
								<span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">Excluded</span>
							) : !(previewPlacedAt?.inBurst || previewPlacedAt?.inClosing) && previewLib ? (
								<span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
									In library (unplaced)
								</span>
							) : !(previewPlacedAt?.inBurst || previewPlacedAt?.inClosing) ? (
								<span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
									Not in {albumName || "Rewind album"} yet
								</span>
							) : null}
							{previewPlacedAt?.inBurst && (
								<span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
									In Burst
								</span>
							)}
							{previewPlacedAt?.inClosing && (
								<span className="rounded bg-pink-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-pink-300">
									Closing Stack
								</span>
							)}
						</div>

						<div className="flex shrink-0 items-center gap-2">
							{previewItem.kind === "live" && !videoFailed && (
								<Button variant="secondary" size="sm" onClick={replayLive}>
									<CircleDot className={cn("h-3.5 w-3.5 text-emerald-400", livePlaying && "animate-pulse")} />
									<span>{livePlaying ? "Playing Live" : "Replay Live"}</span>
								</Button>
							)}

							{previewInThisFrame !== undefined ? (
								<Button
									variant="secondary"
									size="sm"
									onClick={() => {
										onSelectSlot(previewInThisFrame)
										setPreviewId(null)
									}}
								>
									<Check className="h-3.5 w-3.5 text-primary" />
									<span>Select {roleForSlot(previewInThisFrame)}</span>
								</Button>
							) : (
								<>
									{canReplace && selectedSlotLabel && (
										<Button
											variant="secondary"
											size="sm"
											disabled={previewImporting}
											onClick={() => handleReplace(previewItem)}
										>
											{previewImporting ? (
												<Loader2 className="h-3.5 w-3.5 animate-spin" />
											) : (
												<ArrowLeftRight className="h-3.5 w-3.5" />
											)}
											<span>
												{previewLib ? `Replace ${selectedSlotLabel}` : `Import & Replace ${selectedSlotLabel}`}
											</span>
										</Button>
									)}
									<Button
										variant="default"
										size="sm"
										disabled={previewImporting}
										onClick={() => handleAdd(previewItem)}
									>
										{previewImporting ? (
											<Loader2 className="h-3.5 w-3.5 animate-spin" />
										) : (
											<Plus className="h-3.5 w-3.5" />
										)}
										<span>
											{previewLib
												? previewPlacedAt?.frame !== undefined
													? `Move to Frame ${pad(frameIdx + 1)}`
													: `Add to Frame ${pad(frameIdx + 1)}`
												: `Import & Add`}
										</span>
									</Button>
								</>
							)}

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

						<div
							onClick={e => e.stopPropagation()}
							className={cn(
								"relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-lg shadow-2xl",
								previewInThisFrame !== undefined && "ring-2 ring-primary"
							)}
						>
							{previewItem.kind === "video" && !videoFailed ? (
								<video
									key={previewItem.id}
									src={previewVideoSrc}
									poster={previewViewSrc}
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
										src={previewViewSrc}
										alt={previewItem.filename}
										className="max-h-[calc(100vh-8rem)] max-w-[calc(100vw-8rem)] rounded-lg object-contain"
									/>
									{previewItem.kind === "live" && !videoFailed && (
										<video
											key={`live:${previewItem.id}`}
											ref={liveVideoRef}
											src={previewVideoSrc}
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

						{visibleOrder.indexOf(previewItem.id) >= 0 && visibleOrder.indexOf(previewItem.id) < visibleOrder.length - 1 && (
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
						{visibleOrder.indexOf(previewItem.id) >= 0 && (
							<span className="tabular-nums">
								{visibleOrder.indexOf(previewItem.id) + 1} / {visibleOrder.length}
							</span>
						)}
						<span>
							← / → browse
							{previewInThisFrame === undefined && " · Enter add"}
							{previewInThisFrame === undefined && canReplace && selectedSlotLabel ? ` · R replace ${selectedSlotLabel}` : ""}
							{previewItem.kind === "live" ? " · L replay live" : ""} · Space / Esc close
						</span>
					</div>
				</div>
			)}
		</div>
	)
}
