// Reads non-destructive orientation edits (rotations/flips) from Apple Photos so imports and renders
// match how Photos displays each item, without pulling in crops, filters, or trims.
import { Database } from "bun:sqlite"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { inflateRawSync, inflateSync } from "node:zlib"
import type { MediaTransform } from "./src/lib/types"

const PHOTOS_LIB = join(homedir(), "Pictures", "Photos Library.photoslibrary")
const PHOTOS_DB = join(PHOTOS_LIB, "database", "Photos.sqlite")

// 2x2 signed permutation matrices for EXIF orientations 1..8 (mapping raw pixel coords -> display coords).
type Mat2 = readonly [number, number, number, number]

const EXIF_MAT: Record<number, Mat2> = {
	1: [1, 0, 0, 1], // identity
	2: [-1, 0, 0, 1], // flip horizontal
	3: [-1, 0, 0, -1], // rotate 180
	4: [1, 0, 0, -1], // flip vertical
	5: [0, 1, 1, 0], // transpose (flip horizontal + rotate 270 CW)
	6: [0, -1, 1, 0], // rotate 90 CW
	7: [0, -1, -1, 0], // transverse (flip horizontal + rotate 90 CW)
	8: [0, 1, -1, 0] // rotate 270 CW (90 CCW)
}

const mul = (a: Mat2, b: Mat2): Mat2 => [
	a[0] * b[0] + a[1] * b[2],
	a[0] * b[1] + a[1] * b[3],
	a[2] * b[0] + a[3] * b[2],
	a[2] * b[1] + a[3] * b[3]
]

// Orthogonal matrices: inverse is transpose.
const inv = (m: Mat2): Mat2 => [m[0], m[2], m[1], m[3]]

const eq = (a: Mat2, b: Mat2) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]

// Relative transform from origOrientation -> targetOrientation, expressed as (optional hflip, then CW rotation).
export const relativeTransform = (origOrientation: number, targetOrientation: number): MediaTransform | undefined => {
	const orig = EXIF_MAT[origOrientation]
	const target = EXIF_MAT[targetOrientation]
	if (!orig || !target || origOrientation === targetOrientation) return undefined

	const delta = mul(target, inv(orig))
	if (eq(delta, EXIF_MAT[1])) return undefined
	if (eq(delta, EXIF_MAT[2])) return { flip: "h" }
	if (eq(delta, EXIF_MAT[3])) return { rotate: 180 }
	if (eq(delta, EXIF_MAT[4])) return { flip: "h", rotate: 180 }
	if (eq(delta, EXIF_MAT[5])) return { flip: "h", rotate: 270 }
	if (eq(delta, EXIF_MAT[6])) return { rotate: 90 }
	if (eq(delta, EXIF_MAT[7])) return { flip: "h", rotate: 90 }
	if (eq(delta, EXIF_MAT[8])) return { rotate: 270 }
	return undefined
}

// Convert QuickTime video display-matrix rotation (degrees CCW from ffprobe) to EXIF orientation.
export const videoRotationToExif = (rotationDeg: number): number => {
	const norm = ((Math.round(rotationDeg) % 360) + 360) % 360
	if (norm === 270) return 6 // -90 in QuickTime = 90 CW
	if (norm === 180) return 3
	if (norm === 90) return 8 // +90 in QuickTime = 90 CCW
	return 1
}

const readAdjustmentOrientation = (uuid: string, directory?: string | null): number | null => {
	const bucket = directory || uuid[0]
	const plistPath = join(PHOTOS_LIB, "resources", "renders", bucket, `${uuid}.plist`)
	if (!existsSync(plistPath)) return null

	let text: string
	const raw = readFileSync(plistPath)
	if (raw.subarray(0, 6).toString("ascii") === "bplist") {
		const res = Bun.spawnSync(["plutil", "-convert", "xml1", "-o", "-", plistPath])
		if (res.exitCode !== 0) return null
		text = res.stdout.toString("utf8")
	} else {
		text = raw.toString("utf8")
	}

	const match = text.match(/<key>adjustmentData<\/key>\s*<data>([\s\S]*?)<\/data>/)
	if (!match) return null

	const buf = Buffer.from(match[1].replace(/\s+/g, ""), "base64")
	let jsonStr: string
	try {
		jsonStr = inflateRawSync(buf).toString("utf8")
	} catch {
		try {
			jsonStr = inflateSync(buf).toString("utf8")
		} catch {
			return null
		}
	}

	try {
		const data = JSON.parse(jsonStr) as { metadata?: { orientation?: number } }
		const orient = data.metadata?.orientation
		return typeof orient === "number" && orient >= 1 && orient <= 8 ? orient : null
	} catch {
		return null
	}
}

export interface PhotosOrientationInfo {
	originalOrientation: number
	adjustedOrientation: number | null
}

// Batch-read original and adjusted orientations from Apple Photos for a set of UUIDs.
export const readPhotosOrientations = (uuids: string[]): Map<string, PhotosOrientationInfo> => {
	const result = new Map<string, PhotosOrientationInfo>()
	if (!uuids.length || !existsSync(PHOTOS_DB)) return result

	const db = new Database(PHOTOS_DB, { readonly: true })
	try {
		const placeholders = uuids.map(() => "?").join(",")
		const rows = db
			.query(
				`SELECT a.ZUUID, a.ZDIRECTORY, a.ZADJUSTMENTSSTATE, aa.ZORIGINALORIENTATION
				FROM ZASSET a
				LEFT JOIN ZADDITIONALASSETATTRIBUTES aa ON aa.ZASSET = a.Z_PK
				WHERE a.ZUUID IN (${placeholders})`
			)
			.all(...uuids) as {
			ZUUID: string
			ZDIRECTORY: string | null
			ZADJUSTMENTSSTATE: number
			ZORIGINALORIENTATION: number | null
		}[]

		for (const r of rows) {
			if (!r.ZADJUSTMENTSSTATE) continue
			const adjustedOrientation = readAdjustmentOrientation(r.ZUUID, r.ZDIRECTORY)
			if (!adjustedOrientation) continue
			result.set(r.ZUUID, {
				originalOrientation: r.ZORIGINALORIENTATION || 1,
				adjustedOrientation
			})
		}
	} finally {
		db.close()
	}
	return result
}

// sips arguments to apply a MediaTransform (flip horizontal first, then rotate CW).
export const sipsTransformArgs = (transform?: MediaTransform): string[] => {
	if (!transform) return []
	const args: string[] = []
	if (transform.flip === "h") args.push("-f", "horizontal")
	if (transform.rotate) args.push("-r", String(transform.rotate))
	return args
}

// ffmpeg video filter string to apply a MediaTransform (empty string when none).
export const ffmpegTransformFilter = (transform?: MediaTransform): string => {
	if (!transform) return ""
	const filters: string[] = []
	if (transform.flip === "h") filters.push("hflip")
	if (transform.rotate === 90) filters.push("transpose=1")
	else if (transform.rotate === 180) filters.push("hflip", "vflip")
	else if (transform.rotate === 270) filters.push("transpose=2")
	// Simplify hflip,hflip,vflip -> vflip
	if (filters.length === 3 && filters[0] === "hflip" && filters[1] === "hflip" && filters[2] === "vflip") {
		return "vflip"
	}
	return filters.join(",")
}
