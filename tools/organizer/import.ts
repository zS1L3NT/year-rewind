// Imports an Apple Photos album into src/<year>/media and builds browser-friendly previews.
// Usage: bun tools/organizer/import.ts [year] [--album "<name>"]
// Re-running syncs with the album: new items are exported, items removed from the album are deleted
// from media/ and frames.json, and existing exports and previews are reused.
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: { album: { type: "string" } },
	allowPositionals: true
})
const year = positionals[0] ?? String(new Date().getFullYear())
const album = values.album ?? `${year} Rewind`
const root = resolve(import.meta.dir, "../..")
const media = join(root, "src", year, "media")
const script = join(import.meta.dir, "export.js")

type Item = {
	id: string
	filename: string
	date: string
	width: number
	height: number
	favorite: boolean
	kind: "photo" | "live" | "video"
	duration?: number
	fps?: number
	frameTimes?: number[]
	original: string
	motion?: string
	thumb: string
	view: string
	proxy?: string
}

const run = async (cmd: string[]) => {
	const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" })
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
	if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err.trim()}`)
	return out
}

// Photos ids look like "7F05F972-...-E3E122202A1A/L0/001"; the UUID alone names folders.
const key = (id: string) => id.split("/")[0]

console.log(`Reading "${album}" from Apple Photos...`)
const meta: Omit<Item, "kind" | "original" | "thumb" | "view">[] = JSON.parse(await run(["osascript", "-l", "JavaScript", script, "metadata", album]))
console.log(`${meta.length} items in album`)
// An empty result usually means a renamed album, and syncing it would delete every item.
if (!meta.length) throw new Error(`"${album}" has no items, so nothing was changed`)

const pending = meta.filter(m => {
	const dir = join(media, "originals", key(m.id))
	return !existsSync(dir) || readdirSync(dir).length === 0
})
if (pending.length) {
	console.log(`Exporting ${pending.length} originals (iCloud downloads can take a while)...`)
	for (let i = 0; i < pending.length; i += 20) {
		const jobs = pending.slice(i, i + 20).map(m => {
			const dir = join(media, "originals", key(m.id))
			mkdirSync(dir, { recursive: true })
			return { id: m.id, dir }
		})
		await run(["osascript", "-l", "JavaScript", script, "export", JSON.stringify(jobs)])
		console.log(`  ${Math.min(i + 20, pending.length)}/${pending.length}`)
	}
}

const isVideo = (name: string) => /\.(mov|mp4|m4v)$/i.test(name)
const probe = async (file: string) =>
	Number(await run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]))
// Average rate, not r_frame_rate: Live Photos are variable-rate and often report a 600 fps timebase there.
const probeFps = async (file: string) => {
	const [num, den] = (await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate", "-of", "default=nw=1:nk=1", file]))
		.trim()
		.split("/")
		.map(Number)
	return den ? Math.round((num / den) * 100) / 100 : undefined
}
// Frame timestamps of clips up to 1800 frames, so a trim's frames can be counted exactly (Live Photos are variable-rate).
// Packets, not decoded frames, keep it fast. Pre-roll frames before 0 are hidden by the file's edit list, like in the proxy.
// Longer videos are constant-rate and are counted from `fps`.
const probeFrameTimes = async (file: string, duration: number) => {
	const times = (await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-read_intervals", "%+#1801", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file]))
		.split("\n")
		.map(parseFloat)
		.filter(Number.isFinite)
	if (!times.length || times.length > 1800) return undefined
	return times
		.filter(t => t > -0.0005 && t < duration)
		.sort((a, b) => a - b)
		.map(t => Math.round(t * 10000) / 10000)
}
const sips = (src: string, out: string, size: number) =>
	run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", String(size), src, "--out", out])
const frame = (src: string, out: string, size: number) =>
	run(["ffmpeg", "-y", "-v", "error", "-i", src, "-frames:v", "1", "-vf", `scale=${size}:${size}:force_original_aspect_ratio=decrease`, "-q:v", "3", out])
// H.264 proxy so any browser can play and scrub it; HEVC originals stay untouched for the final render.
const transcode = (src: string, out: string) =>
	run([
		"ffmpeg", "-y", "-v", "error", "-i", src,
		"-vf", "scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out
	])

console.log("Building previews...")
let done = 0
const items: Item[] = []
const queue = [...meta]
await Promise.all(
	Array.from({ length: 4 }, async () => {
		for (let m = queue.shift(); m; m = queue.shift()) {
			const id = key(m.id)
			const dir = join(media, "originals", id)
			const files = readdirSync(dir)
			const original = files.find(f => f.toLowerCase() === m.filename.toLowerCase()) ?? files.find(f => !isVideo(f)) ?? files[0]
			const motion = isVideo(original) ? original : files.find(isVideo)
			const kind = isVideo(original) ? "video" : motion ? "live" : "photo"
			const previews = join(media, "previews", id)
			mkdirSync(previews, { recursive: true })

			const item: Item = {
				...m,
				id,
				kind,
				original: `originals/${id}/${original}`,
				thumb: `previews/${id}/thumb.jpg`,
				view: `previews/${id}/view.jpg`
			}
			const path = (rel: string) => join(media, rel)
			if (motion) {
				item.motion = `originals/${id}/${motion}`
				item.proxy = `previews/${id}/motion.mp4`
				item.duration = Math.round((await probe(path(item.motion))) * 100) / 100
				item.fps = await probeFps(path(item.motion))
				item.frameTimes = await probeFrameTimes(path(item.motion), item.duration)
				if (!existsSync(path(item.proxy))) await transcode(path(item.motion), path(item.proxy))
			}
			for (const [rel, size] of [[item.thumb, 480], [item.view, 1600]] as const) {
				if (existsSync(path(rel))) continue
				if (kind === "video") await frame(path(item.original), path(rel), size)
				else await sips(path(item.original), path(rel), size)
			}
			items.push(item)
			if (++done % 20 === 0 || done === meta.length) console.log(`  ${done}/${meta.length}`)
		}
	})
)

items.sort((a, b) => a.date.localeCompare(b.date) || a.filename.localeCompare(b.filename))
const libraryFile = join(media, "library.json")
const before = new Set<string>(existsSync(libraryFile) ? (await Bun.file(libraryFile).json()).items.map((i: Item) => i.id) : [])
// Each frameTimes list stays on one line, so library.json does not grow by a line per frame.
const libraryJson = JSON.stringify({ album, importedAt: new Date().toISOString(), items }, null, "\t").replace(
	/("frameTimes": )\[([^\]]*)\]/g,
	(_, key: string, list: string) => `${key}[${list.trim().split(/\s*,\s*/).join(", ")}]`
)
await Bun.write(libraryFile, libraryJson + "\n")
const count = (kind: Item["kind"]) => items.filter(i => i.kind === kind).length
console.log(`Wrote media/library.json: ${count("photo")} photos, ${count("live")} live photos, ${count("video")} videos`)

// Items no longer in the album lose their files and their places in frames.json.
const ids = new Set(items.map(i => i.id))
for (const folder of ["originals", "previews"]) {
	for (const id of readdirSync(join(media, folder))) if (!ids.has(id)) rmSync(join(media, folder, id), { recursive: true })
}
let unplaced = 0
const planFile = join(media, "..", "frames.json")
if (existsSync(planFile)) {
	const plan = await Bun.file(planFile).json()
	const pruneList = (items: { id: string }[]) => {
		const kept = items.filter(x => ids.has(x.id))
		unplaced += items.length - kept.length
		return kept
	}
	for (const f of plan.frames) f.items = pruneList(f.items)
	if (plan.burst) {
		if (Array.isArray(plan.burst.items)) plan.burst.items = pruneList(plan.burst.items)
		for (const key of ["frames", "closing"] as const) {
			if (!Array.isArray(plan.burst[key])) continue
			for (const card of plan.burst[key]) card.items = pruneList(card.items ?? [])
			plan.burst[key] = plan.burst[key].filter((card: { items: unknown[] }) => card.items.length > 0)
		}
	}
	const excluded = plan.excluded.filter((id: string) => ids.has(id))
	if (unplaced || excluded.length !== plan.excluded.length) {
		plan.excluded = excluded
		await Bun.write(planFile, JSON.stringify(plan, null, "\t") + "\n")
	}
}
const added = items.filter(i => !before.has(i.id)).length
const removed = [...before].filter(id => !ids.has(id)).length
console.log(`Synced: ${added} added, ${removed} removed${unplaced ? `, ${unplaced} taken out of frames` : ""}`)
