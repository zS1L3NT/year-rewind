import type { Frame, LibraryItem } from "./types"

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const pad2 = (n: number) => String(n).padStart(2, "0")

export interface FrameDateNeighbor {
	idx: number
	dateKey: string
}

export interface FrameDateInfo {
	dateKey: string | null
	autoDateKey: string | null
	isCustom: boolean
	itemDates: string[]
	hasMultipleDates: boolean
	yearProgress: number | null
	outOfOrder: boolean
	direction?: "early" | "late"
	prevInOrder?: FrameDateNeighbor
	nextInOrder?: FrameDateNeighbor
}

export interface TimelineDateAnalysis {
	frames: FrameDateInfo[]
	outlierIndices: number[]
}

/** Normalize an ISO timestamp or "YYYY-MM-DD" date override into a local calendar key ("YYYY-MM-DD"). */
export const toLocalDateKey = (input: string | undefined): string | null => {
	if (!input) return null
	const m = DATE_KEY_RE.exec(input.trim())
	if (m) {
		const y = Number(m[1])
		const mo = Number(m[2])
		const day = Number(m[3])
		const d = new Date(y, mo - 1, day)
		if (d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === day) {
			return `${m[1]}-${m[2]}-${m[3]}`
		}
		return null
	}
	const d = new Date(input)
	if (Number.isNaN(d.getTime())) return null
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export const parseLocalDateKey = (dateKey: string | null | undefined): Date | null => {
	if (!dateKey) return null
	const m = DATE_KEY_RE.exec(dateKey)
	if (!m) return null
	const y = Number(m[1])
	const mo = Number(m[2])
	const day = Number(m[3])
	const d = new Date(y, mo - 1, day)
	return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === day ? d : null
}

export const formatShortDate = (dateKey: string | null | undefined): string => {
	const d = parseLocalDateKey(dateKey)
	return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""
}

export const formatFullDate = (dateKey: string | null | undefined, fallbackYear: string): string => {
	const d = parseLocalDateKey(dateKey)
	return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : fallbackYear
}

/** Progress (0..1) through the rewind's target year, clamped so e.g. Dec 31 of the prior year lands at JAN (0). */
export const yearProgressForDateKey = (dateKey: string | null | undefined, year: string, fallback: number): number => {
	const m = dateKey ? DATE_KEY_RE.exec(dateKey) : null
	if (!m) return fallback
	const targetYear = Number(year)
	const anchorYear = Number.isFinite(targetYear) && targetYear > 1900 ? targetYear : Number(m[1])
	const start = Date.UTC(anchorYear, 0, 1)
	const end = Date.UTC(anchorYear + 1, 0, 1)
	const current = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
	return Math.max(0, Math.min(1, (current - start) / (end - start - 86400000)))
}

export const frameItemDateKeys = (frame: Frame, byId: Map<string, LibraryItem>): string[] => {
	const set = new Set<string>()
	for (const x of frame.items) {
		const key = toLocalDateKey(byId.get(x.id)?.date)
		if (key) set.add(key)
	}
	return [...set].sort()
}

export const frameAutoDateKey = (frame: Frame, byId: Map<string, LibraryItem>): string | null => {
	const first = frame.items.map(x => byId.get(x.id)).find(Boolean)
	return toLocalDateKey(first?.date)
}

export const resolveFrameDateKey = (frame: Frame, byId: Map<string, LibraryItem>): string | null =>
	toLocalDateKey(frame.date) ?? frameAutoDateKey(frame, byId)

export const formatOutlierReason = (info: FrameDateInfo): string => {
	if (!info.outOfOrder || !info.dateKey) return ""
	const self = formatShortDate(info.dateKey)
	const prev = info.prevInOrder ? `#${info.prevInOrder.idx + 1} (${formatShortDate(info.prevInOrder.dateKey)})` : null
	const next = info.nextInOrder ? `#${info.nextInOrder.idx + 1} (${formatShortDate(info.nextInOrder.dateKey)})` : null
	if (prev && next) return `${self} is out of order — sits between ${prev} and ${next}`
	if (prev) return `${self} is earlier than ${prev}`
	if (next) return `${self} is later than ${next}`
	return `${self} is out of chronological order`
}

/**
 * Analyze chronological order across the main timeline without sorting it.
 * Uses Longest Non-Decreasing Subsequence (LNDS) on active frames (0..target) so both forward spikes
 * and backward dips are flagged as the minimal set of chronological outliers.
 */
export const analyzeTimelineDates = (
	frames: Frame[],
	byId: Map<string, LibraryItem>,
	target: number,
	year: string
): TimelineDateAnalysis => {
	const base: FrameDateInfo[] = frames.map(frame => {
		const itemDates = frameItemDateKeys(frame, byId)
		const autoDateKey = frameAutoDateKey(frame, byId)
		const customKey = toLocalDateKey(frame.date)
		const dateKey = customKey ?? autoDateKey
		return {
			dateKey,
			autoDateKey,
			isCustom: Boolean(customKey),
			itemDates,
			hasMultipleDates: itemDates.length > 1,
			yearProgress: dateKey ? yearProgressForDateKey(dateKey, year, 0) : null,
			outOfOrder: false
		}
	})

	const activeLimit = Math.min(frames.length, target)
	const dated: { idx: number; key: string }[] = []
	for (let i = 0; i < activeLimit; i++) {
		const key = base[i].dateKey
		if (key) dated.push({ idx: i, key })
	}

	const n = dated.length
	if (n <= 1) return { frames: base, outlierIndices: [] }

	const dp = new Array<number>(n).fill(1)
	const prev = new Array<number>(n).fill(-1)
	for (let i = 0; i < n; i++) {
		for (let j = 0; j < i; j++) {
			if (dated[j].key <= dated[i].key && dp[j] + 1 > dp[i]) {
				dp[i] = dp[j] + 1
				prev[i] = j
			}
		}
	}

	let best = 0
	for (let i = 1; i < n; i++) {
		if (dp[i] >= dp[best]) best = i
	}

	const inOrder = new Set<number>()
	for (let k = best; k !== -1; k = prev[k]) {
		inOrder.add(dated[k].idx)
	}

	const outlierIndices: number[] = []
	for (const { idx, key } of dated) {
		if (inOrder.has(idx)) continue
		let prevInOrder: FrameDateNeighbor | undefined
		for (let p = idx - 1; p >= 0; p--) {
			if (inOrder.has(p) && base[p].dateKey) {
				prevInOrder = { idx: p, dateKey: base[p].dateKey! }
				break
			}
		}
		let nextInOrder: FrameDateNeighbor | undefined
		for (let q = idx + 1; q < activeLimit; q++) {
			if (inOrder.has(q) && base[q].dateKey) {
				nextInOrder = { idx: q, dateKey: base[q].dateKey! }
				break
			}
		}
		const direction: "early" | "late" =
			nextInOrder && key > nextInOrder.dateKey
				? "late"
				: prevInOrder && key < prevInOrder.dateKey
					? "early"
					: "early"

		base[idx] = {
			...base[idx],
			outOfOrder: true,
			direction,
			prevInOrder,
			nextInOrder
		}
		outlierIndices.push(idx)
	}

	return { frames: base, outlierIndices }
}
