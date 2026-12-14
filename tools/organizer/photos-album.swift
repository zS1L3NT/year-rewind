// PhotoKit helper to add and remove assets in an Apple Photos album.
// Compiled lazily by photos-library.ts with photos-album.plist embedded.
// Usage:
//   photos-album status
//   photos-album update <albumName> <addCsv> <removeCsv>
import Foundation
import Photos

struct Output: Encodable {
	let ok: Bool
	let status: String?
	let added: Int?
	let removed: Int?
	let error: String?
}

func emit(_ out: Output, code: Int32 = 0) -> Never {
	let data = (try? JSONEncoder().encode(out)) ?? Data("{\"ok\":false}".utf8)
	FileHandle.standardOutput.write(data)
	FileHandle.standardOutput.write(Data("\n".utf8))
	exit(code)
}

func statusName(_ s: PHAuthorizationStatus) -> String {
	switch s {
	case .notDetermined: return "notDetermined"
	case .restricted: return "restricted"
	case .denied: return "denied"
	case .authorized: return "authorized"
	case .limited: return "limited"
	@unknown default: return "unknown"
	}
}

func ensureAuthorized() -> PHAuthorizationStatus {
	let current = PHPhotoLibrary.authorizationStatus(for: .readWrite)
	if current != .notDetermined { return current }
	let sem = DispatchSemaphore(value: 0)
	var next = current
	PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
		next = status
		sem.signal()
	}
	_ = sem.wait(timeout: .now() + 60)
	return next
}

func parseIds(_ raw: String) -> [String] {
	raw.split(separator: ",")
		.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
		.filter { !$0.isEmpty }
		.map { $0.contains("/") ? $0 : "\($0)/L0/001" }
}

let args = CommandLine.arguments
let command = args.count > 1 ? args[1] : ""

if command == "status" {
	let s = PHPhotoLibrary.authorizationStatus(for: .readWrite)
	emit(Output(ok: true, status: statusName(s), added: nil, removed: nil, error: nil))
}

guard command == "update", args.count >= 5 else {
	emit(Output(ok: false, status: nil, added: nil, removed: nil, error: "Usage: photos-album update <album> <addCsv> <removeCsv>"), code: 2)
}

let albumName = args[2]
let addIds = parseIds(args[3])
let removeIds = parseIds(args[4])

let auth = ensureAuthorized()
guard auth == .authorized || auth == .limited else {
	emit(
		Output(
			ok: false,
			status: statusName(auth),
			added: nil,
			removed: nil,
			error: "Photos permission is \(statusName(auth)). Allow Photos access in System Settings > Privacy & Security > Photos."
		),
		code: 3
	)
}

let collections = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .albumRegular, options: nil)
var targetAlbum: PHAssetCollection?
collections.enumerateObjects { col, _, stop in
	if col.localizedTitle == albumName {
		targetAlbum = col
		stop.pointee = true
	}
}

guard let album = targetAlbum else {
	emit(Output(ok: false, status: statusName(auth), added: nil, removed: nil, error: "Album \"\(albumName)\" not found in Apple Photos"), code: 4)
}

let toAdd = addIds.isEmpty ? nil : PHAsset.fetchAssets(withLocalIdentifiers: addIds, options: nil)
let toRemove = removeIds.isEmpty ? nil : PHAsset.fetchAssets(withLocalIdentifiers: removeIds, options: nil)

do {
	try PHPhotoLibrary.shared().performChangesAndWait {
		guard let req = PHAssetCollectionChangeRequest(for: album) else { return }
		if let toAdd, toAdd.count > 0 {
			req.addAssets(toAdd)
		}
		if let toRemove, toRemove.count > 0 {
			req.removeAssets(toRemove)
		}
	}
	emit(Output(ok: true, status: statusName(auth), added: toAdd?.count ?? 0, removed: toRemove?.count ?? 0, error: nil))
} catch {
	emit(Output(ok: false, status: statusName(auth), added: nil, removed: nil, error: error.localizedDescription), code: 1)
}
