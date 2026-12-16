// Read-only Apple Photos library reader + album membership updater for the Year Photo Picker.
// Reads ~/Pictures/Photos Library.photoslibrary/database/Photos.sqlite (never writes to SQLite)
// and serves existing JPEG derivatives so thousands of photos browse instantaneously.
// Album additions/removals go through PhotoKit (photos-album.swift), with JXA fallback for adds.
import { Database } from "bun:sqlite"
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { extname, join } from "node:path"
import type { MediaKind, YearPhotoItem, YearPhotosResponse } from "./src/lib/types"

const CORE_DATA_EPOCH = 978307200
const UUID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i
const PHOTOS_LIB = join(homedir(), "Pictures", "Photos Library.photoslibrary")
const PHOTOS_DB = join(PHOTOS_LIB, "database", "Photos.sqlite")

const HELPER_SRC = join(import.meta.dir, "photos-album.swift")
const HELPER_PLIST = join(import.meta.dir, "photos-album.plist")
const HELPER_CACHE = join(import.meta.dir, ".cache")
const PICKER_MEDIA_CACHE = join(HELPER_CACHE, "picker-media")
const HELPER_BIN = join(HELPER_CACHE, "photos-album")
const EXPORT_JXA = join(import.meta.dir, "export.js")

const isVideoExt = (name: string) => /\.(mov|mp4|m4v)$/i.test(name)
const isBrowserImageExt = (name: string) => /\.(jpe?g|png|webp|gif)$/i.test(name)

interface JoinTableInfo {
	table: string
	albumCol: string
	assetCol: string
}

// Core Data names the album-assets join table Z_<entity>ASSETS (e.g. Z_34ASSETS on macOS 27).
// Discover it dynamically so schema entity number shifts don't break queries.
const findAlbumJoinTable = (db: Database): JoinTableInfo | null => {
	const tables = db
		.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'Z_%ASSETS'")
		.all() as { name: string }[]
	for (const { name } of tables) {
		const cols = db.query(`PRAGMA table_info("${name}")`).all() as { name: string }[]
		const albumCol = cols.find(c => /^Z_\d+ALBUMS$/.test(c.name))?.name
		const assetCol = cols.find(c => /^Z_\d+ASSETS$/.test(c.name))?.name
		if (albumCol && assetCol) return { table: name, albumCol, assetCol }
	}
	return null
}

const classifyKind = (zKind: number, zKindSubtype: number, zPlaybackStyle: number): MediaKind => {
	if (zKind === 1) return "video"
	if (zKindSubtype === 2 || zPlaybackStyle === 3) return "live"
	return "photo"
}

