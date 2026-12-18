import type { IntroAvatarConfig, IntroCardConfig, IntroConfig, LibraryItem } from "./types"

export const DEFAULT_AVATAR_FOCUS = { x: 0.5, y: 0.22 }
export const DEFAULT_AVATAR_ZOOM = 1.35

export const SECOND_ALBUM_GRID_INDEX = 4
export const HIGHLIGHT_GRID_INDICES = [8, 15, 20] as const
export const RECENT_DAY_GRID_INDICES = [2, 10, 16] as const

export interface IntroDefaults {
	coverTitle: string
	coverSubtitle: string
	libraryTitle: string
	librarySubtitle: string
	collectionsTitle: string
	handle: string
	albumsHeading: string
	heroAlbumTitle: string
	secondAlbumTitle: string
	highlightsHeading: string
	highlightTitles: [string, string, string]
	recentDaysHeading: string
	recentDayTitles: [string, string, string]
}

export const getIntroDefaults = (year: string, libraryCount: number): IntroDefaults => ({
	coverTitle: year,
	coverSubtitle: `${libraryCount.toLocaleString()} MEMORIES`,
	libraryTitle: "Library",
	librarySubtitle: `${year} · ${libraryCount.toLocaleString()} Photos`,
	collectionsTitle: "Collections",
	handle: "@zectsw",
	albumsHeading: "Albums",
	heroAlbumTitle: `${year} Rewind`,
	secondAlbumTitle: "2024 Rewind",
	highlightsHeading: "Highlights",
	highlightTitles: ["Friends", "Trips", "Milestones"],
	recentDaysHeading: "Recent Days",
	recentDayTitles: [`Dec ${year}`, `Nov ${year}`, `Oct ${year}`]
})

export const resolveText = (value: string | undefined, fallback: string) =>
	value && value.trim() ? value.trim() : fallback

export const formatObjectPosition = (focus?: { x: number; y: number }, fallback?: { x: number; y: number }) => {
	const x = Number(((focus?.x ?? fallback?.x ?? 0.5) * 100).toFixed(2))
	const y = Number(((focus?.y ?? fallback?.y ?? 0.5) * 100).toFixed(2))
	return `${x}% ${y}%`
}

export const resolveFallbackGridItem = (items: LibraryItem[], gridIndex: number): LibraryItem | undefined => {
	if (!items.length) return undefined
	const gridLen = Math.min(90, items.length)
	return items[gridIndex % gridLen]
}

export const getIntroCard = (
	intro: IntroConfig | undefined,
	group: "secondAlbum" | "highlights" | "recentDays",
	idx = 0
): IntroCardConfig => {
	if (group === "secondAlbum") return intro?.secondAlbum ?? {}
	if (group === "highlights") return intro?.highlights?.[idx] ?? {}
	return intro?.recentDays?.[idx] ?? {}
}

export const getAvatarConfig = (intro: IntroConfig | undefined): IntroAvatarConfig => intro?.avatar ?? {}

/** Resolves the library item backing an intro card (explicit choice or automatic grid fallback). */
export const resolveIntroCardItem = (
	card: IntroCardConfig | undefined,
	byId: Map<string, LibraryItem>,
	items: LibraryItem[],
	fallbackGridIdx: number
): LibraryItem | undefined => {
	if (card?.itemId) {
		const picked = byId.get(card.itemId)
		if (picked) return picked
	}
	return resolveFallbackGridItem(items, fallbackGridIdx)
}
