import { existsSync } from "node:fs"
import { join } from "node:path"
import { formatLocalDateMeta } from "./export-state"
import type { createRenderMedia } from "./render-media"
import {
	BURST_ASPECT,
	CLOSING_ASPECT,
	BURST_CLOSING_TARGET,
	BURST_MAIN_TARGET,
	burstCardAsFrame,
	normalizeBurst,
	resolveAllBurstPlacements
} from "./src/lib/burst"
import {
	DEFAULT_AVATAR_FOCUS,
	DEFAULT_AVATAR_ZOOM,
	formatObjectPosition,
	getAvatarConfig,
	getIntroCard,
	getIntroDefaults,
	getIntroScrollFlicks,
	HIGHLIGHT_GRID_INDICES,
	LIB_BASE_ROWS,
	RECENT_DAY_GRID_INDICES,
	requiredLibraryGridRows,
	resolveIntroCardItem,
	resolveText,
	SECOND_ALBUM_GRID_INDEX
} from "./src/lib/intro"
import { clampBubble, layoutCapacity, resolveLayout } from "./src/lib/layouts"
import { analyzeFrameTiming, MAIN_BEATS, OUTRO_BEATS, RAPID_BEATS, REWIND_TOTAL_DURATION } from "./src/lib/rewindTiming"
import type { Frame, FrameItem, IntroCardConfig, LibraryItem, Plan } from "./src/lib/types"
import { microThumbRel, preview720Rel, previewVideoRel } from "./src/lib/utils"

const framing = (entry: FrameItem) => ({
	position: formatObjectPosition(entry.focus),
	zoom: entry.zoom && entry.zoom > 1 ? entry.zoom : undefined,
	exposure: entry.exposure && Math.abs(entry.exposure) > 0.005 ? entry.exposure : undefined
})

