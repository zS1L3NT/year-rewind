// Coalesces rapid timeline scrubs so H.264 video decoders never back up with overlapping seeks.

const pendingSeeks = new WeakMap<HTMLVideoElement, number>()

export const smoothSeek = (video: HTMLVideoElement, targetTime: number) => {
	if (!Number.isFinite(targetTime) || video.readyState < 1) return
	const clamped = Math.max(0, Math.min(video.duration || targetTime, targetTime))
	if (!video.seeking) {
		video.currentTime = clamped
		return
	}
	// Decoder is already mid-seek: store only the latest target and flush once it finishes.
	const hadPending = pendingSeeks.has(video)
	pendingSeeks.set(video, clamped)
	if (!hadPending) {
		video.addEventListener(
			"seeked",
			() => {
				const next = pendingSeeks.get(video)
				pendingSeeks.delete(video)
				if (next !== undefined && Math.abs(video.currentTime - next) > 0.015) {
					video.currentTime = next
				}
			},
			{ once: true }
		)
	}
}
