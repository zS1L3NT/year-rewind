export type MediaKind = "photo" | "live" | "video"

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
	trim?: { start: number; end: number }
	still?: boolean
	crop?: { x: number; y: number; w: number; h: number }
	[key: string]: unknown
}

export interface Frame {
	title: string
	notes: string
	items: FrameItem[]
	layout?: FrameLayout
	done?: boolean
	[key: string]: unknown
}

export interface BurstSection {
	notes: string
	items: FrameItem[]
}

export interface Plan {
	version: number
	target?: number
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
}

export const BURST = "burst" as const
export type FrameKey = number | typeof BURST
