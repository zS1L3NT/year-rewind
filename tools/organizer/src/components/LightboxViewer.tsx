import * as DialogPrimitive from "@radix-ui/react-dialog"
import { ChevronLeft, ChevronRight, Crown, ImageOff, Sparkles, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { MediaBadge } from "@/components/MediaBadge"
import { Button } from "@/components/ui/button"
import { BURST, CLOSING, type FrameItem, type FrameKey, type ItemPlacement, type LibraryItem, type Plan, type UnplaceScope } from "@/lib/types"
import { clock, cn, mediaSrc, pad } from "@/lib/utils"
import { InlineTrimBar } from "./InlineTrimBar"

interface LightboxViewerProps {
	item: LibraryItem
	entry: FrameItem | null
	placement: Map<string, ItemPlacement>
	plan: Plan
	browsingList: string[]
	viewerFrame: FrameKey | null
	nextEmptyFrame: number
	onClose: () => void
	onNavigate: (id: string) => void
	onPlace: (ids: string[], dest: FrameKey) => void
	onUnplace: (ids: string[], scope?: UnplaceScope) => void
	onSetTrim: (itemId: string, trim: { start: number; end: number } | undefined) => void
	onSetStill: (itemId: string, still: boolean) => void
}

export function LightboxViewer({
	item,
	entry,
	placement,
	plan,
	browsingList,
	viewerFrame,
	nextEmptyFrame,
	onClose,
	onNavigate,
	onPlace,
	onUnplace,
	onSetTrim,
	onSetStill
}: LightboxViewerProps) {
	const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
	const [sendVal, setSendVal] = useState("")
	const [imgSrc, setImgSrc] = useState(() => mediaSrc(item.view))
	const [imgBroken, setImgBroken] = useState(false)
	const openerRef = useRef<HTMLElement | null>(null)

	useEffect(() => {
		setImgSrc(mediaSrc(item.view))
		setImgBroken(false)
	}, [item.id, item.view])

	useEffect(() => {
		const active = document.activeElement as HTMLElement | null
		if (active && active !== document.body && !active.closest("#lightbox")) {
			openerRef.current = active
		}
	}, [])

	const idx = browsingList.indexOf(item.id)
	const at = placement.get(item.id)
	const isExcluded = plan.excluded.includes(item.id)
	const moving = item.kind === "video" || Boolean(entry && !entry.still)
	const whereParts: string[] = []
	if (at?.frame !== undefined) whereParts.push(`Frame ${pad(at.frame + 1)}`)
	if (at?.inBurst) whereParts.push("Burst")
	if (at?.inClosing) whereParts.push("Closing Stack")
	const whereText = whereParts.length ? `In ${whereParts.join(" · ")}` : isExcluded ? "Excluded" : "Unplaced"
	const inClosingOnly = Boolean(at?.inClosing && !at?.inBurst)
	const inBurstOrClosing = Boolean(at?.inBurst || at?.inClosing)

	// Start playback at trim start when opened
	useEffect(() => {
		if (!videoEl || !moving) return
		const start = entry?.trim?.start ?? 0
		const onMeta = () => {
			if (start > 0) videoEl.currentTime = start
		}
		videoEl.addEventListener("loadedmetadata", onMeta, { once: true })
		if (videoEl.readyState >= 1 && start > 0) videoEl.currentTime = start
		videoEl.play().catch(() => {})
		return () => videoEl.removeEventListener("loadedmetadata", onMeta)
	}, [videoEl, item.id, moving, entry?.trim?.start])

	return (
		<DialogPrimitive.Root open onOpenChange={open => !open && onClose()}>
			<DialogPrimitive.Portal>
				<DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/92 backdrop-blur-sm" />
				<DialogPrimitive.Content
					id="lightbox"
					aria-describedby={undefined}
					onCloseAutoFocus={e => {
						const opener = openerRef.current
						if (opener && opener.isConnected && opener !== document.body) {
							e.preventDefault()
							opener.focus()
							return
						}
						const returnEl =
							viewerFrame === null
								? document.querySelector<HTMLElement>(`[role="listbox"] [data-id="${item.id}"]`)
								: (document.querySelector<HTMLElement>(`[data-clip-row="${item.id}"]`) ??
									document.querySelector<HTMLElement>("#frame-title"))
						if (returnEl) {
							e.preventDefault()
							returnEl.focus()
						}
					}}
					onClick={e => {
						if (e.target === e.currentTarget) onClose()
					}}
					className="fixed inset-0 z-50 flex flex-col p-5 outline-none"
				>
					<DialogPrimitive.Title className="sr-only">Preview: {item.filename}</DialogPrimitive.Title>
			{/* Close & Prev/Next */}
			<Button
				variant="secondary"
				size="icon"
				onClick={onClose}
				aria-label="Close lightbox"
				title="Close (Space or Esc)"
				className="absolute right-4 top-4 z-10 rounded-full bg-white/10 hover:bg-white/20 border-white/15"
			>
				<X className="h-4 w-4" />
			</Button>

			{idx > 0 && (
				<Button
					variant="secondary"
					size="icon"
					onClick={() => onNavigate(browsingList[idx - 1])}
					aria-label="Previous item"
					title="Previous (←)"
					className="absolute left-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/10 hover:bg-white/20 border-white/15"
				>
					<ChevronLeft className="h-5 w-5" />
				</Button>
			)}

			{idx !== -1 && idx < browsingList.length - 1 && (
				<Button
					variant="secondary"
					size="icon"
					onClick={() => onNavigate(browsingList[idx + 1])}
					aria-label="Next item"
					title="Next (→)"
					className="absolute right-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/10 hover:bg-white/20 border-white/15"
				>
					<ChevronRight className="h-5 w-5" />
				</Button>
			)}

			{/* Stage */}
			<div
				onClick={e => {
					if (e.target === e.currentTarget) onClose()
				}}
				className="relative flex min-h-0 flex-1 items-center justify-center"
			>
				{imgBroken && !(item.proxy && moving) ? (
					<div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card/80 px-6 py-8 text-center text-muted-foreground">
						<ImageOff className="h-7 w-7 opacity-70" />
						<span className="text-sm font-medium text-foreground">Preview unavailable</span>
						<span className="font-mono text-xs opacity-75">{item.filename}</span>
					</div>
				) : (
					<img
						src={imgSrc}
						alt=""
						onError={() => {
							const thumb = mediaSrc(item.thumb)
							if (imgSrc !== thumb) setImgSrc(thumb)
							else setImgBroken(true)
						}}
						className={cn("max-h-full max-w-full object-contain select-none", item.proxy && moving && "opacity-0")}
					/>
				)}
				{item.proxy && moving && (
					<video
						key={item.id}
						ref={setVideoEl}
						src={mediaSrc(item.proxy)}
						muted={item.kind === "live"}
						autoPlay
						loop
						playsInline
						className="absolute inset-0 m-auto max-h-full max-w-full object-contain"
					/>
				)}
			</div>

			{/* Trim Bar */}
			{item.proxy && (
				<div className="mx-auto mt-3 w-full max-w-3xl rounded-xl border border-border bg-card/90 p-3">
					<InlineTrimBar
						item={item}
						entry={entry}
						videoEl={videoEl}
						onSetTrim={trim => onSetTrim(item.id, trim)}
						onSetStill={still => onSetStill(item.id, still)}
					/>
				</div>
			)}

			{/* Caption Footer */}
			<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
				<MediaBadge kind={item.kind} still={Boolean(entry?.still)} />
				<span className="font-semibold text-foreground">{item.filename}</span>
				<span>{new Date(item.date).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
				<span className="tabular-nums">
					{item.width}×{item.height}
					{item.duration ? ` · ${clock(item.duration)}` : ""}
				</span>
				{idx !== -1 && (
					<span className="tabular-nums">
						{idx + 1} / {browsingList.length}
						{viewerFrame !== null
							? ` in ${viewerFrame === BURST ? "Burst" : viewerFrame === CLOSING ? "Closing Stack" : `Frame ${pad(viewerFrame + 1)}`}`
							: ""}
					</span>
				)}
				<span className={cn("font-medium", at && "text-primary")}>
					{whereText}
				</span>
				<div className="flex-1" />
				<Button
					variant={inBurstOrClosing ? "secondary" : "ghost"}
					size="xs"
					onClick={() =>
						inClosingOnly
							? onUnplace([item.id], "closing")
							: at?.inBurst
								? onUnplace([item.id], "burst")
								: onPlace([item.id], BURST)
					}
					title={
						inClosingOnly
							? "Remove from Closing Stack"
							: at?.inBurst
								? "Remove from Burst"
								: "Also add to Burst (B)"
					}
					className={cn(
						"h-6 border px-2 text-[11px]",
						inClosingOnly
							? "border-pink-400/45 bg-pink-500/15 text-pink-300 hover:bg-pink-500/25"
							: at?.inBurst
								? "border-sky-400/45 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
								: "border-border text-muted-foreground hover:text-foreground"
					)}
				>
					{inClosingOnly ? <Crown className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
					<span>{inClosingOnly ? "Closing Stack" : at?.inBurst ? "In Burst" : "+ Burst"}</span>
				</Button>
				<label className="inline-flex items-center gap-1.5">
					<span>Frame</span>
					<input
						value={sendVal}
						onChange={e => setSendVal(e.target.value)}
						onKeyDown={e => {
							if (e.key === "Escape") e.currentTarget.blur()
							if (e.key === "Enter") {
								const n = sendVal.trim() ? Number(sendVal.trim()) : nextEmptyFrame + 1
								if (!Number.isInteger(n) || n < 1 || n > plan.frames.length + 1) return
								onPlace([item.id], n - 1)
								setSendVal("")
							}
						}}
						inputMode="numeric"
						placeholder={pad(nextEmptyFrame + 1)}
						className="send w-12 rounded border border-primary bg-card px-1.5 py-0.5 text-center text-xs text-foreground outline-none"
					/>
				</label>
				<span className="hidden text-[11px] xl:inline">← → browse · K play · I/O trim · S still · Space close</span>
			</div>
				</DialogPrimitive.Content>
			</DialogPrimitive.Portal>
		</DialogPrimitive.Root>
	)
}
