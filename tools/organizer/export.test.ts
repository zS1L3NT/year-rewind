import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { computeEditorFingerprint, isCurrentExport, PREVIEW_RENDER_FPS, readLastExport, verifyRender, writeLastExport } from "./export-state"
import { buildManifest } from "./manifest"
import { beatFilter, sourceStamp } from "./render-media"
import { BURST_MAIN_TARGET } from "./src/lib/burst"
import { DEFAULT_INTRO_FLICKS, introScrollYAt } from "./src/lib/intro"
import { MAIN_BEATS, REWIND_TOTAL_DURATION } from "./src/lib/rewindTiming"
import type { LibraryItem, Plan } from "./src/lib/types"

const item: LibraryItem = {
	id: "live", filename: "live.heic", date: "2026-01-01", width: 900, height: 1200, kind: "live",
	original: "live.heic", motion: "motion.mov", view: "view.jpg", proxy: "proxy.mp4", thumb: "thumb.jpg",
	duration: 1, frameTimes: [0, 0.1, 0.2, 0.38, 0.4, 0.8]
}
const plan: Plan = {
	version: 1,
	intro: { handle: "@review", secondAlbum: { itemId: item.id, zoom: 2 } },
	frames: [{
		title: "Seoul",
		date: "2026-12-30",
		notes: "",
		items: [{ id: item.id, focus: { x: 0.25, y: 0.7 }, exposure: 1, zoom: 1.5, trim: { start: 0.1, end: 0.4 }, interpolate: true }]
	}],
	burst: {
		notes: "",
		frames: [{ items: [] }, { items: [{ id: item.id, stillTime: 0.38 }], placement: { x: 0.3, y: 0.7, r: 4 } }],
		closing: [{ items: [{ id: item.id }] }]
	},
	excluded: []
}

const media = {
	still: async (m: LibraryItem, size: number, time?: number) => `${m.original}/${size}/${time ?? "still"}`,
	clip: async (m: LibraryItem, start: number, end: number, frames: number, interpolate: boolean) =>
		`${m.motion}/${start}/${end}/${frames}/${interpolate}`
}

test("Watch and export preserve edits, source choices, empty beats and card positions", async () => {
	const full = await buildManifest(".", "2026", plan, { items: [item] }, media, "full")
	const preview = await buildManifest(".", "2026", plan, { items: [{ ...item, thumb: "previews/live/thumb.jpg", proxy: "previews/live/motion.mp4" }] }, media, "preview")
	expect(full.mainFrames).toHaveLength(MAIN_BEATS.length)
	expect(full.mainFrames[0]).toMatchObject({ loc: "Seoul", capturedAt: "2026-12-30" })
	expect(full.mainFrames[0].items[0]).toMatchObject({
		src: "motion.mov/0.1/0.4/57/true", position: "25% 70%", exposure: 1, zoom: 1.5, kind: "video"
	})
	expect(preview.preview).toBeUndefined()
	expect(preview.mainFrames[0].items[0]).toMatchObject({
		src: "media/previews/live/preview720.mp4",
		poster: "media/previews/live/preview720.jpg",
		thumb: "media/previews/live/micro.jpg",
		kind: "video",
		trimStart: 0.1
	})
	expect(preview.intro.libraryGrid[0]).toBe("media/previews/live/micro.jpg")
	expect(preview.burstFrames[1].items[0].src).toBe("live.heic/720/0.38")
	expect(full.intro.secondAlbum.zoom).toBe(2)
	expect(full.handle).toBe("@review")
	expect(full.burstFrames).toHaveLength(BURST_MAIN_TARGET)
	expect(full.burstFrames[0].items).toEqual([])
	expect(full.burstFrames[1].items[0].src).toBe("live.heic/2160/0.38")
	expect(full.burstFrames[1].placement).toMatchObject({ x: 0.3, y: 0.7, r: 4 })
	expect(full.burstFrames[2].items).toEqual([])
	expect(full.closingFrames[0].items[0].src).toBe("live.heic/2160/still")
	expect(full.closingFrames[1].items).toEqual([])
	expect(JSON.stringify(full)).not.toMatch(/view.jpg|proxy.mp4|thumb.jpg|micro.jpg|preview720/)
})

test("missing placements fail instead of shifting another item into the slot", async () => {
	await expect(buildManifest(".", "2026", plan, { items: [] }, media, "full")).rejects.toThrow("missing media")
})

test("a replaced original invalidates the previous export without a plan edit", () => {
	const dir = mkdtempSync(join(tmpdir(), "rewind-test-"))
	try {
		mkdirSync(join(dir, "media"))
		writeFileSync(join(dir, "media", "library.json"), JSON.stringify({ items: [item] }))
		const before = computeEditorFingerprint(dir)
		writeFileSync(join(dir, "media", item.motion!), "new motion")
		expect(computeEditorFingerprint(dir)).not.toBe(before)
	} finally {
		rmSync(dir, { recursive: true })
	}
})