export const buildManifest = async (
	project: string,
	year: string,
	plan: Plan,
	library: { items: LibraryItem[] },
	media: ReturnType<typeof createRenderMedia>,
	mode: "full" | "preview" | "watch" | "intro"
) => {
	const byId = new Map(library.items.map(item => [item.id, item]))
	const isBrowserPreview = mode === "watch" || mode === "intro"
	const isLowRes = mode !== "full"
	const image = async (item: LibraryItem, size: number, time?: number) => {
		if (isLowRes) {
			if (mode !== "intro" && time !== undefined) return media.still(item, 720, time)
			return `media/${size <= 240 ? microThumbRel(item.thumb) : preview720Rel(item.thumb)}`
		}
		return media.still(item, size, time)
	}

	const layout = (frame: Frame, aspect: number, label: string) => {
		const { kind, bubbles } = resolveLayout(frame, byId)
		const missing = frame.items.find(x => !byId.has(x.id))
		if (missing) throw new Error(`${label} references missing media ${missing.id}`)
		if (mode !== "intro" && frame.items.length > layoutCapacity(kind)) throw new Error(`${label} has hidden items in layout ${kind}`)
		return { type: kind, bubbles: bubbles.length ? bubbles.map(b => clampBubble(b, aspect)) : undefined }
	}
	const burst = normalizeBurst(plan.burst)
	if (mode === "full") {
		if (burst.frames.length > BURST_MAIN_TARGET || burst.closing.length > BURST_CLOSING_TARGET) {
			throw new Error(`The timeline fits ${BURST_MAIN_TARGET} burst and ${BURST_CLOSING_TARGET} closing cards. Review the extra cards before exporting.`)
		}
		const intro = plan.intro
		for (const card of [intro?.avatar, intro?.secondAlbum, ...(intro?.highlights ?? []), ...(intro?.recentDays ?? [])]) {
			if (card?.itemId && !byId.has(card.itemId)) throw new Error(`Intro references missing media ${card.itemId}`)
		}
	}
	const placements = resolveAllBurstPlacements(burst)
	const stillCards = async (closing: boolean) => {
		if (mode === "intro") return [{ type: "full", items: [], empty: true }]
		const cards = closing ? burst.closing : burst.frames
		const count = closing ? BURST_CLOSING_TARGET : BURST_MAIN_TARGET
		return Promise.all(Array.from({ length: count }, async (_, i) => {
			const card = cards[i]
			const placement = closing ? undefined : placements[i]
			if (!card?.items.length) return { type: "full", placement, items: [], empty: true }
			const config = layout(burstCardAsFrame(card), closing ? CLOSING_ASPECT : BURST_ASPECT, `${closing ? "Closing" : "Burst"} ${i + 1}`)
			const items = await Promise.all(card.items.map(async x => ({
				...framing(x),
				src: await image(byId.get(x.id)!, 2160, x.stillTime)
			})))
			return { ...config, placement, items }
		}))
	}

	const activeFrames = Array.from({ length: mode === "intro" ? 2 : MAIN_BEATS.length }, (_, i) =>
		(i < (plan.target ?? MAIN_BEATS.length) && plan.frames[i]) || { title: "", notes: "", items: [] }
	)
	const buildFrame = async (frame: Frame, i: number) => {
		const config = layout(frame, 9 / 16, `Frame ${i + 1}`)
		const timing = analyzeFrameTiming(frame, byId, i)
		const items = await Promise.all(frame.items.map(async (x, slot) => {
			const item = byId.get(x.id)!
			const moving = item.kind !== "photo" && !x.still && mode !== "intro"
			const clipTiming = timing.clips.find(c => c.slotIdx === slot)
			const cadence = clipTiming?.cadence
			if (moving && !cadence) throw new Error(`Frame ${i + 1}: no images in trim for ${item.filename}`)
			const thumb = await image(item, isLowRes ? 160 : 480)
			if (moving && (mode === "watch" || mode === "preview") && item.proxy) {
				const rawSpeed = clipTiming?.finalBeatSpeed ?? 1
				const speed = mode === "preview" ? Math.min(10, rawSpeed) : rawSpeed
				return {
					...framing(x),
					src: `media/${previewVideoRel(item.proxy)}`,
					thumb,
					kind: "video",
					poster: `media/${preview720Rel(item.thumb)}`,
					trimStart: x.trim?.start ?? 0,
					speed
				}
			}
			const src = moving && cadence
				? await media.clip(item, x.trim?.start ?? 0, x.trim?.end ?? item.duration ?? 0, cadence.beatFrames, Boolean(cadence.interpolated))
				: await image(item, 2160)
			return { ...framing(x), src, thumb, kind: moving ? "video" : "photo", poster: moving ? thumb : undefined }
		}))
		return {
			...config,
			items: items.length ? items : [{ src: "assets/placeholders/p02.jpg", kind: "photo", thumb: undefined, poster: undefined }],
			loc: frame.title.trim() || "Singapore",
			...formatLocalDateMeta(frame.date ?? byId.get(frame.items[0]?.id)?.date, year),
			thumb: items[0]?.thumb
		}
	}

	const introCfg = plan.intro
	const scrollFlicks = getIntroScrollFlicks(introCfg)
	const gridCellCount = requiredLibraryGridRows(scrollFlicks, mode === "intro" ? 32 : LIB_BASE_ROWS) * 5
	const gridItems = library.items.slice(0, gridCellCount)
	const [mainFrames, burstFrames, closingFrames, libraryGrid] = await Promise.all([
		Promise.all(activeFrames.map(buildFrame)),
		stillCards(false),
		stillCards(true),
		Promise.all(Array.from({ length: gridCellCount }, (_, i) => gridItems.length ? image(gridItems[i % gridItems.length], isLowRes ? 160 : 480) : "assets/placeholders/p02.jpg"))
	])
	const firstFrameItem = mainFrames[0]?.items[0]
	const heroThumb = firstFrameItem?.poster ?? firstFrameItem?.src ?? "assets/placeholders/p01.jpg"
	const heroVideo = firstFrameItem?.kind === "video" ? firstFrameItem.src : ""

	const introDefaults = getIntroDefaults(year, library.items.length)
	const avatarCfg = getAvatarConfig(introCfg)
	const avatarLibItem = avatarCfg.itemId ? byId.get(avatarCfg.itemId) : undefined
	const handle = resolveText(introCfg?.handle, introDefaults.handle)

	const exportIntroCard = async (card: IntroCardConfig | undefined, fallbackTitle: string, fallbackGridIdx: number) => {
		const libItem = resolveIntroCardItem(card, byId, library.items, fallbackGridIdx)
		const src = libItem ? await image(libItem, 1600) : heroThumb
		return {
			title: resolveText(card?.title, fallbackTitle),
			src,
			position: card?.focus ? formatObjectPosition(card.focus) : undefined,
			zoom: card?.zoom && card.zoom > 1 ? card.zoom : undefined
		}
	}

	const [avatarSrc, secondAlbum, highlights, recentDays] = await Promise.all([
		avatarLibItem
			? image(avatarLibItem, 1600)
			: Promise.resolve(existsSync(join(project, "assets", "avatar.jpg")) ? "assets/avatar.jpg" : heroThumb),
		exportIntroCard(getIntroCard(introCfg, "secondAlbum"), introDefaults.secondAlbumTitle, SECOND_ALBUM_GRID_INDEX),
		Promise.all(
			introDefaults.highlightTitles.map((t, i) =>
				exportIntroCard(getIntroCard(introCfg, "highlights", i), t, HIGHLIGHT_GRID_INDICES[i])
			)
		),
		Promise.all(
			introDefaults.recentDayTitles.map((t, i) =>
				exportIntroCard(getIntroCard(introCfg, "recentDays", i), t, RECENT_DAY_GRID_INDICES[i])
			)
		)
	])

	return {
		year,
		...(isBrowserPreview ? { preview: true } : {}),
		timing: { main: MAIN_BEATS, burst: RAPID_BEATS, closing: OUTRO_BEATS, duration: REWIND_TOTAL_DURATION },
		yearShort: `'${year.slice(-2)}`,
		handle,
		handleUpper: handle.toUpperCase(),
		audioSrc: "assets/audio.mp3",
		intro: {
			coverTitle: resolveText(introCfg?.coverTitle, introDefaults.coverTitle),
			coverSubtitle: resolveText(introCfg?.coverSubtitle, introDefaults.coverSubtitle),
			libraryTitle: resolveText(introCfg?.libraryTitle, introDefaults.libraryTitle),
			librarySubtitle: resolveText(introCfg?.librarySubtitle, introDefaults.librarySubtitle),
			collectionsTitle: resolveText(introCfg?.collectionsTitle, introDefaults.collectionsTitle),
			albumsHeading: resolveText(introCfg?.albumsHeading, introDefaults.albumsHeading),
			highlightsHeading: resolveText(introCfg?.highlightsHeading, introDefaults.highlightsHeading),
			recentDaysHeading: resolveText(introCfg?.recentDaysHeading, introDefaults.recentDaysHeading),
			avatarSrc,
			avatarPosition: formatObjectPosition(avatarCfg.focus, DEFAULT_AVATAR_FOCUS),
			avatarZoom: avatarCfg.zoom ?? DEFAULT_AVATAR_ZOOM,
			heroAlbumTitle: resolveText(introCfg?.heroAlbumTitle, introDefaults.heroAlbumTitle),
			heroVideoSrc: heroVideo,
			introThumbSrc: heroThumb,
			secondAlbum,
			highlights,
			recentDays,
			scrollFlicks,
			libraryGrid
		},
		mainFrames,
		burstFrames,
		closingFrames
	}
}
