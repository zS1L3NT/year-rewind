// Read-only Apple Photos library reader + album membership updater for the Year Photo Picker.
// Reads ~/Pictures/Photos Library.photoslibrary/database/Photos.sqlite (never writes to SQLite)
// and serves existing JPEG derivatives so thousands of photos browse instantaneously.
// Album additions/removals go through PhotoKit (photos-album.swift), with JXA fallback for adds.
import { Database } from "bun:sqlite"
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { extname, join } from "node:path"
import { planProxyAudioArgs } from "./audio"
import { planVideoSdrFilter, sipsSrgbArgs } from "./color"
import { readPhotosOrientations, relativeTransform, sipsTransformArgs } from "./orientation"
import { exportEditedAsset, findAdjustedDerivative, findRenderedFiles, readPhotosEdits } from "./photos-edits"
import type { LibraryItem, MediaKind, NearbyPhotosResponse, YearPhotoItem, YearPhotosResponse } from "./src/lib/types"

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

interface AssetRow {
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
}

const mapAssetRow = (r: AssetRow, inAlbum: boolean): YearPhotoItem => {
	const kind = classifyKind(r.ZKIND, r.ZKINDSUBTYPE, r.ZPLAYBACKSTYLE)
	const item: YearPhotoItem = {
		id: r.ZUUID,
		filename: r.ZORIGINALFILENAME || r.ZFILENAME || r.ZUUID,
		date: new Date((r.ZDATECREATED + CORE_DATA_EPOCH) * 1000).toISOString(),
		width: r.ZWIDTH || 0,
		height: r.ZHEIGHT || 0,
		favorite: r.ZFAVORITE === 1,
		kind,
		inAlbum
	}
	if (kind === "video" && r.ZDURATION && r.ZDURATION > 0) {
		item.duration = Math.round(r.ZDURATION * 100) / 100
	}
	return item
}