test("a video must match the canvas, frame count, rate and complete audio", () => {
	const duration = String(REWIND_TOTAL_DURATION)
	const video = { codec_type: "video", width: 1080, height: 1920, nb_frames: "4907", avg_frame_rate: "60/1", duration }
	const audio = { codec_type: "audio", duration }
	verifyRender({ streams: [video, audio] })
	const previewVideo = { codec_type: "video", width: 1080, height: 1920, nb_frames: String(Math.ceil(REWIND_TOTAL_DURATION * PREVIEW_RENDER_FPS)), avg_frame_rate: "30/1", duration }
	verifyRender({ streams: [previewVideo, audio] }, PREVIEW_RENDER_FPS)
	for (const change of [{ width: 720 }, { nb_frames: "4906" }, { avg_frame_rate: "30/1" }, { duration: "NaN" }]) {
		expect(() => verifyRender({ streams: [{ ...video, ...change }, audio] })).toThrow()
	}
	expect(() => verifyRender({ streams: [video] })).toThrow()
	expect(() => verifyRender({ streams: [video, { ...audio, duration: "80" }] })).toThrow()
})

test("FFmpeg holds each of four source images for exactly three frames", () => {
	const result = Bun.spawnSync([
		"ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=32x32:rate=30:duration=0.13",
		"-vf", beatFilter(4, 12), "-f", "framemd5", "-"
	])
	expect(result.exitCode).toBe(0)
	const hashes = result.stdout.toString().split("\n").filter(line => line.startsWith("0,")).map(line => line.split(",").at(-1))
	expect(new Set(hashes).size).toBe(4)
	expect(hashes).toEqual([...new Set(hashes)].flatMap(hash => [hash, hash, hash]))
})

test("a replaced or truncated output is never offered as the verified download", () => {
	const dir = mkdtempSync(join(tmpdir(), "rewind-download-"))
	try {
		mkdirSync(join(dir, "media"))
		writeFileSync(join(dir, "media", "library.json"), '{"items":[]}')
		const file = join(dir, "rewind.mp4")
		writeFileSync(file, "verified")
		writeLastExport(dir, {
			filename: "rewind.mp4", quality: "full", exportedAt: 1,
			fingerprint: computeEditorFingerprint(dir), fileStamp: sourceStamp(file)
		})
		const meta = readLastExport(dir)!
		expect(isCurrentExport(dir, dir, meta)).toBe(true)
		writeFileSync(file, "")
		expect(isCurrentExport(dir, dir, meta)).toBe(false)
	} finally {
		rmSync(dir, { recursive: true })
	}
})

test("a Live Photo switched to still ignores its saved motion trim", async () => {
	const still = structuredClone(plan)
	still.frames[0].items[0].still = true
	const data = await buildManifest(".", "2026", still, { items: [item] }, media, "full")
	expect(data.mainFrames[0].items[0]).toMatchObject({ src: "live.heic/2160/still", kind: "photo" })
})

test("custom intro scroll flicks export to manifest and expand libraryGrid when scrolling past 2000px", async () => {
	const custom = structuredClone(plan)
	custom.intro = {
		...custom.intro,
		scrollFlicks: [
			{ start: 0.3, duration: 1.0, distance: 1200 },
			{ start: 1.4, duration: 0.8, distance: 1000 },
			{ start: 2.3, duration: 0.7, distance: 800 }
		]
	}
	const data = await buildManifest(".", "2026", custom, { items: [item] }, media, "full")
	expect(data.intro.scrollFlicks).toEqual(custom.intro.scrollFlicks)
	// Total scroll = 3000px -> needs ceil((3000 + 1920 + 4) / 218) = 23 rows = 115 cells
	expect(data.intro.libraryGrid).toHaveLength(115)

	// Default flicks match exact start/mid/end positions deterministically
	expect(introScrollYAt(DEFAULT_INTRO_FLICKS, 0)).toBe(0)
	expect(introScrollYAt(DEFAULT_INTRO_FLICKS, 1.95)).toBe(-1320)
	expect(introScrollYAt(DEFAULT_INTRO_FLICKS, 3.2)).toBe(-1960)
})

test("browser preview modes (watch and intro) use 720p previews and micro thumbs while full export stays on originals", async () => {
	const withPreviewPaths = { ...item, thumb: "previews/live/thumb.jpg", proxy: "previews/live/motion.mp4" }
	const watch = await buildManifest(".", "2026", plan, { items: [withPreviewPaths] }, media, "watch")
	expect(watch.preview).toBe(true)
	expect(watch.mainFrames[0].items[0]).toMatchObject({
		src: "media/previews/live/preview720.mp4",
		poster: "media/previews/live/preview720.jpg",
		thumb: "media/previews/live/micro.jpg",
		kind: "video",
		trimStart: 0.1
	})
	expect(watch.intro.secondAlbum.src).toBe("media/previews/live/preview720.jpg")
	expect(watch.intro.libraryGrid[0]).toBe("media/previews/live/micro.jpg")
	expect(watch.burstFrames[1].items[0].src).toBe("live.heic/720/0.38")
	expect(watch.closingFrames[0].items[0].src).toBe("media/previews/live/preview720.jpg")

	const intro = await buildManifest(".", "2026", plan, { items: [withPreviewPaths] }, media, "intro")
	expect(intro.preview).toBe(true)
	expect(intro.mainFrames).toHaveLength(2)
	expect(intro.mainFrames[0].items[0].src).toBe("media/previews/live/preview720.jpg")
	expect(intro.mainFrames[0].items[0].thumb).toBe("media/previews/live/micro.jpg")
	expect(intro.intro.libraryGrid[0]).toBe("media/previews/live/micro.jpg")
	expect(intro.burstFrames).toEqual([{ type: "full", items: [], empty: true }])
	expect(intro.closingFrames).toEqual([{ type: "full", items: [], empty: true }])
})
