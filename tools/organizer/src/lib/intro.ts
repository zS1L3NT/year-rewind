import { MAIN_BEATS } from "./rewindTiming"
import type { IntroAvatarConfig, IntroCardConfig, IntroConfig, IntroScrollFlick, LibraryItem } from "./types"
import { round2 } from "./utils"

export const DEFAULT_AVATAR_FOCUS = { x: 0.5, y: 0.22 }
export const DEFAULT_AVATAR_ZOOM = 1.35

export const LIB_ROW_HEIGHT = 218 // 214px cell height + 4px grid gap
export const LIB_BASE_ROWS = 18 // 90 cells (5 cols) = 3920px height -> 2000px scroll on 1920px stage

// Act 1 intro cues in video seconds (must match CUES in src/2026/index.html).
export const INTRO_CUES = {
	tabPress: 3.2,
	tabSwitch: 3.27,
	albumZoom: MAIN_BEATS[0],
	mainBeat2: MAIN_BEATS[1]
} as const

export const DEFAULT_INTRO_FLICKS: IntroScrollFlick[] = [
	{ start: 0.45, duration: 1.5, distance: 1320 },
	{ start: 2.0, duration: 1.1, distance: 640 }
]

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

export const getIntroScrollFlicks = (intro: IntroConfig | undefined): IntroScrollFlick[] =>
	Array.isArray(intro?.scrollFlicks)
		? intro.scrollFlicks.map(f => ({
				start: Math.max(0, round2(Number(f.start) || 0)),
				duration: Math.max(0.05, round2(Number(f.duration) || 0.5)),
				distance: Math.max(0, Math.round(Number(f.distance) || 0))
			}))
		: DEFAULT_INTRO_FLICKS.map(f => ({ ...f }))

export const introScrollYAt = (flicks: IntroScrollFlick[], t: number): number => {
	let y = 0
	for (const f of flicks) {
		if (t <= f.start) continue
		const p = f.duration > 0 ? Math.min(1, (t - f.start) / f.duration) : 1
		y -= f.distance * (1 - (1 - p) ** 3)
	}
	return y
}

export const introScrollTotalDistance = (flicks: IntroScrollFlick[]): number =>
	flicks.reduce((sum, f) => sum + Math.max(0, f.distance), 0)

export const requiredLibraryGridRows = (flicks: IntroScrollFlick[], minRows = LIB_BASE_ROWS): number =>
	Math.max(minRows, Math.ceil((introScrollTotalDistance(flicks) + 1920 + 4) / LIB_ROW_HEIGHT))

export const areScrollFlicksDefault = (flicks: IntroScrollFlick[]): boolean =>
	flicks.length === DEFAULT_INTRO_FLICKS.length &&
	flicks.every((f, i) => {
		const d = DEFAULT_INTRO_FLICKS[i]
		return Math.abs(f.start - d.start) < 0.005 && Math.abs(f.duration - d.duration) < 0.005 && Math.round(f.distance) === d.distance
	})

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