const readPhotosInRange = (startSec: number, endSec: number, albumName: string) => {
	if (!existsSync(PHOTOS_DB)) {
		throw new Error(`Apple Photos database not found at ${PHOTOS_DB}`)
	}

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

		// ZBUNDLESCOPE 0 is the user's own library; other scopes hold shared collections and albums.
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
					AND a.ZBUNDLESCOPE = 0
					AND a.ZDATECREATED >= ?
					AND a.ZDATECREATED < ?
				ORDER BY a.ZDATECREATED ASC, a.Z_PK ASC`
			)
			.all(startSec, endSec) as AssetRow[]

		return {
			albumFound: Boolean(albumRow),
			albumTotalCount: albumAssetPks.size,
			items: assetRows.map(r => mapAssetRow(r, albumAssetPks.has(r.Z_PK)))
		}
	} finally {
		db.close()
	}
}

export const readYearPhotos = (year: string, albumName: string): YearPhotosResponse => {
	const yearNum = Number(year)
	if (!Number.isInteger(yearNum) || yearNum < 1970 || yearNum > 2100) {
		throw new Error(`Invalid year: ${year}`)
	}

	const startSec = Math.floor(new Date(yearNum, 0, 1, 0, 0, 0).getTime() / 1000) - CORE_DATA_EPOCH
	const endSec = Math.floor(new Date(yearNum + 1, 0, 1, 0, 0, 0).getTime() / 1000) - CORE_DATA_EPOCH
	const { albumFound, albumTotalCount, items } = readPhotosInRange(startSec, endSec, albumName)

	return {
		year,
		albumName,
		albumFound,
		albumTotalCount,
		items
	}
}

export const readNearbyPhotos = (anchorIso: string, rawDays: number, albumName: string): NearbyPhotosResponse => {
	const anchor = new Date(anchorIso)
	if (Number.isNaN(anchor.getTime())) {
		throw new Error(`Invalid date: ${anchorIso}`)
	}

	const days = Math.max(0, Math.min(14, Math.floor(Number.isFinite(rawDays) ? rawDays : 1)))
	const startDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - days, 0, 0, 0, 0)
	const endDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + days + 1, 0, 0, 0, 0)

	if (!existsSync(PHOTOS_DB)) {
		return {
			anchorDate: anchor.toISOString(),
			startDate: startDate.toISOString(),
			endDate: endDate.toISOString(),
			days,
			albumName,
			photosAvailable: false,
			items: []
		}
	}

	const startSec = Math.floor(startDate.getTime() / 1000) - CORE_DATA_EPOCH
	const endSec = Math.floor(endDate.getTime() / 1000) - CORE_DATA_EPOCH
	const { items } = readPhotosInRange(startSec, endSec, albumName)

	return {
		anchorDate: anchor.toISOString(),
		startDate: startDate.toISOString(),
		endDate: endDate.toISOString(),
		days,
		albumName,
		photosAvailable: true,
		items
	}
}

export const resolvePhotoImage = (uuidRaw: string, size: "thumb" | "view", mediaDir: string): string | null => {
	const uuid = uuidRaw.trim().toUpperCase()
	if (!UUID_RE.test(uuid)) return null
	const bucket = uuid[0]
	const adjDeriv = findAdjustedDerivative(uuid, bucket)
	const derivSmall = join(PHOTOS_LIB, "resources", "derivatives", "masters", bucket, `${uuid}_4_5005_c.jpeg`)
	const derivLarge = join(PHOTOS_LIB, "resources", "derivatives", bucket, `${uuid}_1_105_c.jpeg`)
	const localThumb = join(mediaDir, "previews", uuid, "thumb.jpg")
	const localView = join(mediaDir, "previews", uuid, "view.jpg")

	const candidates =
		size === "thumb"
			? [adjDeriv, derivSmall, derivLarge, localThumb, localView]
			: [adjDeriv, derivLarge, localView, derivSmall, localThumb]

	for (const p of candidates) {
		if (p && existsSync(p)) return p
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

	const rendered = findRenderedFiles(uuid).image
	if (rendered) {
		if (isBrowserImageExt(rendered)) return rendered
		const mtimeTag = Math.round(statSync(rendered).mtimeMs)
		const cached = join(PICKER_MEDIA_CACHE, `${uuid}-edit-${mtimeTag}.jpg`)
		if (existsSync(cached)) return cached
		let job = inflightFullImages.get(uuid)
		if (!job) {
			job = (async () => {
				mkdirSync(PICKER_MEDIA_CACHE, { recursive: true })
				const tmp = join(PICKER_MEDIA_CACHE, `${uuid}-edit-${mtimeTag}.tmp.jpg`)
				const proc = Bun.spawn(
					["sips", "-s", "format", "jpeg", "-s", "formatOptions", "88", "-Z", "2400", rendered, "--out", tmp],
					{ stdout: "ignore", stderr: "ignore" }
				)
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

	const localView = join(mediaDir, "previews", uuid, "view.jpg")
	if (existsSync(localView)) return localView

	const orientInfo = readPhotosOrientations([uuid]).get(uuid)
	const transform = orientInfo?.adjustedOrientation
		? relativeTransform(orientInfo.originalOrientation, orientInfo.adjustedOrientation)
		: undefined
	const cacheTag = transform ? `-${transform.flip ?? ""}${transform.rotate ?? ""}` : ""
	const cached = join(PICKER_MEDIA_CACHE, `${uuid}${cacheTag}.jpg`)
	if (existsSync(cached)) return cached

	const orig = findLocalOriginal(uuid, false)
	if (orig) {
		if (!transform && isBrowserImageExt(orig)) return orig
		let job = inflightFullImages.get(uuid)
		if (!job) {
			job = (async () => {
				mkdirSync(PICKER_MEDIA_CACHE, { recursive: true })
				const tmp = join(PICKER_MEDIA_CACHE, `${uuid}${cacheTag}.tmp.jpg`)
				const proc = Bun.spawn(
					["sips", "-s", "format", "jpeg", "-s", "formatOptions", "88", "-Z", "2400", ...sipsTransformArgs(transform), orig, "--out", tmp],
					{ stdout: "ignore", stderr: "ignore" }
				)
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

	const renderedMotion = findRenderedFiles(uuid).motion
	const editTag = renderedMotion ? `-edit-${Math.round(statSync(renderedMotion).mtimeMs)}` : ""
	if (!renderedMotion) {
		const syncedProxy = join(mediaDir, "previews", uuid, "motion.mp4")
		if (existsSync(syncedProxy)) return syncedProxy
	}

	const cached = join(PICKER_MEDIA_CACHE, `${uuid}${editTag}.mp4`)
	if (existsSync(cached)) return cached

	let job = inflightVideos.get(uuid)
	if (!job) {
		job = (async () => {
			mkdirSync(PICKER_MEDIA_CACHE, { recursive: true })
			let srcVideo = renderedMotion ?? findLocalOriginal(uuid, true)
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
			const audioArgs = await planProxyAudioArgs(srcVideo)
			const proc = Bun.spawn(
				[
					"ffmpeg", "-y", "-v", "error", "-i", srcVideo,
					"-vf", "scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
					"-c:v", "libx264", "-preset", "ultrafast", "-crf", "24",
					...audioArgs,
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

const runCmd = async (cmd: string[]) => {
	const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" })
	const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
	if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err.trim()}`)
	return out
}