export const readYearPhotos = (year: string, albumName: string): YearPhotosResponse => {
	if (!existsSync(PHOTOS_DB)) {
		throw new Error(`Apple Photos database not found at ${PHOTOS_DB}`)
	}

	const yearNum = Number(year)
	if (!Number.isInteger(yearNum) || yearNum < 1970 || yearNum > 2100) {
		throw new Error(`Invalid year: ${year}`)
	}

	const startSec = Math.floor(new Date(yearNum, 0, 1, 0, 0, 0).getTime() / 1000) - CORE_DATA_EPOCH
	const endSec = Math.floor(new Date(yearNum + 1, 0, 1, 0, 0, 0).getTime() / 1000) - CORE_DATA_EPOCH

	const db = new Database(PHOTOS_DB, { readonly: true })
	try {
		const joinInfo = findAlbumJoinTable(db)
		if (!joinInfo) throw new Error("Could not locate album join table in Photos.sqlite")

		const albumRow = db
			.query("SELECT Z_PK FROM ZGENERICALBUM WHERE ZTITLE = ? AND ZTRASHEDSTATE = 0 AND ZKIND = 2 LIMIT 1")
			.get(albumName) as { Z_PK: number } | null

		const albumAssetPks = new Set<number>()
		if (albumRow) {
			const rows = db
				.query(`SELECT "${joinInfo.assetCol}" AS pk FROM "${joinInfo.table}" WHERE "${joinInfo.albumCol}" = ?`)
				.all(albumRow.Z_PK) as { pk: number }[]
			for (const r of rows) albumAssetPks.add(r.pk)
		}

		const assetRows = db
			.query(
				`SELECT
					a.Z_PK,
					a.ZUUID,
					a.ZDATECREATED,
					a.ZWIDTH,
					a.ZHEIGHT,
					a.ZFAVORITE,
					a.ZKIND,
					a.ZKINDSUBTYPE,
					a.ZPLAYBACKSTYLE,
					a.ZDURATION,
					a.ZFILENAME,
					aa.ZORIGINALFILENAME
				FROM ZASSET a
				LEFT JOIN ZADDITIONALASSETATTRIBUTES aa ON aa.ZASSET = a.Z_PK
				WHERE a.ZTRASHEDSTATE = 0
					AND a.ZHIDDEN = 0
					AND a.ZVISIBILITYSTATE = 0
					AND a.ZDATECREATED >= ?
					AND a.ZDATECREATED < ?
				ORDER BY a.ZDATECREATED ASC, a.Z_PK ASC`
			)
			.all(startSec, endSec) as {
			Z_PK: number
			ZUUID: string
			ZDATECREATED: number
			ZWIDTH: number
			ZHEIGHT: number
			ZFAVORITE: number
			ZKIND: number
			ZKINDSUBTYPE: number
			ZPLAYBACKSTYLE: number
			ZDURATION: number | null
			ZFILENAME: string | null
			ZORIGINALFILENAME: string | null
		}[]

		const items: YearPhotoItem[] = assetRows.map(r => {
			const kind = classifyKind(r.ZKIND, r.ZKINDSUBTYPE, r.ZPLAYBACKSTYLE)
			const item: YearPhotoItem = {
				id: r.ZUUID,
				filename: r.ZORIGINALFILENAME || r.ZFILENAME || r.ZUUID,
				date: new Date((r.ZDATECREATED + CORE_DATA_EPOCH) * 1000).toISOString(),
				width: r.ZWIDTH || 0,
				height: r.ZHEIGHT || 0,
				favorite: r.ZFAVORITE === 1,
				kind,
				inAlbum: albumAssetPks.has(r.Z_PK)
			}
			if (kind === "video" && r.ZDURATION && r.ZDURATION > 0) {
				item.duration = Math.round(r.ZDURATION * 100) / 100
			}
			return item
		})

		return {
			year,
			albumName,
			albumFound: Boolean(albumRow),
			albumTotalCount: albumAssetPks.size,
			items
		}
	} finally {
		db.close()
	}
}

export const resolvePhotoImage = (uuidRaw: string, size: "thumb" | "view", mediaDir: string): string | null => {
	const uuid = uuidRaw.trim().toUpperCase()
	if (!UUID_RE.test(uuid)) return null
	const bucket = uuid[0]
	const derivSmall = join(PHOTOS_LIB, "resources", "derivatives", "masters", bucket, `${uuid}_4_5005_c.jpeg`)
	const derivLarge = join(PHOTOS_LIB, "resources", "derivatives", bucket, `${uuid}_1_105_c.jpeg`)
	const localThumb = join(mediaDir, "previews", uuid, "thumb.jpg")
	const localView = join(mediaDir, "previews", uuid, "view.jpg")

	const candidates =
		size === "thumb"
			? [derivSmall, derivLarge, localThumb, localView]
			: [derivLarge, localView, derivSmall, localThumb]

	for (const p of candidates) {
		if (existsSync(p)) return p
	}
	return null
}

const findLocalOriginal = (uuid: string, wantVideo: boolean): string | null => {
	const dir = join(PHOTOS_LIB, "originals", uuid[0])
	if (!existsSync(dir)) return null
	const matches = readdirSync(dir).filter(f => f.toUpperCase().startsWith(uuid))
	if (wantVideo) {
		const vid = matches.find(isVideoExt)
		return vid ? join(dir, vid) : null
	}
	const img = matches.find(f => !isVideoExt(f))
	return img ? join(dir, img) : null
}

const inflightFullImages = new Map<string, Promise<string | null>>()

