import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join } from "node:path"
import { planVideoSdrFilter, sipsSrgbArgs } from "./color"
import { ffmpegTransformFilter, sipsTransformArgs } from "./orientation"
import { frameTimesIn, RENDER_FPS } from "./src/lib/rewindTiming"
import type { LibraryItem } from "./src/lib/types"

const recipe = createHash("sha256")
for (const file of ["render-media.ts", "color.ts", "orientation.ts", "interpolate.py", "src/lib/rewindTiming.ts"]) {
	recipe.update(readFileSync(join(import.meta.dir, file)))
}
const revision = recipe.digest("hex")

export const sourceStamp = (path: string) => {
	const stat = statSync(path)
	return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]
}

const run = async (args: string[]) => {
	const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" })
	const [code, stdout, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
	if (code !== 0) throw new Error(`${args[0]} failed (${code}): ${stderr.trim().slice(-400)}`)
	return stdout.trim()
}

// Pad the last decoded image before fps conversion. Its original packet duration is unrelated to the beat.
export const beatFilter = (images: number, frames: number) =>
	`settb=AVTB,setpts=N*${frames}/(${images}*${RENDER_FPS}*TB),tpad=stop_mode=clone:stop_duration=1,fps=${RENDER_FPS},trim=end_frame=${frames}`

export const createRenderMedia = (project: string) => {
	const dir = join(project, "assets", "compiled")
	const pending = new Map<string, Promise<string>>()
	const queue: (() => void)[] = []
	const concurrency = Math.min(6, availableParallelism())
	let active = 0

	// Watch Rewind and Full Quality consume the same immutable files, even during another export.
	const prepare = (item: LibraryItem, rel: string, params: number[], ext: string, encode: (input: string, output: string) => Promise<void>) => {
		const input = join(project, "media", rel)
		const key = JSON.stringify([revision, rel, sourceStamp(input), item.transform, item.frameTimes, item.fps, params])
		const name = createHash("sha256").update(key).digest("hex").slice(0, 32) + ext
		const path = join(dir, name)
		const src = `assets/compiled/${name}`
		if (existsSync(path)) return Promise.resolve(src)
		const existing = pending.get(path)
		if (existing) return existing
		const job = (async () => {
			if (active >= concurrency) await new Promise<void>(resolve => queue.push(resolve))
			active++
			const tmp = join(dir, randomUUID() + ext)
			try {
				mkdirSync(dir, { recursive: true })
				await encode(input, tmp)
				if (!statSync(tmp).size) throw new Error("Empty output")
				renameSync(tmp, path)
				return src
			} catch (error) {
				throw new Error(`${item.filename}: ${error}`)
			} finally {
				active--
				queue.shift()?.()
				pending.delete(path)
				rmSync(tmp, { force: true })
			}
		})()
		pending.set(path, job)
		return job
	}

	const still = (item: LibraryItem, size: number, time?: number) => {
		if (time === undefined && item.kind !== "video") {
			return prepare(item, item.original, [size], ".jpg", async (input, output) => {
				await run(["sips", "-Z", String(size), "-s", "format", "jpeg", "-s", "formatOptions", "92", ...sipsSrgbArgs(), ...sipsTransformArgs(item.transform), input, "--out", output])
			})
		}
		if (!item.motion) throw new Error(`Missing motion for ${item.filename}`)
		// Browser seeking displays the frame containing t. ffmpeg -ss alone picks the following frame.
		const t = Math.max(0, time ?? 0)
		const pts = item.frameTimes?.findLast(v => v <= t) ?? (item.fps ? Math.floor(t * item.fps) / item.fps : t)
		const seek = Math.max(0, pts - 0.0005)
		return prepare(item, item.motion, [size, seek], ".jpg", async (input, output) => {
			const color = await planVideoSdrFilter(input)
			const vf = [color.vf, ffmpegTransformFilter(item.transform), `scale=${size}:${size}:force_original_aspect_ratio=decrease`].filter(Boolean).join(",")
			await run(["ffmpeg", "-v", "error", ...color.inputArgs, "-ss", String(seek), "-i", input, "-frames:v", "1", "-vf", vf, "-q:v", "2", output])
		})
	}

	const clip = (item: LibraryItem, start: number, end: number, frames: number, interpolate: boolean) => {
		if (!item.motion) throw new Error(`Missing motion for ${item.filename}`)
		const times = frameTimesIn(item, start, end)
		if (!times.length || !Number.isInteger(frames) || frames < 1) throw new Error(`Invalid trim or beat for ${item.filename}`)
		return prepare(item, item.motion, [start, end, frames, Number(interpolate)], ".mp4", async (input, output) => {
			const orient = ffmpegTransformFilter(item.transform)
			if (interpolate) {
				await run(["uv", "run", "-q", "--script", join(import.meta.dir, "interpolate.py"), input, String(start), String(end), String(frames), JSON.stringify(times), output, ...(orient ? ["--vf", orient] : [])])
			} else {
				const color = await planVideoSdrFilter(input)
				const vf = [`trim=end=${end}`, color.vf, orient, "scale='min(1920,iw)':-2", beatFilter(times.length, frames)].filter(Boolean).join(",")
				await run(["ffmpeg", "-v", "error", ...color.inputArgs, "-copyts", "-ss", String(start), "-i", input, "-vf", vf,
					"-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", ...color.outputArgs, "-an", output])
			}
			const count = await run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=nb_frames", "-of", "csv=p=0", output])
			if (Number(count) !== frames) throw new Error(`Expected ${frames} frames, got ${count}`)
		})
	}
	return { still, clip }
}
