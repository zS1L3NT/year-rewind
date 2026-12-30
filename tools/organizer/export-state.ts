// Shared export metadata, timestamped output naming, and editor state fingerprinting.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { formatFullDate, toLocalDateKey } from "./src/lib/frameDates"
import { sourceStamp } from "./render-media"
import { RENDER_FPS, REWIND_TOTAL_DURATION } from "./src/lib/rewindTiming"
import type { LibraryItem } from "./src/lib/types"

export interface LastExportMeta {
	filename: string
	fileStamp: number[]
	quality: "preview" | "full"
	fingerprint: string
	exportedAt: number
}

const LAST_EXPORT_FILE = ".last-export.json"

const pad2 = (n: number) => String(n).padStart(2, "0")

export const formatExportFilename = (year: string, date = new Date()) =>
	`${year}_rewind_${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}.mp4`

export const formatLocalDateMeta = (iso: string | undefined, year: string) => {
	const key = toLocalDateKey(iso)
	if (!key) return { date: year, capturedAt: `${year}-06-15` }
	return {
		date: formatFullDate(key, year),
		capturedAt: key
	}
}

interface Stream {
	codec_type: string
	width?: number
	height?: number
	nb_frames?: string
	avg_frame_rate?: string
	duration?: string
}

export const PREVIEW_RENDER_FPS = 30

export const verifyRender = ({ streams }: { streams: Stream[] }, fps = RENDER_FPS) => {
	const video = streams.find(s => s.codec_type === "video")
	const audio = streams.find(s => s.codec_type === "audio")
	const expected = Math.ceil(REWIND_TOTAL_DURATION * fps)
	const [num, den] = (video?.avg_frame_rate ?? "").split("/").map(Number)
	const validDuration = (stream?: Stream) => Math.abs(Number(stream?.duration) - REWIND_TOTAL_DURATION) <= 1 / fps
	if (video?.width !== 1080 || video.height !== 1920 || num / den !== fps ||
		Number(video.nb_frames) !== expected || !validDuration(video) || !validDuration(audio)) {
		throw new Error(`Expected 1080×1920, ${expected} frames at ${fps} fps with synchronized audio. Got ${JSON.stringify(streams)}`)
	}
}

// Hashes all inputs that determine the rendered rewind (plan, library, avatar, composition, audio, and export code).
export const computeEditorFingerprint = (
	projectDir: string,
	snapshot?: { framesBytes?: Uint8Array; libraryBytes?: Uint8Array }
) => {
	const hash = createHash("sha256")
	const organizerDir = import.meta.dir
	const libraryBytes = snapshot?.libraryBytes ?? readFileSync(join(projectDir, "media", "library.json"))
	const { items } = JSON.parse(new TextDecoder().decode(libraryBytes)) as { items: LibraryItem[] }
	for (const item of items) {
		for (const rel of new Set([item.original, item.motion])) {
			if (!rel) continue
			const path = join(projectDir, "media", rel)
			hash.update(JSON.stringify([rel, existsSync(path) ? sourceStamp(path) : null]))
		}
	}
	const add = (key: string, path: string, override?: Uint8Array) => {
		hash.update(key)
		hash.update("\0")
		if (override) hash.update(override)
		else if (existsSync(path)) hash.update(readFileSync(path))
		hash.update("\0")
	}
	add("frames.json", join(projectDir, "frames.json"), snapshot?.framesBytes)
	add("media/library.json", join(projectDir, "media", "library.json"), libraryBytes)
	for (const rel of ["assets/avatar.jpg", "assets/audio.mp3", "index.html", "spectrum_6band.js", "hyperframes.json"]) {
		add(rel, join(projectDir, rel))
	}
	for (const rel of [
		"export-video.ts", "export-state.ts", "manifest.ts", "preview-media.ts", "render-media.ts", "color.ts", "orientation.ts", "interpolate.py",
		"src/lib/intro.ts", "src/lib/frameDates.ts", "src/lib/utils.ts", "src/lib/rewindTiming.ts", "src/lib/burst.ts", "src/lib/layouts.ts"
	]) {
		add(rel, join(organizerDir, rel))
	}
	return hash.digest("hex")
}

export const readLastExport = (outDir: string): LastExportMeta | null => {
	const metaPath = join(outDir, LAST_EXPORT_FILE)
	if (!existsSync(metaPath)) return null
	try {
		const data = JSON.parse(readFileSync(metaPath, "utf8")) as Partial<LastExportMeta>
		if (
			typeof data.filename === "string" &&
			Array.isArray(data.fileStamp) &&
			(data.quality === "preview" || data.quality === "full") &&
			typeof data.fingerprint === "string" &&
			typeof data.exportedAt === "number"
		) {
			return data as LastExportMeta
		}
		return null
	} catch {
		return null
	}
}

export const writeLastExport = (outDir: string, meta: LastExportMeta) => {
	mkdirSync(outDir, { recursive: true })
	const tmp = join(outDir, `${LAST_EXPORT_FILE}.${process.pid}.tmp`)
	writeFileSync(tmp, JSON.stringify(meta, null, "\t") + "\n")
	renameSync(tmp, join(outDir, LAST_EXPORT_FILE))
}

export const isCurrentExport = (project: string, outDir: string, meta: LastExportMeta) => {
	const file = join(outDir, meta.filename)
	return existsSync(file) && JSON.stringify(sourceStamp(file)) === JSON.stringify(meta.fileStamp) &&
		meta.fingerprint === computeEditorFingerprint(project)
}
