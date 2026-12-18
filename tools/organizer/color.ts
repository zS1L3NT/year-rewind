// Normalizes HDR (HLG/PQ/BT.2020) and Display P3 video/still inputs into SDR BT.709 / sRGB
// so browser previews, extracted stills, interpolated clips, and HyperFrames --sdr exports match.
import { existsSync } from "node:fs"

const SRGB_PROFILE = "/System/Library/ColorSync/Profiles/sRGB Profile.icc"

export const BT709_OUTPUT_ARGS = [
	"-colorspace", "bt709",
	"-color_primaries", "bt709",
	"-color_trc", "bt709",
	"-color_range", "tv"
] as const

export const sipsSrgbArgs = (): string[] => (existsSync(SRGB_PROFILE) ? ["--matchTo", SRGB_PROFILE] : [])

export interface VideoColorInfo {
	pixFmt: string
	colorSpace: string
	colorTransfer: string
	colorPrimaries: string
	rotation: number
	needsSdrNormalize: boolean
}

export interface VideoColorFilterPlan {
	/** ffmpeg input args to place before -i */
	inputArgs: string[]
	/** Video filter segment converting HDR/P3 -> upright 8-bit SDR BT.709 yuv420p (empty when already SDR BT.709) */
	vf: string
	/** Output BT.709 stream metadata tags for H.264 MP4 outputs */
	outputArgs: readonly string[]
}

const isHdrOrWideGamut = (info: Omit<VideoColorInfo, "needsSdrNormalize">) =>
	info.colorTransfer === "arib-std-b67" ||
	info.colorTransfer === "smpte2084" ||
	info.colorPrimaries === "bt2020" ||
	info.colorPrimaries === "smpte432" ||
	info.colorPrimaries === "smpte431" ||
	info.colorSpace.startsWith("bt2020") ||
	info.pixFmt.includes("10")

// QuickTime display-matrix rotation (degrees CCW) -> ffmpeg pixel rotation filter.
const rotationToFilter = (deg: number): string => {
	const norm = ((Math.round(deg) % 360) + 360) % 360
	if (norm === 270) return "transpose=1"
	if (norm === 90) return "transpose=2"
	if (norm === 180) return "hflip,vflip"
	return ""
}

export const probeVideoColor = async (file: string): Promise<VideoColorInfo> => {
	const proc = Bun.spawn(
		[
			"ffprobe", "-v", "error", "-select_streams", "v:0",
			"-show_entries", "stream=pix_fmt,color_space,color_transfer,color_primaries:stream_side_data=rotation",
			"-of", "json", file
		],
		{ stdout: "pipe", stderr: "pipe" }
	)
	const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
	if (code !== 0) {
		return { pixFmt: "", colorSpace: "", colorTransfer: "", colorPrimaries: "", rotation: 0, needsSdrNormalize: false }
	}
	const parsed = JSON.parse(stdout) as {
		streams?: {
			pix_fmt?: string
			color_space?: string
			color_transfer?: string
			color_primaries?: string
			side_data_list?: { rotation?: number }[]
		}[]
	}
	const s = parsed.streams?.[0]
	const rotEntry = s?.side_data_list?.find(d => typeof d.rotation === "number")
	const base = {
		pixFmt: s?.pix_fmt ?? "",
		colorSpace: s?.color_space ?? "",
		colorTransfer: s?.color_transfer ?? "",
		colorPrimaries: s?.color_primaries ?? "",
		rotation: rotEntry?.rotation ?? 0
	}
	return { ...base, needsSdrNormalize: isHdrOrWideGamut(base) }
}

// Uses Apple VideoToolbox scale_vt on macOS to hardware tone-map HLG/PQ/BT.2020 and gamut-map Display P3 -> BT.709.
// Because videotoolbox_vld bypasses ffmpeg's software autorotate, display rotation is cleared on input and baked
// into upright pixels right after hwdownload.
export const planVideoSdrFilter = async (file: string): Promise<VideoColorFilterPlan> => {
	const info = await probeVideoColor(file)
	if (!info.needsSdrNormalize || process.platform !== "darwin") {
		return { inputArgs: ["-hwaccel", "auto"], vf: "", outputArgs: BT709_OUTPUT_ARGS }
	}
	const swFmt = info.pixFmt.includes("10") ? "p010le" : "nv12"
	const rot = rotationToFilter(info.rotation)
	const vf = [
		"scale_vt=color_matrix=bt709:color_primaries=bt709:color_transfer=bt709",
		"hwdownload",
		`format=${swFmt}`,
		"format=yuv420p",
		rot
	]
		.filter(Boolean)
		.join(",")
	return {
		inputArgs: ["-display_rotation:v:0", "0", "-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld"],
		vf,
		outputArgs: BT709_OUTPUT_ARGS
	}
}