// Returns a full-resolution browser-displayable image (preferring local original converted once to JPEG,
// falling back to high-res Photos derivative when the original is iCloud-only).
export const resolveFullPhotoImage = async (uuidRaw: string, mediaDir: string): Promise<string | null> => {
	const uuid = uuidRaw.trim().toUpperCase()
	if (!UUID_RE.test(uuid)) return null

	const localView = join(mediaDir, "previews", uuid, "view.jpg")
	if (existsSync(localView)) return localView

	const cached = join(PICKER_MEDIA_CACHE, `${uuid}.jpg`)
	if (existsSync(cached)) return cached

	const orig = findLocalOriginal(uuid, false)
	if (orig) {
		if (isBrowserImageExt(orig)) return orig
		let job = inflightFullImages.get(uuid)
		if (!job) {
			job = (async () => {
				mkdirSync(PICKER_MEDIA_CACHE, { recursive: true })
				const tmp = join(PICKER_MEDIA_CACHE, `${uuid}.tmp.jpg`)
				const proc = Bun.spawn(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "88", "-Z", "2400", orig, "--out", tmp], {
					stdout: "ignore",
					stderr: "ignore"
				})
				const code = await proc.exited
				if (code === 0 && existsSync(tmp)) {
					await Bun.write(cached, Bun.file(tmp))
					rmSync(tmp, { force: true })
					return cached
				}
				rmSync(tmp, { force: true })
				return resolvePhotoImage(uuid, "view", mediaDir)
			})().finally(() => inflightFullImages.delete(uuid))
			inflightFullImages.set(uuid, job)
		}
		return job
	}

	return resolvePhotoImage(uuid, "view", mediaDir)
}

const inflightVideos = new Map<string, Promise<string | null>>()

// Returns a browser-playable H.264 MP4 for a video or Live Photo motion clip.
// Reuses synced proxies first, then transcodes local originals (or exports from iCloud on demand) into .cache/picker-media/.
export const resolvePickerVideo = async (uuidRaw: string, mediaDir: string): Promise<string | null> => {
	const uuid = uuidRaw.trim().toUpperCase()
	if (!UUID_RE.test(uuid)) return null

	const syncedProxy = join(mediaDir, "previews", uuid, "motion.mp4")
	if (existsSync(syncedProxy)) return syncedProxy

	const cached = join(PICKER_MEDIA_CACHE, `${uuid}.mp4`)
	if (existsSync(cached)) return cached

	let job = inflightVideos.get(uuid)
	if (!job) {
		job = (async () => {
			mkdirSync(PICKER_MEDIA_CACHE, { recursive: true })
			let srcVideo = findLocalOriginal(uuid, true)
			let exportTmpDir: string | null = null

			if (!srcVideo) {
				exportTmpDir = join(PICKER_MEDIA_CACHE, `export-${uuid}`)
				mkdirSync(exportTmpDir, { recursive: true })
				const exp = Bun.spawn(
					["osascript", "-l", "JavaScript", EXPORT_JXA, "export", JSON.stringify([{ id: `${uuid}/L0/001`, dir: exportTmpDir }])],
					{ stdout: "ignore", stderr: "ignore" }
				)
				await exp.exited
				if (existsSync(exportTmpDir)) {
					const exported = readdirSync(exportTmpDir).find(isVideoExt)
					if (exported) srcVideo = join(exportTmpDir, exported)
				}
			}

			if (!srcVideo || !existsSync(srcVideo)) {
				if (exportTmpDir) rmSync(exportTmpDir, { recursive: true, force: true })
				return null
			}

			const tmpOut = join(PICKER_MEDIA_CACHE, `${uuid}.tmp.mp4`)
			const proc = Bun.spawn(
				[
					"ffmpeg", "-y", "-v", "error", "-i", srcVideo,
					"-vf", "scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
					"-c:v", "libx264", "-preset", "ultrafast", "-crf", "24",
					"-c:a", "aac", "-b:a", "128k",
					"-movflags", "+faststart",
					tmpOut
				],
				{ stdout: "ignore", stderr: "ignore" }
			)
			const code = await proc.exited
			if (exportTmpDir) rmSync(exportTmpDir, { recursive: true, force: true })
			if (code === 0 && existsSync(tmpOut)) {
				await Bun.write(cached, Bun.file(tmpOut))
				rmSync(tmpOut, { force: true })
				return cached
			}
			rmSync(tmpOut, { force: true })
			// If transcoding failed on an already-mp4 file, try serving it directly
			return extname(srcVideo).toLowerCase() === ".mp4" ? srcVideo : null
		})().finally(() => inflightVideos.delete(uuid))
		inflightVideos.set(uuid, job)
	}
	return job
}

