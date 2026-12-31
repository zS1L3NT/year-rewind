import * as DialogPrimitive from "@radix-ui/react-dialog"
import {
	ArrowLeft,
	ArrowUpRight,
	Check,
	Download,
	Eye,
	EyeOff,
	Film,
	Heart,
	Image as ImageIcon,
	Images,
	LayoutGrid,
	Loader2,
	Move,
	Redo2,
	RotateCcw,
	Search,
	SlidersHorizontal,
	Sparkles,
	Timer,
	Undo2,
	Upload,
	User,
	X
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { INTRO_SCROLL_LOOP_END, INTRO_TIMELINE_MAX, IntroScrollTimingEditor } from "@/components/IntroScrollTimingEditor"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
	areScrollFlicksDefault,
	DEFAULT_AVATAR_FOCUS,
	DEFAULT_AVATAR_ZOOM,
	formatObjectPosition,
	getAvatarConfig,
	getIntroCard,
	getIntroDefaults,
	getIntroScrollFlicks,
	HIGHLIGHT_GRID_INDICES,
	INTRO_CUES,
	introScrollYAt,
	LIB_ROW_HEIGHT,
	RECENT_DAY_GRID_INDICES,
	resolveIntroCardItem,
	resolveText,
	SECOND_ALBUM_GRID_INDEX
} from "@/lib/intro"
import { MAIN_BEATS } from "@/lib/rewindTiming"
import type { IntroCardConfig, IntroConfig, IntroScrollFlick, LibraryItem, Plan } from "@/lib/types"
import { clamp, cn, mediaSrc, microSrc, round2 } from "@/lib/utils"

type PreviewScene = "collections" | "library"
export type IntroEditorMode = "cards" | "timing"

type SlotTarget =
	| { kind: "avatar" }
	| { kind: "secondAlbum" }
	| { kind: "highlights"; idx: number }
	| { kind: "recentDays"; idx: number }

type SelectedArea =
	| "avatar"
	| "heroAlbum"
	| "secondAlbum"
	| `highlights:${number}`
	| `recentDays:${number}`
	| "text"

interface IntroEditorProps {
	plan: Plan
	year: string
	items: LibraryItem[]
	byId: Map<string, LibraryItem>
	hasCustomAvatar: boolean
	avatarVersion: string | null
	saveStatus: string
	canUndo: boolean
	canRedo: boolean
	initialMode?: IntroEditorMode
	onBack: () => void
	onUndo: () => void
	onRedo: () => void
	onMutateIntro: (fn: (intro: IntroConfig) => void, skipHistory?: boolean) => void
	onAvatarUploaded: (avatarVersion: string) => void
	onJumpToFrame1: () => void
	onOpenWatchIntro: () => void
	onOpenExport: () => void
}

interface RewindIframeWindow extends Window {
	__setIntroFlicks?: (flicks: IntroScrollFlick[]) => void
	__timelines?: {
		main?: {
			seek: (t: number, suppressEvents?: boolean) => void
		}
	}
}

const STAGE_W = 1080
const STAGE_H = 1920
const SCENE_TIME: Record<PreviewScene, number> = {
	library: 0.1,
	// Just before Frame 1 zooms in, when Collections has fully replaced Library whatever the song's intro timing
	collections: MAIN_BEATS[0] - 0.1
}