const probeDuration = async (file: string) =>
	Number(await runCmd(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]))

const probeFps = async (file: string) => {
	const [num, den] = (
		await runCmd(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate", "-of", "default=nw=1:nk=1", file])
	)
		.trim()
		.split("/")
		.map(Number)
	return den ? Math.round((num / den) * 100) / 100 : undefined
}

const probeFrameTimes = async (file: string, duration: number) => {
	const times = (
		await runCmd(["ffprobe", "-v", "error", "-select_streams", "v:0", "-read_intervals", "%+#1801", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file])
	)
		.split("\n")
		.map(parseFloat)
		.filter(Number.isFinite)
	if (!times.length || times.length > 1800) return undefined
	return times
		.filter(t => t > -0.0005 && t < duration)
		.sort((a, b) => a - b)
		.map(t => Math.round(t * 10000) / 10000)
}

const readAssetMetaByUuid = (uuid: string, albumName: string): YearPhotoItem | null => {
	if (!existsSync(PHOTOS_DB)) return null
	const db = new Database(PHOTOS_DB, { readonly: true })
	try {
		const row = db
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
				WHERE a.ZUUID = ?
				LIMIT 1`
			)
			.get(uuid) as AssetRow | null
		if (!row) return null

		let inAlbum = false
		const joinInfo = findAlbumJoinTable(db)
		if (joinInfo) {
			const albumRow = db
				.query("SELECT Z_PK FROM ZGENERICALBUM WHERE ZTITLE = ? AND ZTRASHEDSTATE = 0 AND ZKIND = 2 LIMIT 1")
				.get(albumName) as { Z_PK: number } | null
			if (albumRow) {
				const hit = db
					.query(`SELECT 1 AS ok FROM "${joinInfo.table}" WHERE "${joinInfo.albumCol}" = ? AND "${joinInfo.assetCol}" = ? LIMIT 1`)
					.get(albumRow.Z_PK, row.Z_PK)
				inAlbum = Boolean(hit)
			}
		}
		return mapAssetRow(row, inAlbum)
	} finally {
		db.close()
	}
}

let libraryWriteQueue: Promise<unknown> = Promise.resolve()
const inflightImports = new Map<string, Promise<LibraryItem>>()

const upsertLibraryItem = (mediaDir: string, item: LibraryItem): Promise<void> => {
	const task = async () => {
		const libPath = join(mediaDir, "library.json")
		const data = (await Bun.file(libPath).json()) as { album?: string; importedAt?: string; items: LibraryItem[] }
		const nextItems = data.items.filter(x => x.id !== item.id)
		nextItems.push(item)
		nextItems.sort((a, b) => a.date.localeCompare(b.date) || a.filename.localeCompare(b.filename))
		const nextJson = JSON.stringify({ ...data, items: nextItems }, null, "\t").replace(
			/("frameTimes": )\[([^\]]*)\]/g,
			(_, key: string, list: string) => `${key}[${list.trim().split(/\s*,\s*/).join(", ")}]`
		)
		const tmp = `${libPath}.tmp`
		await Bun.write(tmp, nextJson + "\n")
		renameSync(tmp, libPath)
	}
	const res = libraryWriteQueue.then(task, task)
	libraryWriteQueue = res.catch(() => {})
	return res
}

// Fast single-item import: adds to the Apple Photos album if needed, exports original via Photos JXA,
// builds previews matching import.ts, and atomically upserts into src/<year>/media/library.json.
export const importSinglePhoto = async (uuidRaw: string, mediaDir: string, albumName: string): Promise<LibraryItem> => {
	const uuid = uuidRaw.trim().toUpperCase()
	if (!UUID_RE.test(uuid)) throw new Error("Invalid photo UUID")

	const libPath = join(mediaDir, "library.json")
	const existingLib = (await Bun.file(libPath).json()) as { items: LibraryItem[] }
	const already = existingLib.items.find(x => x.id === uuid)
	if (already) return already

	let job = inflightImports.get(uuid)
	if (!job) {
		job = (async () => {
			const meta = readAssetMetaByUuid(uuid, albumName)
			if (!meta) throw new Error("Photo not found in Apple Photos library")

			if (!meta.inAlbum) {
				const added = await updateAlbumMembership(albumName, [uuid], [])
				if (!added.ok) throw new Error(added.error || `Failed to add photo to "${albumName}"`)
			}

			const edit = readPhotosEdits([uuid]).get(uuid)
			const origDir = join(mediaDir, "originals", uuid)
			if (!existsSync(origDir) || readdirSync(origDir).length === 0) {
				mkdirSync(origDir, { recursive: true })
				if (edit) {
					const orientInfo = readPhotosOrientations([uuid]).get(uuid)
					const orientTransform = orientInfo?.adjustedOrientation
						? relativeTransform(orientInfo.originalOrientation, orientInfo.adjustedOrientation)
						: undefined
					await exportEditedAsset({
						id: uuid,
						fullId: `${uuid}/L0/001`,
						filename: meta.filename,
						destDir: origDir,
						edit,
						orientTransform,
						exportScript: EXPORT_JXA
					})
				} else {
					await runCmd(["osascript", "-l", "JavaScript", EXPORT_JXA, "export", JSON.stringify([{ id: `${uuid}/L0/001`, dir: origDir }])])
				}
			}

			const files = existsSync(origDir) ? readdirSync(origDir) : []
			if (!files.length) throw new Error("Apple Photos did not export an original file (is iCloud Photos available?)")

			const original = files.find(f => f.toLowerCase() === meta.filename.toLowerCase()) ?? files.find(f => !isVideoExt(f)) ?? files[0]
			const motion = isVideoExt(original) ? original : files.find(isVideoExt)
			const kind: MediaKind = isVideoExt(original) ? "video" : motion ? "live" : "photo"
			const previews = join(mediaDir, "previews", uuid)
			mkdirSync(previews, { recursive: true })

			const item: LibraryItem = {
				id: uuid,
				filename: meta.filename,
				date: meta.date,
				width: meta.width,
				height: meta.height,
				favorite: meta.favorite,
				kind,
				...(edit ? { edited: edit.signature } : {}),
				original: `originals/${uuid}/${original}`,
				thumb: `previews/${uuid}/thumb.jpg`,
				view: `previews/${uuid}/view.jpg`
			}

			const abs = (rel: string) => join(mediaDir, rel)
			if (motion) {
				item.motion = `originals/${uuid}/${motion}`
				item.proxy = `previews/${uuid}/motion.mp4`
				item.duration = Math.round((await probeDuration(abs(item.motion))) * 100) / 100
				item.fps = await probeFps(abs(item.motion))
				item.frameTimes = await probeFrameTimes(abs(item.motion), item.duration)
				if (!existsSync(abs(item.proxy))) {
					const [color, audioArgs] = await Promise.all([planVideoSdrFilter(abs(item.motion)), planProxyAudioArgs(abs(item.motion))])
					const vf = [color.vf, "scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2", "format=yuv420p"].filter(Boolean).join(",")
					await runCmd([
						"ffmpeg", "-y", "-v", "error", ...color.inputArgs, "-i", abs(item.motion),
						"-vf", vf, "-fps_mode", "passthrough",
						"-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", ...color.outputArgs,
						...audioArgs, "-movflags", "+faststart",
						abs(item.proxy)
					])
				}
			}

			for (const [rel, size] of [[item.thumb, 480], [item.view, 1600]] as const) {
				if (existsSync(abs(rel))) continue
				if (kind === "video") {
					const color = await planVideoSdrFilter(abs(item.original))
					const vf = [color.vf, `scale=${size}:${size}:force_original_aspect_ratio=decrease`].filter(Boolean).join(",")
					await runCmd([
						"ffmpeg", "-y", "-v", "error", ...color.inputArgs, "-i", abs(item.original),
						"-frames:v", "1", "-vf", vf, "-q:v", "3",
						abs(rel)
					])
				} else {
					await runCmd(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", String(size), ...sipsSrgbArgs(), abs(item.original), "--out", abs(rel)])
				}
			}

			await upsertLibraryItem(mediaDir, item)
			return item
		})().finally(() => inflightImports.delete(uuid))
		inflightImports.set(uuid, job)
	}
	return job
}

// Removes items from the Apple Photos Rewind album, deletes local originals/previews, and prunes library.json.
export const removeLibraryItems = async (
	uuidsRaw: string[],
	mediaDir: string,
	albumName: string
): Promise<{ removed: string[]; albumRemoved: boolean; albumWarning?: string }> => {
	const uuids = [...new Set(uuidsRaw.map(id => id.trim().toUpperCase()).filter(id => UUID_RE.test(id)))]
	if (!uuids.length) return { removed: [], albumRemoved: true }

	const albumResult = await updateAlbumMembership(albumName, [], uuids)

	for (const id of uuids) {
		rmSync(join(mediaDir, "originals", id), { recursive: true, force: true })
		rmSync(join(mediaDir, "previews", id), { recursive: true, force: true })
	}

	const removeSet = new Set(uuids)
	const task = async () => {
		const libPath = join(mediaDir, "library.json")
		const data = (await Bun.file(libPath).json()) as { album?: string; importedAt?: string; items: LibraryItem[] }
		const nextItems = data.items.filter(x => !removeSet.has(x.id.toUpperCase()))
		const nextJson = JSON.stringify({ ...data, items: nextItems }, null, "\t").replace(
			/("frameTimes": )\[([^\]]*)\]/g,
			(_, key: string, list: string) => `${key}[${list.trim().split(/\s*,\s*/).join(", ")}]`
		)
		const tmp = `${libPath}.tmp`
		await Bun.write(tmp, nextJson + "\n")
		renameSync(tmp, libPath)
	}
	const res = libraryWriteQueue.then(task, task)
	libraryWriteQueue = res.catch(() => {})
	await res

	return {
		removed: uuids,
		albumRemoved: albumResult.ok,
		...(albumResult.ok ? {} : { albumWarning: albumResult.error || `Could not update "${albumName}" in Apple Photos` })
	}
}
