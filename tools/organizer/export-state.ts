// Shared export metadata, timestamped output naming, and editor state fingerprinting.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { LibraryItem } from "./src/lib/types"

export interface LastExportMeta {
	filename: string
	quality: "preview" | "full"
	fingerprint: string
	exportedAt: number
}

const LAST_EXPORT_FILE = ".last-export.json"

const pad2 = (n: number) => String(n).padStart(2, "0")

export const formatExportFilename = (year: string, date = new Date()) =>
	`${year}_rewind_${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}.mp4`

export const formatLocalDateMeta = (iso: string | undefined, year: string) => {
	if (!iso) return { date: year, capturedAt: `${year}-06-15` }
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return { date: year, capturedAt: `${year}-06-15` }
	return {
		date: d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
		capturedAt: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
	}
}

// Content/config-aware cache path for interpolated preview clips so re-imports, transforms, or script updates never reuse stale files.
export const interpPreviewCacheRel = (item: LibraryItem, mediaDir: string, start: number, end: number, frames: number) => {
	const hash = createHash("sha256")
	const srcPath = item.proxy ? join(mediaDir, item.proxy) : ""
	if (srcPath && existsSync(srcPath)) {
		const st = statSync(srcPath)
		hash.update(`${st.size}:${Math.trunc(st.mtimeMs)}`)
	}
	hash.update("\0")
	hash.update(JSON.stringify(item.transform ?? null))
	hash.update("\0")
	hash.update(JSON.stringify(item.frameTimes ?? item.fps ?? null))
	hash.update("\0")
	const scriptPath = join(import.meta.dir, "interpolate.py")
	if (existsSync(scriptPath)) hash.update(readFileSync(scriptPath))
	const tag = hash.digest("hex").slice(0, 10)
	return `previews/${item.id}/interp-${start}-${end}-${frames}-${tag}.mp4`
}

// Hashes all inputs that determine the rendered rewind (plan, library, avatar, composition, audio, and export code).
export const computeEditorFingerprint = (
	projectDir: string,
	snapshot?: { framesBytes?: Uint8Array; libraryBytes?: Uint8Array }
) => {
	const hash = createHash("sha256")
	const organizerDir = import.meta.dir
	const inputs: [string, string, Uint8Array | undefined][] = [
		["frames.json", join(projectDir, "frames.json"), snapshot?.framesBytes],
		["media/library.json", join(projectDir, "media", "library.json"), snapshot?.libraryBytes],
		["assets/avatar.jpg", join(projectDir, "assets", "avatar.jpg"), undefined],
		["assets/audio.mp3", join(projectDir, "assets", "audio.mp3"), undefined],
		["index.html", join(projectDir, "index.html"), undefined],
		["spectrum_6band.js", join(projectDir, "spectrum_6band.js"), undefined],
		["tools/export-video.ts", join(organizerDir, "export-video.ts"), undefined],
		["tools/orientation.ts", join(organizerDir, "orientation.ts"), undefined],
		["tools/interpolate.py", join(organizerDir, "interpolate.py"), undefined],
		["tools/rewindTiming.ts", join(organizerDir, "src", "lib", "rewindTiming.ts"), undefined],
		["tools/burst.ts", join(organizerDir, "src", "lib", "burst.ts"), undefined],
		["tools/layouts.ts", join(organizerDir, "src", "lib", "layouts.ts"), undefined]
	]
	for (const [key, file, override] of inputs) {
		hash.update(key)
		hash.update("\0")
		if (override) {
			hash.update(override)
		} else if (existsSync(file)) {
			hash.update(readFileSync(file))
		}
		hash.update("\0")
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
	writeFileSync(join(outDir, LAST_EXPORT_FILE), JSON.stringify(meta, null, "\t") + "\n")
}
