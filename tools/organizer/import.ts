// Imports an Apple Photos album into src/<year>/media and builds browser-friendly previews.
// Usage: bun tools/organizer/import.ts [year] [--album "<name>"]
// Re-running syncs with the album: new items are exported, items removed from the album are deleted
// from media/ and frames.json, and existing exports and previews are reused.
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { planProxyAudioArgs } from "./audio"
import { planVideoSdrFilter, sipsSrgbArgs } from "./color"
import {
	ffmpegTransformFilter,
	readPhotosOrientations,
	relativeTransform,
	sipsTransformArgs,
	videoRotationToExif
} from "./orientation"
import { exportEditedAsset, readPhotosEdits } from "./photos-edits"
import type { MediaTransform } from "./src/lib/types"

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
	transform?: MediaTransform
	edited?: string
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

const libraryFile = join(media, "library.json")
const prevItems: Item[] = existsSync(libraryFile) ? (await Bun.file(libraryFile).json()).items : []
const before = new Set<string>(prevItems.map(i => i.id))
const prevNames = new Map<string, string>(prevItems.map(i => [i.id, i.filename]))
const prevTransforms = new Map<string, string>(prevItems.map(i => [i.id, JSON.stringify(i.transform ?? null)]))
const prevEdited = new Map<string, string | null>(prevItems.map(i => [i.id, i.edited ?? null]))

const allUuids = meta.map(m => key(m.id))
const photosEdits = readPhotosEdits(allUuids)
const photosOrientations = readPhotosOrientations(allUuids)

const editedIds = new Set<string>()
for (const m of meta) {
	const id = key(m.id)
	const nextEdit = photosEdits.get(id)?.signature ?? null
	if (before.has(id) && prevEdited.get(id) !== nextEdit) {
		editedIds.add(id)
		rmSync(join(media, "originals", id), { recursive: true, force: true })
		rmSync(join(media, "previews", id), { recursive: true, force: true })
	}
}

const pending = meta.filter(m => {
	const dir = join(media, "originals", key(m.id))
	return !existsSync(dir) || readdirSync(dir).length === 0
})
const pendingUnedited = pending.filter(m => !photosEdits.has(key(m.id)))
const pendingEdited = pending.filter(m => photosEdits.has(key(m.id)))

if (pendingUnedited.length) {
	console.log(`Exporting ${pendingUnedited.length} originals (iCloud downloads can take a while)...`)
	for (let i = 0; i < pendingUnedited.length; i += 20) {
		const jobs = pendingUnedited.slice(i, i + 20).map(m => {
			const dir = join(media, "originals", key(m.id))
			mkdirSync(dir, { recursive: true })
			return { id: m.id, dir }
		})
		await run(["osascript", "-l", "JavaScript", script, "export", JSON.stringify(jobs)])
		console.log(`  ${Math.min(i + 20, pendingUnedited.length)}/${pendingUnedited.length}`)
	}
}

