// Shared export metadata, timestamped output naming, and editor state fingerprinting.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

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

// Hashes all editor-owned inputs that determine the rendered rewind (frames, library, custom avatar).
export const computeEditorFingerprint = (projectDir: string) => {
	const hash = createHash("sha256")
	const inputs = [
		join(projectDir, "frames.json"),
		join(projectDir, "media", "library.json"),
		join(projectDir, "assets", "avatar.jpg")
	]
	for (const file of inputs) {
		hash.update(file)
		hash.update("\0")
		if (existsSync(file)) {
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
