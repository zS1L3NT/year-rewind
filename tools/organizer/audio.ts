// Selects a decodable audio stream for ffmpeg proxy transcodes.
// iPhone Spatial Audio recordings mark an undecodable `apple_apac` track as default
// alongside a standard stereo AAC fallback track; skipping `apple_apac` lets ffmpeg succeed.

export const planProxyAudioArgs = async (file: string): Promise<string[]> => {
	const proc = Bun.spawn(
		["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index,codec_name", "-of", "json", file],
		{ stdout: "pipe", stderr: "pipe" }
	)
	const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
	if (code !== 0) {
		return ["-map", "0:v:0", "-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k"]
	}
	const parsed = JSON.parse(stdout) as { streams?: { index?: number; codec_name?: string }[] }
	const usable = parsed.streams?.find(
		s => typeof s.index === "number" && s.codec_name && s.codec_name !== "unknown" && s.codec_name !== "apple_apac"
	)
	if (!usable) return ["-map", "0:v:0", "-an"]
	return ["-map", "0:v:0", "-map", `0:${usable.index}`, "-c:a", "aac", "-b:a", "128k"]
}
