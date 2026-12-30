// Shared on-demand preview media generators (160px micro thumbs, 720px preview stills, and 720p fast-seek proxy videos).
// Derived from media/previews/<id>/{thumb.jpg,view.jpg,motion.mp4} and cached beside them inside gitignored media/previews/.
import { existsSync, renameSync, statSync, unlinkSync } from "node:fs"
import { join, normalize } from "node:path"

const imgPending = new Map<string, Promise<string | null>>()
const imgQueue: (() => void)[] = []
let imgActive = 0

const ensureScaledImage = (
	mediaDir: string,
	rel: string,
	sourceRel: string,
	size: number,
	quality: number
): Promise<string | null> => {
	const path = normalize(join(mediaDir, rel))
	if (!path.startsWith(mediaDir)) return Promise.resolve(null)
	if (existsSync(path)) return Promise.resolve(path)
	const srcPath = normalize(join(mediaDir, sourceRel))
	if (!srcPath.startsWith(mediaDir) || !existsSync(srcPath)) return Promise.resolve(null)
	const existing = imgPending.get(path)
	if (existing) return existing
	const job = (async () => {
		if (imgActive >= 8) await new Promise<void>(resolve => imgQueue.push(resolve))
		imgActive++
		const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp.jpg`
		try {
			const proc = Bun.spawn(
				["sips", "-Z", String(size), "-s", "format", "jpeg", "-s", "formatOptions", String(quality), srcPath, "--out", tmp],
				{ stdout: "ignore", stderr: "ignore" }
			)
			if ((await proc.exited) === 0 && existsSync(tmp) && statSync(tmp).size > 0) {
				renameSync(tmp, path)
				return path
			}
			return srcPath
		} finally {
			if (existsSync(tmp)) unlinkSync(tmp)
			imgActive--
			imgQueue.shift()?.()
			imgPending.delete(path)
		}
	})()
	imgPending.set(path, job)
	return job
}

export const ensureMicroThumb = (mediaDir: string, rel: string) =>
	ensureScaledImage(mediaDir, rel, rel.replace(/\/micro\.jpg$/, "/thumb.jpg"), 160, 72)

export const ensurePreview720Image = (mediaDir: string, rel: string) => {
	const viewRel = rel.replace(/\/preview720\.jpg$/, "/view.jpg")
	const thumbRel = rel.replace(/\/preview720\.jpg$/, "/thumb.jpg")
	const sourceRel = existsSync(normalize(join(mediaDir, viewRel))) ? viewRel : thumbRel
	return ensureScaledImage(mediaDir, rel, sourceRel, 720, 82)
}

const videoPending = new Map<string, Promise<string | null>>()
const videoQueue: (() => void)[] = []
let videoActive = 0

export const ensurePreviewVideo = (mediaDir: string, rel: string): Promise<string | null> => {
	const path = normalize(join(mediaDir, rel))
	if (!path.startsWith(mediaDir)) return Promise.resolve(null)
	if (existsSync(path)) return Promise.resolve(path)
	const proxyPath = path.replace(/\/preview720\.mp4$/, "/motion.mp4")
	if (!existsSync(proxyPath)) return Promise.resolve(null)
	const existing = videoPending.get(path)
	if (existing) return existing
	const job = (async () => {
		if (videoActive >= 4) await new Promise<void>(resolve => videoQueue.push(resolve))
		videoActive++
		const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp.mp4`
		try {
			const proc = Bun.spawn(
				[
					"ffmpeg", "-y", "-v", "error", "-i", proxyPath,
					"-vf", "scale=720:720:force_original_aspect_ratio=decrease:force_divisible_by=2",
					"-fps_mode", "passthrough", "-an",
					"-g", "8", "-keyint_min", "8", "-sc_threshold", "0",
					"-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p",
					"-movflags", "+faststart", tmp
				],
				{ stdout: "ignore", stderr: "ignore" }
			)
			if ((await proc.exited) === 0 && existsSync(tmp) && statSync(tmp).size > 0) {
				renameSync(tmp, path)
				return path
			}
			return proxyPath
		} finally {
			if (existsSync(tmp)) unlinkSync(tmp)
			videoActive--
			videoQueue.shift()?.()
			videoPending.delete(path)
		}
	})()
	videoPending.set(path, job)
	return job
}

/** Ensures all referenced micro.jpg, preview720.jpg, and preview720.mp4 preview assets exist on disk before a Fast Preview MP4 render. */
export const ensureManifestPreviewMedia = async (mediaDir: string, manifestData: unknown) => {
	const micros = new Set<string>()
	const stills720 = new Set<string>()
	const videos720 = new Set<string>()
	const walk = (node: unknown) => {
		if (typeof node === "string") {
			if (node.startsWith("media/") && node.endsWith("/micro.jpg")) micros.add(node.slice(6))
			else if (node.startsWith("media/") && node.endsWith("/preview720.jpg")) stills720.add(node.slice(6))
			else if (node.startsWith("media/") && node.endsWith("/preview720.mp4")) videos720.add(node.slice(6))
			return
		}
		if (Array.isArray(node)) {
			for (const item of node) walk(item)
		} else if (node && typeof node === "object") {
			for (const val of Object.values(node)) walk(val)
		}
	}
	walk(manifestData)
	await Promise.all([
		...[...micros].map(rel => ensureMicroThumb(mediaDir, rel)),
		...[...stills720].map(rel => ensurePreview720Image(mediaDir, rel)),
		...[...videos720].map(rel => ensurePreviewVideo(mediaDir, rel))
	])
}