let compilePromise: Promise<string> | null = null

const ensureHelperBinary = async (): Promise<string> => {
	const needsBuild =
		!existsSync(HELPER_BIN) ||
		statSync(HELPER_SRC).mtimeMs > statSync(HELPER_BIN).mtimeMs ||
		statSync(HELPER_PLIST).mtimeMs > statSync(HELPER_BIN).mtimeMs
	if (!needsBuild) return HELPER_BIN

	if (!compilePromise) {
		compilePromise = (async () => {
			mkdirSync(HELPER_CACHE, { recursive: true })
			const proc = Bun.spawn(
				[
					"swiftc",
					HELPER_SRC,
					"-o",
					HELPER_BIN,
					"-Xlinker",
					"-sectcreate",
					"-Xlinker",
					"__TEXT",
					"-Xlinker",
					"__info_plist",
					"-Xlinker",
					HELPER_PLIST
				],
				{ stdout: "pipe", stderr: "pipe" }
			)
			const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
			if (code !== 0) throw new Error(`Failed to compile photos-album helper: ${err.trim()}`)
			return HELPER_BIN
		})().finally(() => {
			compilePromise = null
		})
	}
	return compilePromise
}

// Serialize album mutations so rapid toggling never races PhotoKit or JXA.
let albumWriteQueue: Promise<unknown> = Promise.resolve()

export const updateAlbumMembership = (albumName: string, add: string[], remove: string[]) => {
	const cleanAdd = [...new Set(add.map(id => id.trim().toUpperCase()).filter(id => UUID_RE.test(id)))]
	const cleanRemove = [...new Set(remove.map(id => id.trim().toUpperCase()).filter(id => UUID_RE.test(id)))]
	if (!cleanAdd.length && !cleanRemove.length) {
		return Promise.resolve({ ok: true, added: 0, removed: 0 })
	}

	const task = async (): Promise<{ ok: boolean; added: number; removed: number; error?: string }> => {
		const bin = await ensureHelperBinary()
		const proc = Bun.spawn([bin, "update", albumName, cleanAdd.join(","), cleanRemove.join(",")], {
			stdout: "pipe",
			stderr: "pipe"
		})
		const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])

		try {
			const parsed = JSON.parse(out.trim()) as { ok: boolean; added?: number; removed?: number; error?: string; status?: string }
			if (parsed.ok) {
				return { ok: true, added: parsed.added ?? cleanAdd.length, removed: parsed.removed ?? cleanRemove.length }
			}
			// If PhotoKit permission was denied/restricted and this is an add-only request, fall back to Photos.app JXA.
			if (code === 3 && cleanRemove.length === 0 && cleanAdd.length > 0) {
				const jxa = Bun.spawn(["osascript", "-l", "JavaScript", EXPORT_JXA, "add", albumName, JSON.stringify(cleanAdd)], {
					stdout: "pipe",
					stderr: "pipe"
				})
				const [jxaErr, jxaCode] = await Promise.all([new Response(jxa.stderr).text(), jxa.exited])
				if (jxaCode === 0) return { ok: true, added: cleanAdd.length, removed: 0 }
				return { ok: false, added: 0, removed: 0, error: jxaErr.trim() || parsed.error || "Failed to add photos" }
			}
			return { ok: false, added: 0, removed: 0, error: parsed.error || err.trim() || "PhotoKit update failed" }
		} catch {
			return { ok: false, added: 0, removed: 0, error: err.trim() || out.trim() || `photos-album exited ${code}` }
		}
	}

	const result = albumWriteQueue.then(task, task)
	albumWriteQueue = result.catch(() => {})
	return result
}
