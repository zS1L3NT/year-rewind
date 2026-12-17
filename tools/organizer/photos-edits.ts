// Reads Apple Photos adjustment state and exports rendered edited files (preserving Live Photo motion).
import { Database } from "bun:sqlite"
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { basename, extname, join } from "node:path"
import { ffmpegTransformFilter } from "./orientation"
import type { MediaKind, MediaTransform } from "./src/lib/types"

const PHOTOS_LIB = join(homedir(), "Pictures", "Photos Library.photoslibrary")
const PHOTOS_DB = join(PHOTOS_LIB, "database", "Photos.sqlite")

const isVideoExt = (name: string) => /\.(mov|mp4|m4v)$/i.test(name)
const isImageExt = (name: string) => /\.(heic|heif|jpe?g|png|webp|tif|tiff)$/i.test(name)

export interface PhotosEditInfo {
	/** Stable signature of the current Apple Photos adjustments (changes whenever edits are added, modified, or reverted) */
	signature: string
	directory: string | null
	kind: MediaKind
}

const classifyKind = (zKind: number, zKindSubtype: number, zPlaybackStyle: number): MediaKind => {
	if (zKind === 1) return "video"
	if (zKindSubtype === 2 || zPlaybackStyle === 3) return "live"
	return "photo"
}