const formatMonthDay = (iso?: string) => {
	if (!iso) return ""
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return ""
	return d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

export function IntroEditor({
	plan,
	year,
	items,
	byId,
	hasCustomAvatar,
	avatarVersion,
	saveStatus,
	canUndo,
	canRedo,
	initialMode = "cards",
	onBack,
	onUndo,
	onRedo,
	onMutateIntro,
	onAvatarUploaded,
	onJumpToFrame1,
	onOpenWatchIntro,
	onOpenExport
}: IntroEditorProps) {
	const [mode, setMode] = useState<IntroEditorMode>(initialMode)
	const [scene, setScene] = useState<PreviewScene>("collections")
	const [showCover, setShowCover] = useState(initialMode === "timing")
	const [selectedArea, setSelectedArea] = useState<SelectedArea | null>(null)
	const [framingSlot, setFramingSlot] = useState<string | null>(null)
	const [pickerTarget, setPickerTarget] = useState<SlotTarget | null>(null)
	const [pickerQuery, setPickerQuery] = useState("")
	const [pickerFavOnly, setPickerFavOnly] = useState(false)
	const [uploadingAvatar, setUploadingAvatar] = useState(false)
	const [stageScale, setStageScale] = useState(0.35)
	const [iframeReady, setIframeReady] = useState(false)

	// Scroll timing playback state (synced to /rewind-assets/audio.mp3)
	const [playTime, setPlayTime] = useState(0)
	const [playing, setPlaying] = useState(false)
	const [loop, setLoop] = useState(true)
	const [loopScope, setLoopScope] = useState<"scroll" | "full">("scroll")
	const [muted, setMuted] = useState(false)

	const stageWrapRef = useRef<HTMLDivElement>(null)
	const iframeRef = useRef<HTMLIFrameElement>(null)
	const fileInputRef = useRef<HTMLInputElement>(null)
	const audioRef = useRef<HTMLAudioElement | null>(null)
	const playTimeRef = useRef(0)
	const loopRef = useRef(loop)
	const loopEndRef = useRef(INTRO_SCROLL_LOOP_END)

	const intro = plan.intro
	const defaults = useMemo(() => getIntroDefaults(year, items.length), [year, items.length])
	const avatarCfg = getAvatarConfig(intro)
	const scrollFlicks = useMemo(() => getIntroScrollFlicks(intro), [intro])
	const isDefaultFlicks = useMemo(() => areScrollFlicksDefault(scrollFlicks), [scrollFlicks])
	const loopEnd = loopScope === "scroll" ? INTRO_SCROLL_LOOP_END : INTRO_TIMELINE_MAX

	loopRef.current = loop
	loopEndRef.current = loopEnd
	playTimeRef.current = playTime

	const ensureAudio = useCallback(() => {
		if (!audioRef.current) {
			const audio = new Audio("/rewind-assets/audio.mp3")
			audio.preload = "auto"
			audio.muted = muted
			audioRef.current = audio
		}
		return audioRef.current
	}, [muted])

	const stopPlayback = useCallback(() => {
		if (audioRef.current && !audioRef.current.paused) audioRef.current.pause()
		setPlaying(false)
	}, [])

	const seekTiming = useCallback((t: number) => {
		const clamped = clamp(t, 0, INTRO_TIMELINE_MAX)
		playTimeRef.current = clamped
		setPlayTime(clamped)
		if (audioRef.current) {
			try {
				audioRef.current.currentTime = clamped
			} catch {}
		}
		const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
		win?.__timelines?.main?.seek(clamped, false)
	}, [])

	const togglePlay = useCallback(() => {
		const audio = ensureAudio()
		if (playing) {
			audio.pause()
			setPlaying(false)
			return
		}
		const startAt = playTimeRef.current >= loopEndRef.current - 0.04 ? 0 : playTimeRef.current
		playTimeRef.current = startAt
		setPlayTime(startAt)
		try {
			audio.currentTime = startAt
		} catch {}
		const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
		win?.__timelines?.main?.seek(startAt, false)
		audio
			.play()
			.then(() => setPlaying(true))
			.catch(() => setPlaying(false))
	}, [ensureAudio, playing])

	const restartTiming = useCallback(() => {
		seekTiming(0)
		if (playing) {
			const audio = ensureAudio()
			audio.currentTime = 0
			audio.play().catch(() => {})
		}
	}, [ensureAudio, playing, seekTiming])

	// Keep audio element muted state synced and clean up on unmount or leaving timing mode
	useEffect(() => {
		if (audioRef.current) audioRef.current.muted = muted
	}, [muted])

	useEffect(() => {
		if (mode !== "timing") stopPlayback()
	}, [mode, stopPlayback])

	useEffect(() => {
		return () => {
			if (audioRef.current) {
				audioRef.current.pause()
				audioRef.current = null
			}
		}
	}, [])

	// Drive the live 1080×1920 iframe directly from audio.currentTime at 60fps during timing playback
	useEffect(() => {
		if (!playing || mode !== "timing") return
		let raf = 0
		let lastUiSync = 0
		const tick = (nowMs: number) => {
			const audio = audioRef.current
			const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
			if (!audio) return
			let cur = audio.currentTime
			const end = loopEndRef.current
			if (cur >= end || audio.ended) {
				if (loopRef.current) {
					audio.currentTime = 0
					cur = 0
					if (audio.paused) audio.play().catch(() => {})
				} else {
					audio.pause()
					audio.currentTime = end
					playTimeRef.current = end
					setPlayTime(end)
					win?.__timelines?.main?.seek(end, false)
					setPlaying(false)
					return
				}
			}
			playTimeRef.current = cur
			win?.__timelines?.main?.seek(cur, false)
			if (nowMs - lastUiSync >= 32) {
				lastUiSync = nowMs
				setPlayTime(cur)
			}
			raf = requestAnimationFrame(tick)
		}
		raf = requestAnimationFrame(tick)
		return () => cancelAnimationFrame(raf)
	}, [playing, mode])

	// Measure available stage space so the 1080×1920 iOS preview scales crisply to fit
	useEffect(() => {
		const el = stageWrapRef.current
		if (!el) return
		const update = () => {
			const r = el.getBoundingClientRect()
			const padX = 40
			const padY = 48
			const sx = (r.width - padX) / STAGE_W
			const sy = (r.height - padY) / STAGE_H
			setStageScale(clamp(Math.min(sx, sy), 0.16, 0.52))
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		return () => ro.disconnect()
	}, [mode])

	// Escape goes back to board; Space toggles intro playback in Scroll Timing mode
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (pickerTarget) return
			const target = e.target as HTMLElement | null
			const tag = target?.tagName
			if (e.key === "Escape") {
				if (tag === "INPUT" || tag === "TEXTAREA") {
					target?.blur()
					return
				}
				onBack()
				return
			}
			if (e.key === " " && mode === "timing" && tag !== "INPUT" && tag !== "TEXTAREA") {
				if (target?.closest("button, a, [role='slider']")) return
				e.preventDefault()
				togglePlay()
			}
		}
		window.addEventListener("keydown", onKey)
		return () => window.removeEventListener("keydown", onKey)
	}, [pickerTarget, mode, onBack, togglePlay])

	const heroFrame = plan.frames[0]
	const heroFirstItem = heroFrame?.items.find(x => byId.has(x.id))
	const heroLib = heroFirstItem ? byId.get(heroFirstItem.id) : undefined
	const heroSrc = heroLib ? mediaSrc(heroLib.thumb) : "/rewind-assets/placeholders/p01.jpg"

	const avatarLibItem = avatarCfg.itemId ? byId.get(avatarCfg.itemId) : undefined
	const avatarSrc = avatarLibItem
		? mediaSrc(avatarLibItem.thumb)
		: hasCustomAvatar
			? `/rewind-assets/avatar.jpg${avatarVersion ? `?v=${avatarVersion}` : ""}`
			: heroSrc
	const avatarFocus = avatarCfg.focus ?? DEFAULT_AVATAR_FOCUS
	const avatarZoom = avatarCfg.zoom ?? DEFAULT_AVATAR_ZOOM
	const avatarPos = formatObjectPosition(avatarCfg.focus, DEFAULT_AVATAR_FOCUS)

	const secondCard = getIntroCard(intro, "secondAlbum")
	const secondItem = resolveIntroCardItem(secondCard, byId, items, SECOND_ALBUM_GRID_INDEX)
	const secondSrc = secondItem ? mediaSrc(secondItem.thumb) : heroSrc

	const highlightCards = defaults.highlightTitles.map((fallbackTitle, idx) => {
		const card = getIntroCard(intro, "highlights", idx)
		const item = resolveIntroCardItem(card, byId, items, HIGHLIGHT_GRID_INDICES[idx])
		return {
			idx,
			card,
			item,
			fallbackTitle,
			title: resolveText(card.title, fallbackTitle),
			src: item ? mediaSrc(item.thumb) : heroSrc
		}
	})

	const recentCards = defaults.recentDayTitles.map((fallbackTitle, idx) => {
		const card = getIntroCard(intro, "recentDays", idx)
		const item = resolveIntroCardItem(card, byId, items, RECENT_DAY_GRID_INDICES[idx])
		return {
			idx,
			card,
			item,
			fallbackTitle,
			title: resolveText(card.title, fallbackTitle),
			src: item ? mediaSrc(item.thumb) : heroSrc
		}
	})

	const resolvedTexts = {
		coverTitle: resolveText(intro?.coverTitle, defaults.coverTitle),
		coverSubtitle: resolveText(intro?.coverSubtitle, defaults.coverSubtitle),
		libraryTitle: resolveText(intro?.libraryTitle, defaults.libraryTitle),
		librarySubtitle: resolveText(intro?.librarySubtitle, defaults.librarySubtitle),
		collectionsTitle: resolveText(intro?.collectionsTitle, defaults.collectionsTitle),
		handle: resolveText(intro?.handle, defaults.handle),
		albumsHeading: resolveText(intro?.albumsHeading, defaults.albumsHeading),
		heroAlbumTitle: resolveText(intro?.heroAlbumTitle, defaults.heroAlbumTitle),
		secondAlbumTitle: resolveText(secondCard.title, defaults.secondAlbumTitle),
		highlightsHeading: resolveText(intro?.highlightsHeading, defaults.highlightsHeading),
		recentDaysHeading: resolveText(intro?.recentDaysHeading, defaults.recentDaysHeading)
	}

	// Detect when the real /rewind-preview/ iframe finishes initializing its GSAP timeline
	useEffect(() => {
		if (iframeReady) return
		const id = setInterval(() => {
			const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
			if (win?.__timelines?.main) {
				setIframeReady(true)
				clearInterval(id)
			}
		}, 60)
		return () => clearInterval(id)
	}, [iframeReady])

	// Keep the real /rewind-preview/ iframe sought to the active scene/time and live-updated with every edit
	useEffect(() => {
		if (!iframeReady) return
		const win = iframeRef.current?.contentWindow as RewindIframeWindow | null
		const doc = iframeRef.current?.contentDocument
		const tl = win?.__timelines?.main
		if (!doc || !tl) return

		win.__setIntroFlicks?.(scrollFlicks)
		if (!playing) {
			tl.seek(mode === "timing" ? playTimeRef.current : SCENE_TIME[scene], false)
		}

		const coverEl = doc.getElementById("introCoverOverlay")
		if (coverEl) coverEl.style.display = showCover ? "" : "none"

		const setText = (id: string, value: string) => {
			const el = doc.getElementById(id)
			if (el && el.textContent !== value) el.textContent = value
		}
		const applyImg = (img: HTMLImageElement | null, src: string, pos?: string, zoom?: number) => {
			if (!img) return
			if (img.getAttribute("src") !== src) img.setAttribute("src", src)
			img.style.objectPosition = pos ?? ""
			img.style.transformOrigin = pos ?? ""
			img.style.transform = typeof zoom === "number" ? (zoom > 1 ? `scale(${zoom})` : "none") : ""
		}

		setText("libTitle", resolvedTexts.libraryTitle)
		setText("libSub", resolvedTexts.librarySubtitle)
		setText("colTitle", resolvedTexts.collectionsTitle)
		setText("colHandle", resolvedTexts.handle)
		setText("albumsHeading", resolvedTexts.albumsHeading)
		setText("highlightsHeading", resolvedTexts.highlightsHeading)
		setText("recentDaysHeading", resolvedTexts.recentDaysHeading)
		setText("heroAlbumLabel", resolvedTexts.heroAlbumTitle)
		setText("secondAlbumTitle", resolvedTexts.secondAlbumTitle)
		setText("introCoverYear", resolvedTexts.coverTitle)
		setText("introCoverSub", resolvedTexts.coverSubtitle)

		applyImg(doc.getElementById("headerAvatar") as HTMLImageElement | null, avatarSrc, avatarPos, avatarZoom)
		applyImg(doc.getElementById("libAvatar") as HTMLImageElement | null, avatarSrc, avatarPos, avatarZoom)
		applyImg(doc.getElementById("colAvatar") as HTMLImageElement | null, avatarSrc, avatarPos, avatarZoom)
		applyImg(
			doc.getElementById("secondAlbumImg") as HTMLImageElement | null,
			secondSrc,
			secondCard.focus ? formatObjectPosition(secondCard.focus) : undefined,
			secondCard.zoom
		)

		const syncRow = (
			containerId: string,
			cards: { title: string; src: string; card: IntroCardConfig }[]
		) => {
			const container = doc.getElementById(containerId)
			if (!container) return
			const cardEls = container.querySelectorAll<HTMLElement>(".mini-card")
			cards.forEach((c, idx) => {
				const el = cardEls[idx]
				if (!el) return
				applyImg(
					el.querySelector("img"),
					c.src,
					c.card.focus ? formatObjectPosition(c.card.focus) : undefined,
					c.card.zoom
				)
				const lbl = el.querySelector(".mini-label")
				if (lbl && lbl.textContent !== c.title) lbl.textContent = c.title
			})
		}

		syncRow("highlightsRow", highlightCards)
		syncRow("recentDaysRow", recentCards)
	}, [
		iframeReady,
		mode,
		scene,
		playing,
		showCover,
		scrollFlicks,
		avatarSrc,
		avatarPos,
		avatarZoom,
		secondSrc,
		secondCard,
		highlightCards,
		recentCards,
		resolvedTexts.coverTitle,
		resolvedTexts.coverSubtitle,
		resolvedTexts.libraryTitle,
		resolvedTexts.librarySubtitle,
		resolvedTexts.collectionsTitle,
		resolvedTexts.handle,
		resolvedTexts.albumsHeading,
		resolvedTexts.heroAlbumTitle,
		resolvedTexts.secondAlbumTitle,
		resolvedTexts.highlightsHeading,
		resolvedTexts.recentDaysHeading
	])

	const updateScrollFlicks = (next: IntroScrollFlick[], skipHistory = false) => {
		onMutateIntro(draft => {
			if (areScrollFlicksDefault(next)) delete draft.scrollFlicks
			else draft.scrollFlicks = next
		}, skipHistory)
	}

	const resetScrollFlicks = () => {
		onMutateIntro(draft => {
			delete draft.scrollFlicks
		})
	}

	const updateTextField = (field: keyof IntroConfig, value: string) => {
		onMutateIntro(draft => {
			if (value === "") delete draft[field]
			else (draft as Record<string, unknown>)[field] = value
		})
	}

	const updateCard = (
		group: "secondAlbum" | "highlights" | "recentDays",
		idx: number,
		updater: (card: IntroCardConfig) => void,
		skipHistory = false
	) => {
		onMutateIntro(draft => {
			if (group === "secondAlbum") {
				draft.secondAlbum = { ...(draft.secondAlbum ?? {}) }
				updater(draft.secondAlbum)
				return
			}
			const arr = [...(draft[group] ?? [{}, {}, {}])]
			while (arr.length < 3) arr.push({})
			arr[idx] = { ...arr[idx] }
			updater(arr[idx])
			draft[group] = arr
		}, skipHistory)
	}

	const updateAvatar = (updater: (avatar: NonNullable<IntroConfig["avatar"]>) => void, skipHistory = false) => {
		onMutateIntro(draft => {
			draft.avatar = { ...(draft.avatar ?? {}) }
			updater(draft.avatar)
		}, skipHistory)
	}

	const handleAvatarFile = async (file: File) => {
		setUploadingAvatar(true)
		try {
			const form = new FormData()
			form.append("file", file)
			const res = await fetch("/api/avatar", { method: "POST", body: form })
			const data = (await res.json()) as { avatarVersion?: string; error?: string }
			if (!res.ok || !data.avatarVersion) {
				toast.error(data.error || "Could not upload profile picture")
				return
			}
			onAvatarUploaded(data.avatarVersion)
			updateAvatar(a => {
				delete a.itemId
			})
			toast.success("Profile picture updated")
		} catch {
			toast.error("Failed to upload profile picture")
		} finally {
			setUploadingAvatar(false)
		}
	}

	const handlePickItem = (itemId: string | undefined) => {
		if (!pickerTarget) return
		if (pickerTarget.kind === "avatar") {
			updateAvatar(a => {
				if (itemId) a.itemId = itemId
				else delete a.itemId
			})
		} else if (pickerTarget.kind === "secondAlbum") {
			updateCard("secondAlbum", 0, c => {
				if (itemId) c.itemId = itemId
				else delete c.itemId
				delete c.focus
				delete c.zoom
			})
		} else {
			updateCard(pickerTarget.kind, pickerTarget.idx, c => {
				if (itemId) c.itemId = itemId
				else delete c.itemId
				delete c.focus
				delete c.zoom
			})
		}
		setPickerTarget(null)
	}

	const currentPickerItemId = useMemo(() => {
		if (!pickerTarget) return undefined
		if (pickerTarget.kind === "avatar") return avatarCfg.itemId
		if (pickerTarget.kind === "secondAlbum") return secondCard.itemId
		return getIntroCard(intro, pickerTarget.kind, pickerTarget.idx).itemId
	}, [pickerTarget, avatarCfg.itemId, secondCard.itemId, intro])

	const pickerTitle = useMemo(() => {
		if (!pickerTarget) return ""
		if (pickerTarget.kind === "avatar") return "Choose Profile Picture"
		if (pickerTarget.kind === "secondAlbum") return `Choose Photo · ${resolvedTexts.secondAlbumTitle}`
		if (pickerTarget.kind === "highlights") return `Choose Photo · ${highlightCards[pickerTarget.idx]?.title ?? "Highlight"}`
		return `Choose Photo · ${recentCards[pickerTarget.idx]?.title ?? "Recent Day"}`
	}, [pickerTarget, resolvedTexts.secondAlbumTitle, highlightCards, recentCards])

	const filteredPickerItems = useMemo(() => {
		const q = pickerQuery.trim().toLowerCase()
		return items.filter(it => {
			if (pickerFavOnly && !it.favorite) return false
			if (!q) return true
			const dateStr = formatMonthDay(it.date).toLowerCase()
			return it.filename.toLowerCase().includes(q) || dateStr.includes(q) || it.date.toLowerCase().includes(q)
		})
	}, [items, pickerQuery, pickerFavOnly])

	const handleAvatarDrag = (e: React.PointerEvent<HTMLDivElement>) => {
		e.preventDefault()
		const target = e.currentTarget
		target.setPointerCapture(e.pointerId)
		const startX = e.clientX
		const startY = e.clientY
		const origX = avatarFocus.x
		const origY = avatarFocus.y
		const onMove = (ev: PointerEvent) => {
			const dx = (ev.clientX - startX) / 110
			const dy = (ev.clientY - startY) / 110
			updateAvatar(
				a => {
					a.focus = { x: round2(clamp(origX - dx, 0, 1)), y: round2(clamp(origY - dy, 0, 1)) }
				},
				true
			)
		}
		const onUp = () => {
			window.removeEventListener("pointermove", onMove)
			window.removeEventListener("pointerup", onUp)
		}
		window.addEventListener("pointermove", onMove)
		window.addEventListener("pointerup", onUp)
	}

	const renderCardRow = (
		slotId: string,
		group: "secondAlbum" | "highlights" | "recentDays",
		idx: number,
		card: IntroCardConfig,
		fallbackTitle: string,
		src: string,
		isCustomItem: boolean
	) => {
		const areaKey: SelectedArea = group === "secondAlbum" ? "secondAlbum" : `${group}:${idx}`
		const isSelected = selectedArea === areaKey
		const showFraming = framingSlot === slotId
		const focus = card.focus ?? { x: 0.5, y: 0.5 }
		const zoom = card.zoom ?? 1

		return (
			<div
				key={slotId}
				onClick={() => setSelectedArea(areaKey)}
				className={cn(
					"rounded-xl border p-2 transition-colors",
					isSelected ? "border-primary/70 bg-primary/[0.06]" : "border-border/70 bg-background/60 hover:border-border"
				)}
			>
				<div className="flex items-center gap-2.5">
					<button
						type="button"
						onClick={e => {
							e.stopPropagation()
							setSelectedArea(areaKey)
							setPickerQuery("")
							setPickerFavOnly(false)
							setPickerTarget(group === "secondAlbum" ? { kind: "secondAlbum" } : { kind: group, idx })
						}}
						title="Click to choose photo from library"
						className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-black ring-1 ring-white/15 cursor-pointer"
					>
						<img
							src={src}
							alt=""
							style={{
								objectPosition: formatObjectPosition(card.focus),
								transformOrigin: formatObjectPosition(card.focus),
								transform: zoom > 1 ? `scale(${zoom})` : undefined
							}}
							className="h-full w-full object-cover transition-opacity group-hover:opacity-75"
						/>
						<span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
							<Images className="h-3.5 w-3.5 text-white" />
						</span>
					</button>

					<div className="min-w-0 flex-1">
						<input
							value={card.title ?? ""}
							placeholder={fallbackTitle}
							aria-label={`Title for ${fallbackTitle}`}
							onChange={e => {
								const val = e.target.value
								updateCard(group, idx, c => {
									if (val === "") delete c.title
									else c.title = val
								})
							}}
							className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium text-foreground placeholder:text-muted-foreground/70 hover:border-border focus:border-primary focus:bg-background focus:outline-none"
						/>
						<div className="mt-0.5 flex items-center gap-1.5 px-1.5 text-[10px] text-muted-foreground">
							<span>{isCustomItem ? "Picked photo" : "Auto from library"}</span>
							{(card.focus || (card.zoom && card.zoom > 1)) && <span className="text-primary">· Framed</span>}
						</div>
					</div>

					<div className="flex items-center gap-0.5">
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									variant={showFraming ? "secondary" : "ghost"}
									size="icon-xs"
									onClick={e => {
										e.stopPropagation()
										setFramingSlot(prev => (prev === slotId ? null : slotId))
									}}
									aria-label="Adjust crop and zoom"
								>
									<SlidersHorizontal className="h-3 w-3" />
								</Button>
							</TooltipTrigger>
							<TooltipContent>Adjust crop & zoom</TooltipContent>
						</Tooltip>

						{(isCustomItem || card.focus || card.zoom) && (
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="ghost"
										size="icon-xs"
										onClick={e => {
											e.stopPropagation()
											updateCard(group, idx, c => {
												delete c.itemId
												delete c.focus
												delete c.zoom
											})
										}}
										aria-label="Reset photo to auto"
									>
										<RotateCcw className="h-3 w-3" />
									</Button>
								</TooltipTrigger>
								<TooltipContent>Reset photo to auto</TooltipContent>
							</Tooltip>
						)}
					</div>
				</div>

				{showFraming && (
					<div className="mt-2.5 space-y-2 border-t border-border/60 pt-2.5 text-[11px]">
						<div className="flex items-center gap-2">
							<span className="w-10 text-muted-foreground">Zoom</span>
							<Slider
								min={1}
								max={2.4}
								step={0.05}
								value={[zoom]}
								onValueChange={([z]) =>
									updateCard(
										group,
										idx,
										c => {
											if (z <= 1.01) delete c.zoom
											else c.zoom = round2(z)
										},
										true
									)
								}
								className="flex-1"
							/>
							<span className="w-9 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
								{zoom.toFixed(2)}×
							</span>
						</div>
						<div className="flex items-center gap-2">
							<span className="w-10 text-muted-foreground">Pan X</span>
							<Slider
								min={0}
								max={1}
								step={0.01}
								value={[focus.x]}
								onValueChange={([x]) =>
									updateCard(
										group,
										idx,
										c => {
											c.focus = { x: round2(x), y: focus.y }
										},
										true
									)
								}
								className="flex-1"
							/>
							<span className="w-9 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
								{Math.round(focus.x * 100)}%
							</span>
						</div>
						<div className="flex items-center gap-2">
							<span className="w-10 text-muted-foreground">Pan Y</span>
							<Slider
								min={0}
								max={1}
								step={0.01}
								value={[focus.y]}
								onValueChange={([y]) =>
									updateCard(
										group,
										idx,
										c => {
											c.focus = { x: focus.x, y: round2(y) }
										},
										true
									)
								}
								className="flex-1"
							/>
							<span className="w-9 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
								{Math.round(focus.y * 100)}%
							</span>
						</div>
					</div>
				)}
			</div>
		)
	}

	return (
		<div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
			{/* Top Studio Bar */}
			<header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card/90 px-3">
				<Button variant="ghost" size="sm" onClick={onBack}>
					<ArrowLeft className="h-3.5 w-3.5" />
					<span>Board</span>
				</Button>

				<div className="h-4 w-px bg-border" />

				<div className="flex items-center gap-1.5 px-1">
					<Sparkles className="h-3.5 w-3.5 text-violet-400" />
					<span className="text-sm font-semibold tracking-tight">Intro Studio</span>
					<span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
						0.0s – {MAIN_BEATS[0].toFixed(1)}s
					</span>
				</div>

				{/* Scene / Timing Mode Switcher */}
				<div className="mx-auto flex items-center gap-1.5">
					<div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5 text-xs">
						<button
							type="button"
							onClick={() => setMode("timing")}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer",
								mode === "timing" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
							)}
						>
							<Timer className="h-3 w-3" />
							<span>Scroll Timing</span>
						</button>
						<button
							type="button"
							onClick={() => {
								setMode("cards")
								setScene("library")
							}}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer",
								mode === "cards" && scene === "library"
									? "bg-accent text-foreground"
									: "text-muted-foreground hover:text-foreground"
							)}
						>
							<LayoutGrid className="h-3 w-3" />
							<span>Library</span>
						</button>
						<button
							type="button"
							onClick={() => {
								setMode("cards")
								setScene("collections")
							}}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer",
								mode === "cards" && scene === "collections"
									? "bg-accent text-foreground"
									: "text-muted-foreground hover:text-foreground"
							)}
						>
							<Images className="h-3 w-3" />
							<span>Collections</span>
						</button>
					</div>

					<Button
						variant={showCover ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setShowCover(v => !v)}
						title="Toggle the opening year cover overlay"
					>
						{showCover ? <Eye className="h-3.5 w-3.5 text-primary" /> : <EyeOff className="h-3.5 w-3.5" />}
						<span className="hidden md:inline">Cover</span>
					</Button>
				</div>

				<div className="flex items-center gap-0.5">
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

				<Button variant="secondary" size="sm" onClick={onOpenWatchIntro}>
					<Film className="h-3.5 w-3.5 text-primary" />
					<span className="hidden md:inline">Watch Intro</span>
				</Button>

				<Button variant="default" size="sm" onClick={onOpenExport}>
					<Download className="h-3.5 w-3.5" />
					<span className="hidden sm:inline">Export MP4</span>
				</Button>

				<span className="hidden min-w-[54px] text-right text-[11px] text-muted-foreground sm:inline">{saveStatus}</span>
			</header>

			{/* Main Split: Live 9:16 Stage Preview + Right Inspector */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				{/* Center Stage: REAL 1080×1920 /rewind-preview/ iframe + transparent interactive hotspots */}
				<div
					ref={stageWrapRef}
					className="relative flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden bg-black/50 p-5"
				>
					<div
						style={{
							width: Math.round(STAGE_W * stageScale),
							height: Math.round(STAGE_H * stageScale)
						}}
						className="relative shrink-0 overflow-hidden rounded-[22px] bg-black shadow-2xl ring-1 ring-white/15"
					>
						<iframe
							ref={iframeRef}
							src="/rewind-preview/?intro"
							title="Intro live preview"
							style={{
								width: STAGE_W,
								height: STAGE_H,
								transform: `scale(${stageScale})`,
								transformOrigin: "top left",
								border: "none",
								pointerEvents: "none",
								opacity: iframeReady ? 1 : 0
							}}
							className="transition-opacity duration-150"
						/>

						{!iframeReady && (
							<div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/90 text-xs text-muted-foreground">
								<Loader2 className="h-5 w-5 animate-spin text-primary" />
								<span>Loading intro preview…</span>
							</div>
						)}

						{/* Interactive 1080×1920 hotspot overlay aligned 1:1 with the real iframe (cards mode only) */}
						{iframeReady && mode === "cards" && (
							<div
								style={{
									width: STAGE_W,
									height: STAGE_H,
									transform: `scale(${stageScale})`,
									transformOrigin: "top left"
								}}
								className="absolute left-0 top-0 z-10 select-none"
							>
								{/* Header text hotspot */}
								<button
									type="button"
									aria-label="Edit header text"
									onClick={() => setSelectedArea("text")}
									className={cn(
										"absolute left-[76px] top-[252px] h-[126px] w-[540px] rounded-[24px] transition-all cursor-pointer hover:ring-4 hover:ring-white/35",
										selectedArea === "text" && "ring-[6px] ring-orange-400"
									)}
								/>

								{/* Profile picture hotspot */}
								<button
									type="button"
									aria-label="Edit profile picture"
									onClick={() => setSelectedArea("avatar")}
									className={cn(
										"absolute right-[84px] top-[273px] h-[78px] w-[78px] rounded-full transition-all cursor-pointer hover:ring-4 hover:ring-white/45",
										selectedArea === "avatar" && "ring-[6px] ring-orange-400"
									)}
								/>

								{scene === "collections" && (
									<>
										{/* Hero Album hotspot */}
										<button
											type="button"
											aria-label="Edit hero album"
											onClick={() => setSelectedArea("heroAlbum")}
											className={cn(
												"absolute left-[84px] top-[474px] h-[560px] w-[654px] rounded-[32px] transition-all cursor-pointer hover:ring-4 hover:ring-white/35",
												selectedArea === "heroAlbum" && "ring-[6px] ring-orange-400"
											)}
										/>

										{/* Second Album hotspot */}
										<button
											type="button"
											aria-label="Edit second album"
											onClick={() => setSelectedArea("secondAlbum")}
											className={cn(
												"absolute left-[762px] top-[474px] h-[560px] w-[318px] rounded-l-[32px] transition-all cursor-pointer hover:ring-4 hover:ring-white/35",
												selectedArea === "secondAlbum" && "ring-[6px] ring-orange-400"
											)}
										/>

										{/* Highlights row hotspots */}
										<div className="absolute inset-x-[84px] top-[1158px] grid grid-cols-3 gap-[20px]">
											{highlightCards.map(hc => (
												<button
													key={hc.idx}
													type="button"
													aria-label={`Edit highlight ${hc.title}`}
													onClick={() => setSelectedArea(`highlights:${hc.idx}`)}
													className={cn(
														"h-[318px] rounded-[28px] transition-all cursor-pointer hover:ring-4 hover:ring-white/35",
														selectedArea === `highlights:${hc.idx}` && "ring-[6px] ring-orange-400"
													)}
												/>
											))}
										</div>

										{/* Recent Days row hotspots */}
										<div className="absolute inset-x-[84px] top-[1600px] grid grid-cols-3 gap-[20px]">
											{recentCards.map(rc => (
												<button
													key={rc.idx}
													type="button"
													aria-label={`Edit recent day ${rc.title}`}
													onClick={() => setSelectedArea(`recentDays:${rc.idx}`)}
													className={cn(
														"h-[318px] rounded-[28px] transition-all cursor-pointer hover:ring-4 hover:ring-white/35",
														selectedArea === `recentDays:${rc.idx}` && "ring-[6px] ring-orange-400"
													)}
												/>
											))}
										</div>
									</>
								)}
							</div>
						)}
					</div>

					{mode === "timing" ? (
						<div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
							<span className="font-mono text-foreground tabular-nums">
								{(() => {
									const scrolled = Math.round(-introScrollYAt(scrollFlicks, playTime))
									return `y: -${scrolled} px · ${(scrolled / LIB_ROW_HEIGHT).toFixed(1)} rows`
								})()}
							</span>
							<span>·</span>
							<span>
								{playTime >= INTRO_CUES.albumZoom
									? "Frame 1 zoom"
									: playTime >= INTRO_CUES.tabSwitch
										? "Collections"
										: (() => {
												const active = scrollFlicks
													.map((f, i) => (playTime >= f.start && playTime <= f.start + f.duration ? i + 1 : null))
													.filter((n): n is number => n !== null)
												return active.length ? `Scrolling (Flick ${active.join(" + ")})` : "Library (held)"
											})()}
							</span>
							<span className="hidden sm:inline">· Space to play/pause</span>
						</div>
					) : (
						<p className="mt-3 text-[11px] text-muted-foreground">
							Click any album, highlight, avatar, or header on the live frame to edit it
						</p>
					)}
				</div>

				{/* Right Inspector */}
				<aside
					className={cn(
						"flex shrink-0 flex-col border-l border-border bg-card/75",
						mode === "timing" ? "w-[480px]" : "w-[420px]"
					)}
				>
					<div className="flex-1 space-y-5 overflow-y-auto p-4">
						{mode === "timing" ? (
							<IntroScrollTimingEditor
								flicks={scrollFlicks}
								isDefault={isDefaultFlicks}
								playTime={playTime}
								playing={playing}
								loop={loop}
								loopScope={loopScope}
								muted={muted}
								onTogglePlay={togglePlay}
								onRestart={restartTiming}
								onSeek={seekTiming}
								onToggleLoop={() => setLoop(v => !v)}
								onLoopScopeChange={setLoopScope}
								onToggleMute={() => setMuted(v => !v)}
								onChangeFlicks={updateScrollFlicks}
								onReset={resetScrollFlicks}
							/>
						) : (
							<>
								{/* SECTION 1: Profile Picture */}
						<section
							onClick={() => setSelectedArea("avatar")}
							className={cn(
								"rounded-2xl border p-3.5 transition-colors",
								selectedArea === "avatar" ? "border-primary/70 bg-primary/[0.04]" : "border-border/80 bg-card/60"
							)}
						>
							<div className="mb-3 flex items-center justify-between">
								<div className="flex items-center gap-2">
									<User className="h-3.5 w-3.5 text-primary" />
									<h2 className="text-xs font-semibold text-foreground">Profile Picture</h2>
								</div>
								<span className="text-[10px] text-muted-foreground">
									{avatarLibItem ? "Library photo" : hasCustomAvatar ? "Custom upload" : "Frame 1 fallback"}
								</span>
							</div>

							<div className="flex items-center gap-3.5">
								<div
									onPointerDown={handleAvatarDrag}
									title="Drag to pan profile picture"
									className="group relative h-16 w-16 shrink-0 cursor-grab overflow-hidden rounded-full border-2 border-white/25 bg-black active:cursor-grabbing"
								>
									<img
										src={avatarSrc}
										alt=""
										draggable={false}
										style={{
											objectPosition: avatarPos,
											transformOrigin: avatarPos,
											transform: avatarZoom > 1 ? `scale(${avatarZoom})` : undefined
										}}
										className="h-full w-full object-cover"
									/>
									<span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
										<Move className="h-3.5 w-3.5 text-white" />
									</span>
								</div>

								<div className="flex min-w-0 flex-1 flex-col gap-1.5">
									<div className="flex flex-wrap gap-1.5">
										<input
											ref={fileInputRef}
											type="file"
											accept="image/*,.heic,.heif"
											className="hidden"
											onChange={e => {
												const f = e.target.files?.[0]
												if (f) void handleAvatarFile(f)
												e.target.value = ""
											}}
										/>
										<Button
											variant="secondary"
											size="xs"
											disabled={uploadingAvatar}
											onClick={() => fileInputRef.current?.click()}
										>
											<Upload className="h-3 w-3" />
											<span>{uploadingAvatar ? "Uploading…" : "Upload"}</span>
										</Button>
										<Button
											variant="secondary"
											size="xs"
											onClick={() => {
												setPickerQuery("")
												setPickerFavOnly(false)
												setPickerTarget({ kind: "avatar" })
											}}
										>
											<Images className="h-3 w-3" />
											<span>Library</span>
										</Button>
										{(avatarCfg.itemId || avatarCfg.focus || avatarCfg.zoom !== undefined) && (
											<Button
												variant="ghost"
												size="xs"
												onClick={() =>
													onMutateIntro(draft => {
														delete draft.avatar
													})
												}
											>
												<RotateCcw className="h-3 w-3" />
												<span>Reset</span>
											</Button>
										)}
									</div>

									<div className="flex items-center gap-2 pt-0.5">
										<span className="text-[10px] text-muted-foreground">Zoom</span>
										<Slider
											min={1}
											max={2.5}
											step={0.05}
											value={[avatarZoom]}
											onValueChange={([z]) =>
												updateAvatar(a => {
													a.zoom = round2(z)
												}, true)
											}
											className="flex-1"
										/>
										<span className="w-8 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
											{avatarZoom.toFixed(2)}×
										</span>
									</div>
								</div>
							</div>
						</section>

						{/* SECTION 2: Albums (Hero + Second) */}
						<section className="rounded-2xl border border-border/80 bg-card/60 p-3.5 space-y-2.5">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<ImageIcon className="h-3.5 w-3.5 text-primary" />
									<h2 className="text-xs font-semibold text-foreground">Albums</h2>
								</div>
								<input
									value={intro?.albumsHeading ?? ""}
									placeholder={defaults.albumsHeading}
									aria-label="Albums section heading"
									onChange={e => updateTextField("albumsHeading", e.target.value)}
									className="w-28 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-right text-[11px] text-muted-foreground hover:border-border focus:border-primary focus:bg-background focus:text-foreground focus:outline-none"
								/>
							</div>

							{/* Hero Album (Frame 1) */}
							<div
								onClick={() => setSelectedArea("heroAlbum")}
								className={cn(
									"rounded-xl border p-2 transition-colors",
									selectedArea === "heroAlbum"
										? "border-primary/70 bg-primary/[0.06]"
										: "border-border/70 bg-background/60 hover:border-border"
								)}
							>
								<div className="flex items-center gap-2.5">
									<div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-black ring-1 ring-white/15">
										<img src={heroSrc} alt="" className="h-full w-full object-cover" />
									</div>
									<div className="min-w-0 flex-1">
										<input
											value={intro?.heroAlbumTitle ?? ""}
											placeholder={defaults.heroAlbumTitle}
											aria-label="Hero album title"
											onChange={e => updateTextField("heroAlbumTitle", e.target.value)}
											className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium text-foreground placeholder:text-muted-foreground/70 hover:border-border focus:border-primary focus:bg-background focus:outline-none"
										/>
										<div className="mt-0.5 px-1.5 text-[10px] text-muted-foreground">
											Hero album · uses Frame 1
										</div>
									</div>
									<Button variant="ghost" size="xs" onClick={onJumpToFrame1}>
										<span>Frame 1</span>
										<ArrowUpRight className="h-3 w-3" />
									</Button>
								</div>
							</div>

							{/* Second Album */}
							{renderCardRow(
								"secondAlbum",
								"secondAlbum",
								0,
								secondCard,
								defaults.secondAlbumTitle,
								secondSrc,
								Boolean(secondCard.itemId && byId.has(secondCard.itemId))
							)}
						</section>

						{/* SECTION 3: Highlights */}
						<section className="rounded-2xl border border-border/80 bg-card/60 p-3.5 space-y-2">
							<div className="flex items-center justify-between gap-2">
								<h2 className="text-xs font-semibold text-foreground">Highlights</h2>
								<input
									value={intro?.highlightsHeading ?? ""}
									placeholder={defaults.highlightsHeading}
									aria-label="Highlights section heading"
									onChange={e => updateTextField("highlightsHeading", e.target.value)}
									className="w-32 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-right text-[11px] text-muted-foreground hover:border-border focus:border-primary focus:bg-background focus:text-foreground focus:outline-none"
								/>
							</div>
							{highlightCards.map(hc =>
								renderCardRow(
									`highlights:${hc.idx}`,
									"highlights",
									hc.idx,
									hc.card,
									hc.fallbackTitle,
									hc.src,
									Boolean(hc.card.itemId && byId.has(hc.card.itemId))
								)
							)}
						</section>

						{/* SECTION 4: Recent Days */}
						<section className="rounded-2xl border border-border/80 bg-card/60 p-3.5 space-y-2">
							<div className="flex items-center justify-between gap-2">
								<h2 className="text-xs font-semibold text-foreground">Recent Days</h2>
								<input
									value={intro?.recentDaysHeading ?? ""}
									placeholder={defaults.recentDaysHeading}
									aria-label="Recent Days section heading"
									onChange={e => updateTextField("recentDaysHeading", e.target.value)}
									className="w-32 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-right text-[11px] text-muted-foreground hover:border-border focus:border-primary focus:bg-background focus:text-foreground focus:outline-none"
								/>
							</div>
							{recentCards.map(rc =>
								renderCardRow(
									`recentDays:${rc.idx}`,
									"recentDays",
									rc.idx,
									rc.card,
									rc.fallbackTitle,
									rc.src,
									Boolean(rc.card.itemId && byId.has(rc.card.itemId))
								)
							)}
						</section>

						{/* SECTION 5: Scene Text */}
						<section
							onClick={() => setSelectedArea("text")}
							className={cn(
								"rounded-2xl border p-3.5 space-y-3 transition-colors",
								selectedArea === "text" ? "border-primary/70 bg-primary/[0.04]" : "border-border/80 bg-card/60"
							)}
						>
							<h2 className="text-xs font-semibold text-foreground">Scene Text</h2>

							<div className="grid grid-cols-2 gap-2.5">
								<label className="space-y-1">
									<span className="text-[11px] text-muted-foreground">Cover title</span>
									<input
										value={intro?.coverTitle ?? ""}
										placeholder={defaults.coverTitle}
										onChange={e => updateTextField("coverTitle", e.target.value)}
										className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
									/>
								</label>
								<label className="space-y-1">
									<span className="text-[11px] text-muted-foreground">Cover subtitle</span>
									<input
										value={intro?.coverSubtitle ?? ""}
										placeholder={defaults.coverSubtitle}
										onChange={e => updateTextField("coverSubtitle", e.target.value)}
										className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
									/>
								</label>
							</div>

							<div className="grid grid-cols-2 gap-2.5">
								<label className="space-y-1">
									<span className="text-[11px] text-muted-foreground">Library header</span>
									<input
										value={intro?.libraryTitle ?? ""}
										placeholder={defaults.libraryTitle}
										onChange={e => updateTextField("libraryTitle", e.target.value)}
										className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
									/>
								</label>
								<label className="space-y-1">
									<span className="text-[11px] text-muted-foreground">Library subtitle</span>
									<input
										value={intro?.librarySubtitle ?? ""}
										placeholder={defaults.librarySubtitle}
										onChange={e => updateTextField("librarySubtitle", e.target.value)}
										className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
									/>
								</label>
							</div>

							<div className="grid grid-cols-2 gap-2.5">
								<label className="space-y-1">
									<span className="text-[11px] text-muted-foreground">Collections header</span>
									<input
										value={intro?.collectionsTitle ?? ""}
										placeholder={defaults.collectionsTitle}
										onChange={e => updateTextField("collectionsTitle", e.target.value)}
										className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
									/>
								</label>
								<label className="space-y-1">
									<span className="text-[11px] text-muted-foreground">Handle</span>
									<input
										value={intro?.handle ?? ""}
										placeholder={defaults.handle}
										onChange={e => updateTextField("handle", e.target.value)}
										className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
									/>
								</label>
							</div>
						</section>
							</>
						)}
					</div>
				</aside>
			</div>

			{/* Library Photo Picker Dialog */}
			<DialogPrimitive.Root open={Boolean(pickerTarget)} onOpenChange={open => !open && setPickerTarget(null)}>
				<DialogPrimitive.Portal>
					<DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
					<DialogPrimitive.Content
						aria-describedby={undefined}
						className="fixed left-1/2 top-1/2 z-50 flex h-[80vh] w-[min(92vw,760px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none"
					>
						<div className="flex items-center gap-2 border-b border-border px-4 py-3">
							<DialogPrimitive.Title className="flex-1 text-sm font-semibold text-foreground">
								{pickerTitle}
							</DialogPrimitive.Title>
							{currentPickerItemId && (
								<Button variant="secondary" size="xs" onClick={() => handlePickItem(undefined)}>
									<RotateCcw className="h-3 w-3" />
									<span>{pickerTarget?.kind === "avatar" ? "Use uploaded avatar" : "Use auto default"}</span>
								</Button>
							)}
							<Button variant="ghost" size="icon-sm" onClick={() => setPickerTarget(null)} aria-label="Close picker">
								<X className="h-4 w-4" />
							</Button>
						</div>

						<div className="flex items-center gap-2 border-b border-border/70 px-4 py-2.5">
							<div className="relative flex-1">
								<Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
								<input
									value={pickerQuery}
									onChange={e => setPickerQuery(e.target.value)}
									placeholder="Search by filename or month (e.g. Dec, IMG_4422)…"
									autoFocus
									className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
								/>
							</div>
							<Button
								variant={pickerFavOnly ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setPickerFavOnly(v => !v)}
							>
								<Heart className={cn("h-3.5 w-3.5", pickerFavOnly && "fill-rose-400 text-rose-400")} />
								<span>Favorites</span>
							</Button>
						</div>

						<div className="flex-1 overflow-y-auto p-4">
							<div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2.5">
								{filteredPickerItems.map(item => {
									const isCurrent = item.id === currentPickerItemId
									return (
										<button
											key={item.id}
											type="button"
											onClick={() => handlePickItem(item.id)}
											className={cn(
												"group relative aspect-square overflow-hidden rounded-lg bg-black text-left ring-1 transition-all cursor-pointer",
												isCurrent ? "ring-2 ring-primary" : "ring-white/10 hover:ring-white/35"
											)}
										>
											<img
												src={microSrc(item.thumb)}
												alt={item.filename}
												loading="lazy"
												className="h-full w-full object-cover"
											/>
											{isCurrent && (
												<span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
													<Check className="h-3 w-3" />
												</span>
											)}
											<div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-1.5 pb-1 pt-4 text-[10px] text-white/90">
												<div className="truncate">{formatMonthDay(item.date) || item.filename}</div>
											</div>
										</button>
									)
								})}
							</div>
							{filteredPickerItems.length === 0 && (
								<div className="py-12 text-center text-xs text-muted-foreground">No matching photos</div>
							)}
						</div>
					</DialogPrimitive.Content>
				</DialogPrimitive.Portal>
			</DialogPrimitive.Root>
		</div>
	)
}
