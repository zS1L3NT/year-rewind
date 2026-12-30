export type MediaKind = "photo" | "live" | "video"

export interface MediaTransform {
	rotate?: 90 | 180 | 270
	flip?: "h"
}

export interface LibraryItem {
	id: string
	filename: string
	date: string
	width: number
	height: number
	favorite?: boolean
	kind: MediaKind
	duration?: number
	/** Average frame rate of `motion`; Live Photos are variable-rate, so this is their mean */
	fps?: number
	/** Timestamps of every frame of `motion` (clips up to 1800 frames), for counting a trim's frames */
	frameTimes?: number[]
	/** Orientation edit from Apple Photos relative to the untouched original (only set when rotated or flipped in Photos) */
	transform?: MediaTransform
	/** Apple Photos adjustment signature when the imported files include Photos edits */
	edited?: string
	original: string
	motion?: string
	thumb: string
	view: string
	proxy?: string
}

export interface BubbleConfig {
	x: number
	y: number
	size: number
}

export interface FrameLayout {
	kind: string
	description?: string
	bubbles?: BubbleConfig[]
}

export interface FrameItem {
	id: string
	focus?: { x: number; y: number }
	zoom?: number
	/** Exposure adjustment in EV stops (-2 to +2; omitted when 0) */
	exposure?: number
	trim?: { start: number; end: number }
	still?: boolean
	/** Synthesize in-between images with AI frame interpolation so the clip fills every video frame of its beat */
	interpolate?: boolean
	/** Timestamp (seconds) of a specific frame extracted from a video or Live Photo motion clip for still-image cards */
	stillTime?: number
	crop?: { x: number; y: number; w: number; h: number }
	[key: string]: unknown
}

export interface Frame {
	title: string
	notes: string
	items: FrameItem[]
	layout?: FrameLayout
	/** Optional local calendar date override ("YYYY-MM-DD") for the top overlay and Year Scrubber */
	date?: string
	done?: boolean
	/** Filenames of media removed from this frame during sync/library removal; cleared when dismissed or marked done */
	removedMedia?: string[]
	[key: string]: unknown
}

export type BurstPatternId =
	| "classic"
	| "random"
	| "spiral-in"
	| "spiral-out"
	| "corners-first"
	| "cascade"
	| "grid-sweep"
	| "diagonal"
	| "center-fan"

export interface BurstPlacement {
	/** Normalized center X (0..1) on the 1080×1920 stage */
	x: number
	/** Normalized center Y (0..1) on the 1080×1920 stage */
	y: number
	/** Rotation in degrees */
	r: number
	/** Optional scale multiplier (default 1) */
	scale?: number
}

export interface BurstCard {
	items: FrameItem[]
	layout?: FrameLayout
	/** Custom position/rotation/scale override on the 9:16 stage (main burst cards only) */
	placement?: BurstPlacement
	done?: boolean
	/** Filenames of media removed from this card during sync/library removal; cleared when dismissed or marked done */
	removedMedia?: string[]
}

export interface BurstSection {
	notes: string
	/** Legacy flat list; automatically migrated into `frames` (main burst) + `closing` (last 4 hero cards) */
	items?: FrameItem[]
	/** Main rapid-fire burst cards (Act 3, 24 half-beats) */
	frames?: BurstCard[]
	/** Separate closing stack cards (Act 4, 4 hero frames overlaying on top of 2026 & the burst) */
	closing?: BurstCard[]
	/** Selected burst placement pattern preset */
	pattern?: BurstPatternId
	/** Deterministic seed for the coverage-seeking `random` burst pattern */
	patternSeed?: number
}

export interface NormalizedBurst {
	notes: string
	pattern: BurstPatternId
	patternSeed?: number
	frames: BurstCard[]
	closing: BurstCard[]
}

export interface IntroCardConfig {
	title?: string
	itemId?: string
	focus?: { x: number; y: number }
	zoom?: number
}

export interface IntroAvatarConfig {
	itemId?: string
	focus?: { x: number; y: number }
	zoom?: number
}

export interface IntroScrollFlick {
	/** Start time in video seconds (>= 0) */
	start: number
	/** Coast duration in seconds (> 0) */
	duration: number
	/** Scroll amount in pixels (> 0 scrolls down through the library grid) */
	distance: number
}

export interface IntroConfig {
	coverTitle?: string
	coverSubtitle?: string
	libraryTitle?: string
	librarySubtitle?: string
	collectionsTitle?: string
	handle?: string
	albumsHeading?: string
	heroAlbumTitle?: string
	secondAlbum?: IntroCardConfig
	highlightsHeading?: string
	highlights?: IntroCardConfig[]
	recentDaysHeading?: string
	recentDays?: IntroCardConfig[]
	avatar?: IntroAvatarConfig
	/** Custom library scroll flicks in Act 1 (falls back to DEFAULT_INTRO_FLICKS when omitted) */
	scrollFlicks?: IntroScrollFlick[]
}

export interface Plan {
	version: number
	target?: number
	intro?: IntroConfig
	frames: Frame[]
	burst: BurstSection
	excluded: string[]
	[key: string]: unknown
}

export interface ApiState {
	year: string
	library: { album?: string; items: LibraryItem[] }
	plan: Plan
	version: string
	hasCustomAvatar?: boolean
	avatarVersion?: string | null
}

export interface YearPhotoItem {
	id: string
	filename: string
	date: string
	width: number
	height: number
	favorite: boolean
	kind: MediaKind
	duration?: number
	inAlbum: boolean
}

export interface YearPhotosResponse {
	year: string
	albumName: string
	albumFound: boolean
	albumTotalCount: number
	items: YearPhotoItem[]
}

export interface NearbyPhotosResponse {
	anchorDate: string
	startDate: string
	endDate: string
	days: number
	albumName: string
	photosAvailable: boolean
	items: YearPhotoItem[]
}

export const BURST = "burst" as const
export const CLOSING = "closing" as const
export type FrameKey = number | typeof BURST | typeof CLOSING

export interface ItemPlacement {
	frame?: number
	inBurst: boolean
	inClosing: boolean
}

export type UnplaceScope = "all" | "main" | "burst" | "closing"