const runCmd = async (cmd: string[]) => {
	const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" })
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
	if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err.trim()}`)
	return out
}

// Batch-read active adjustment signatures from Apple Photos for a set of UUIDs.
// Unadjusted items (ZADJUSTMENTSSTATE = 0) are omitted from the returned map.
export const readPhotosEdits = (uuids: string[]): Map<string, PhotosEditInfo> => {
	const result = new Map<string, PhotosEditInfo>()
	if (!uuids.length || !existsSync(PHOTOS_DB)) return result

	const db = new Database(PHOTOS_DB, { readonly: true })
	try {
		const placeholders = uuids.map(() => "?").join(",")
		const rows = db
			.query(
				`SELECT a.ZUUID, a.ZDIRECTORY, a.ZADJUSTMENTSSTATE, a.ZADJUSTMENTTIMESTAMP,
					a.ZKIND, a.ZKINDSUBTYPE, a.ZPLAYBACKSTYLE, aa.ZADJUSTEDSTABLEHASH
				FROM ZASSET a
				LEFT JOIN ZADDITIONALASSETATTRIBUTES aa ON aa.ZASSET = a.Z_PK
				WHERE a.ZUUID IN (${placeholders}) AND a.ZADJUSTMENTSSTATE != 0`
			)
			.all(...uuids) as {
			ZUUID: string
			ZDIRECTORY: string | null
			ZADJUSTMENTSSTATE: number
			ZADJUSTMENTTIMESTAMP: number | null
			ZKIND: number
			ZKINDSUBTYPE: number
			ZPLAYBACKSTYLE: number
			ZADJUSTEDSTABLEHASH: string | null
		}[]

		for (const r of rows) {
			const ts = r.ZADJUSTMENTTIMESTAMP != null ? Math.round(r.ZADJUSTMENTTIMESTAMP * 1000) : 0
			const signature = r.ZADJUSTEDSTABLEHASH ? `${r.ZADJUSTEDSTABLEHASH}:${ts}` : `${r.ZADJUSTMENTSSTATE}:${ts}`
			result.set(r.ZUUID, {
				signature,
				directory: r.ZDIRECTORY,
				kind: classifyKind(r.ZKIND, r.ZKINDSUBTYPE, r.ZPLAYBACKSTYLE)
			})
		}
	} finally {
		db.close()
	}
	return result
}

// Locate Apple Photos' pre-rendered edited still (_1_201_a.*) and Live Photo motion (_2_100_a.*) on disk.
export const findRenderedFiles = (uuid: string, directory?: string | null): { image: string | null; motion: string | null } => {
	const bucket = directory || uuid[0]
	const dir = join(PHOTOS_LIB, "resources", "renders", bucket)
	if (!existsSync(dir)) return { image: null, motion: null }
	const prefix = uuid.toUpperCase()
	const files = readdirSync(dir)
	let image: string | null = null
	let motion: string | null = null
	for (const f of files) {
		const upper = f.toUpperCase()
		if (!upper.startsWith(prefix)) continue
		if (upper.includes("_1_201_A.") && isImageExt(f)) image = join(dir, f)
		else if (upper.includes("_2_100_A.") && isVideoExt(f)) motion = join(dir, f)
	}
	return { image, motion }
}

// Locate Apple Photos' edited JPEG thumbnail derivative (_1_102_a.jpeg) on disk.
export const findAdjustedDerivative = (uuid: string, directory?: string | null): string | null => {
	const bucket = directory || uuid[0]
	const p = join(PHOTOS_LIB, "resources", "derivatives", bucket, `${uuid.toUpperCase()}_1_102_a.jpeg`)
	return existsSync(p) ? p : null
}

// Export an edited asset into destDir with its Apple Photos adjustments baked in.
// For videos, Photos JXA renders the edited/trimmed movie.
// For photos and Live Photos, we prefer Photos' full-size renders (_1_201_a.* and _2_100_a.mov),
// triggering a JXA edited export if they aren't materialized locally yet, and preserving the original
// Live Photo motion clip as a fallback if Photos only materialized the edited still.
export const exportEditedAsset = async (opts: {
	id: string
	fullId: string
	filename: string
	destDir: string
	edit: PhotosEditInfo
	orientTransform?: MediaTransform
	exportScript: string
}): Promise<void> => {
	const { id, fullId, filename, destDir, edit, orientTransform, exportScript } = opts
	mkdirSync(destDir, { recursive: true })

	if (edit.kind === "video") {
		await runCmd(["osascript", "-l", "JavaScript", exportScript, "exportEdited", JSON.stringify([{ id: fullId, dir: destDir }])])
		return
	}

	const stem = basename(filename, extname(filename))
	let renders = findRenderedFiles(id, edit.directory)
	let tmpEdited: string | null = null

	try {
		if (!renders.image) {
			tmpEdited = `${destDir}.edited-tmp`
			rmSync(tmpEdited, { recursive: true, force: true })
			mkdirSync(tmpEdited, { recursive: true })
			await runCmd(["osascript", "-l", "JavaScript", exportScript, "exportEdited", JSON.stringify([{ id: fullId, dir: tmpEdited }])])
			renders = findRenderedFiles(id, edit.directory)
		}

		let srcImage = renders.image
		if (!srcImage && tmpEdited && existsSync(tmpEdited)) {
			const fallback = readdirSync(tmpEdited).find(isImageExt)
			if (fallback) srcImage = join(tmpEdited, fallback)
		}
		if (!srcImage) throw new Error(`No rendered edited image found for ${filename} (${id})`)
		copyFileSync(srcImage, join(destDir, `${stem}${extname(srcImage).toLowerCase()}`))

		if (edit.kind === "live") {
			if (renders.motion) {
				copyFileSync(renders.motion, join(destDir, `${stem}${extname(renders.motion).toLowerCase()}`))
			} else {
				const tmpOrig = `${destDir}.orig-tmp`
				rmSync(tmpOrig, { recursive: true, force: true })
				mkdirSync(tmpOrig, { recursive: true })
				try {
					await runCmd(["osascript", "-l", "JavaScript", exportScript, "export", JSON.stringify([{ id: fullId, dir: tmpOrig }])])
					const origMov = readdirSync(tmpOrig).find(isVideoExt)
					if (origMov) {
						const srcMov = join(tmpOrig, origMov)
						const dstMov = join(destDir, `${stem}${extname(origMov).toLowerCase()}`)
						const vf = ffmpegTransformFilter(orientTransform)
						if (vf) {
							await runCmd(["ffmpeg", "-y", "-v", "error", "-i", srcMov, "-vf", vf, "-c:v", "libx264", "-crf", "16", "-c:a", "copy", dstMov])
						} else {
							copyFileSync(srcMov, dstMov)
						}
					}
				} finally {
					rmSync(tmpOrig, { recursive: true, force: true })
				}
			}
		}
	} finally {
		if (tmpEdited) rmSync(tmpEdited, { recursive: true, force: true })
	}
}