if (pendingEdited.length) {
	console.log(`Exporting ${pendingEdited.length} edited items from Apple Photos...`)
	for (let i = 0; i < pendingEdited.length; i++) {
		const m = pendingEdited[i]
		const id = key(m.id)
		const edit = photosEdits.get(id)!
		const orientInfo = photosOrientations.get(id)
		const orientTransform = orientInfo?.adjustedOrientation
			? relativeTransform(orientInfo.originalOrientation, orientInfo.adjustedOrientation)
			: undefined
		await exportEditedAsset({
			id,
			fullId: m.id,
			filename: m.filename,
			destDir: join(media, "originals", id),
			edit,
			orientTransform,
			exportScript: script
		})
		console.log(`  ${i + 1}/${pendingEdited.length} ${m.filename}`)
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
const probeVideoRotation = async (file: string) => {
	const out = (
		await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream_side_data=rotation", "-of", "default=nw=1:nk=1", file])
	).trim()
	const deg = Number(out.split("\n")[0])
	return Number.isFinite(deg) ? deg : 0
}
const sips = (src: string, out: string, size: number, transform?: MediaTransform) =>
	run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", String(size), ...sipsSrgbArgs(), ...sipsTransformArgs(transform), src, "--out", out])
const frame = async (src: string, out: string, size: number, transform?: MediaTransform) => {
	const color = await planVideoSdrFilter(src)
	const orient = ffmpegTransformFilter(transform)
	const vf = [color.vf, orient, `scale=${size}:${size}:force_original_aspect_ratio=decrease`].filter(Boolean).join(",")
	return run(["ffmpeg", "-y", "-v", "error", ...color.inputArgs, "-i", src, "-frames:v", "1", "-vf", vf, "-q:v", "3", out])
}
// H.264 SDR BT.709 proxy preserving VFR frame sequence so browser previews match the full SDR export.
const transcode = async (src: string, out: string, transform?: MediaTransform) => {
	const [color, audioArgs] = await Promise.all([planVideoSdrFilter(src), planProxyAudioArgs(src)])
	const orient = ffmpegTransformFilter(transform)
	const vf = [color.vf, orient, "scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2", "format=yuv420p"].filter(Boolean).join(",")
	return run([
		"ffmpeg", "-y", "-v", "error", ...color.inputArgs, "-i", src,
		"-vf", vf, "-fps_mode", "passthrough",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", ...color.outputArgs,
		...audioArgs, "-movflags", "+faststart", out
	])
}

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

			const edit = photosEdits.get(id)
			// Edited renders already have orientation baked in; only compute relative transform for unedited originals.
			const orientInfo = edit ? undefined : photosOrientations.get(id)
			let transform: MediaTransform | undefined
			if (orientInfo?.adjustedOrientation) {
				const origOrient =
					kind === "video"
						? videoRotationToExif(await probeVideoRotation(join(dir, original)))
						: orientInfo.originalOrientation
				transform = relativeTransform(origOrient, orientInfo.adjustedOrientation)
			}

			const transformChanged = prevTransforms.has(id) && prevTransforms.get(id) !== JSON.stringify(transform ?? null)
			if (transformChanged) {
				for (const f of readdirSync(previews)) rmSync(join(previews, f), { recursive: true, force: true })
			}

			const item: Item = {
				...m,
				id,
				kind,
				...(transform ? { transform } : {}),
				...(edit ? { edited: edit.signature } : {}),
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
				if (!existsSync(path(item.proxy))) await transcode(path(item.motion), path(item.proxy), transform)
			}
			for (const [rel, size] of [[item.thumb, 480], [item.view, 1600]] as const) {
				if (existsSync(path(rel))) continue
				if (kind === "video") await frame(path(item.original), path(rel), size, transform)
				else await sips(path(item.original), path(rel), size, transform)
			}
			items.push(item)
			if (++done % 20 === 0 || done === meta.length) console.log(`  ${done}/${meta.length}`)
		}
	})
)

items.sort((a, b) => a.date.localeCompare(b.date) || a.filename.localeCompare(b.filename))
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
let undoneFrames = 0
let warnedFrames = 0
const planFile = join(media, "..", "frames.json")
if (existsSync(planFile)) {
	const plan = await Bun.file(planFile).json()
	const pruneList = (items: { id: string }[]) => {
		const kept: { id: string }[] = []
		const removedNames: string[] = []
		for (const x of items) {
			if (ids.has(x.id)) kept.push(x)
			else removedNames.push(prevNames.get(x.id) ?? x.id)
		}
		unplaced += removedNames.length
		return { kept, removedNames }
	}
	const applyRemoval = (card: { items?: { id: string }[]; done?: boolean; removedMedia?: string[] }) => {
		const { kept, removedNames } = pruneList(card.items ?? [])
		card.items = kept
		if (!removedNames.length) return
		if (card.done) {
			delete card.done
			undoneFrames++
		}
		const merged = [...new Set([...(card.removedMedia ?? []), ...removedNames])]
		card.removedMedia = merged
		warnedFrames++
	}
	const unmarkDoneIfEdited = (card: { items?: { id: string }[]; done?: boolean }) => {
		if (!editedIds.size || !card.done) return
		if ((card.items ?? []).some(x => editedIds.has(x.id))) {
			delete card.done
			undoneFrames++
		}
	}
	for (const f of plan.frames) {
		applyRemoval(f)
		unmarkDoneIfEdited(f)
	}
	if (plan.burst) {
		if (Array.isArray(plan.burst.items)) plan.burst.items = pruneList(plan.burst.items).kept
		for (const key of ["frames", "closing"] as const) {
			if (!Array.isArray(plan.burst[key])) continue
			for (const card of plan.burst[key]) {
				applyRemoval(card)
				unmarkDoneIfEdited(card)
			}
			plan.burst[key] = plan.burst[key].filter((card: { items: unknown[] }) => card.items.length > 0)
		}
	}
	const excluded = plan.excluded.filter((id: string) => ids.has(id))
	if (unplaced || undoneFrames || warnedFrames || excluded.length !== plan.excluded.length) {
		plan.excluded = excluded
		await Bun.write(planFile, JSON.stringify(plan, null, "\t") + "\n")
	}
}
const added = items.filter(i => !before.has(i.id)).length
const removed = [...before].filter(id => !ids.has(id)).length
console.log(
	`Synced: ${added} added, ${removed} removed` +
		(editedIds.size ? `, ${editedIds.size} updated with edits` : "") +
		(unplaced ? `, ${unplaced} taken out of frames` : "") +
		(undoneFrames ? `, ${undoneFrames} frames marked undone` : "")
)
