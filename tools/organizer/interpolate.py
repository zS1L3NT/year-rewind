# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["rife-ncnn-vulkan-python-tntwise==1.4.5", "opencv-python-headless", "numpy"]
# ///
# Fills a trimmed clip's beat with AI in-betweens: every 60fps video frame gets its own image.
# Usage: uv run --script tools/organizer/interpolate.py <in> <start> <end> <frames> <times-json> <out.mp4> [--max-width 1920] [--vf <filter>]
#
# RIFE 4.25 through ncnn/Vulkan (MoltenVK on macOS, any Vulkan GPU elsewhere). Picked for faces from a CUDA benchmark
# against RIFE 4.26, FILM and GIMM-VFI on the 2026 selfie clips: it matched GIMM's face quality at ~13x the speed, and on
# fast motion it softens instead of warping faces the way FILM does.
import json, os, pathlib, re, subprocess, sys, tempfile, urllib.request

import cv2
import numpy as np
from rife_ncnn_vulkan_python import Rife

MODEL = "rife-v4.25"
MODEL_URL = f"https://raw.githubusercontent.com/TNTwise/rife-ncnn-vulkan/13338e38debe2e400b3eeecf6792312d01a692f9/models/{MODEL}"
model_dir = pathlib.Path(__file__).parent / ".cache" / MODEL

args = sys.argv[1:]
max_width = 1920
extra_vf = ""
if "--max-width" in args:
	i = args.index("--max-width")
	max_width = int(args[i + 1])
	del args[i : i + 2]
if "--vf" in args:
	i = args.index("--vf")
	extra_vf = args[i + 1]
	del args[i : i + 2]
src, start, end, frames, times, out = args[0], float(args[1]), float(args[2]), int(args[3]), json.loads(args[4]), args[5]

model_dir.mkdir(parents=True, exist_ok=True)
for name in ("flownet.param", "flownet.bin"):
	target = model_dir / name
	if not target.exists():
		tmp_part = model_dir / f"{name}.{os.getpid()}.part"
		urllib.request.urlretrieve(f"{MODEL_URL}/{name}", tmp_part)
		os.replace(tmp_part, target)

def plan_sdr_decode(path: str) -> tuple[list[str], str]:
	if sys.platform != "darwin":
		return (["-hwaccel", "auto"], "")
	probe = subprocess.run(
		[
			"ffprobe", "-v", "error", "-select_streams", "v:0",
			"-show_entries", "stream=pix_fmt,color_space,color_transfer,color_primaries:stream_side_data=rotation",
			"-of", "json", path,
		],
		capture_output=True, text=True, check=False,
	)
	if probe.returncode != 0:
		return (["-hwaccel", "auto"], "")
	streams = json.loads(probe.stdout).get("streams") or []
	if not streams:
		return (["-hwaccel", "auto"], "")
	s = streams[0]
	pix_fmt = s.get("pix_fmt", "")
	cs = s.get("color_space", "")
	ct = s.get("color_transfer", "")
	cp = s.get("color_primaries", "")
	needs = (
		ct in ("arib-std-b67", "smpte2084")
		or cp in ("bt2020", "smpte432", "smpte431")
		or cs.startswith("bt2020")
		or "10" in pix_fmt
	)
	if not needs:
		return (["-hwaccel", "auto"], "")
	sw_fmt = "p010le" if "10" in pix_fmt else "nv12"
	rot_deg = next((d["rotation"] for d in s.get("side_data_list") or [] if isinstance(d.get("rotation"), (int, float))), 0)
	norm = ((round(rot_deg) % 360) + 360) % 360
	rot_vf = "transpose=1" if norm == 270 else "transpose=2" if norm == 90 else "hflip,vflip" if norm == 180 else ""
	vf_parts = [
		"scale_vt=color_matrix=bt709:color_primaries=bt709:color_transfer=bt709",
		"hwdownload",
		f"format={sw_fmt}",
		"format=yuv420p",
		rot_vf,
	]
	return (
		["-display_rotation:v:0", "0", "-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld"],
		",".join(p for p in vf_parts if p),
	)


# Decode exactly the images the export's ffmpeg cut keeps (frames in [start, end)), normalized to SDR BT.709 upright,
# and record each decoded frame's exact pts_time via showinfo so timestamps always match the decoded images 1-to-1.
input_args, color_vf = plan_sdr_decode(src)
vf = ",".join(f for f in (f"trim=end={end}", color_vf, extra_vf, f"scale='min({max_width},iw)':-2", "showinfo") if f)
with tempfile.TemporaryDirectory() as tmp:
	dec = subprocess.run(
		["ffmpeg", "-v", "info", *input_args, "-copyts", "-ss", str(start), "-i", src, "-vf", vf, "-fps_mode", "passthrough", f"{tmp}/%04d.png"],
		capture_output=True, text=True, check=True,
	)
	images = [cv2.imread(str(p)) for p in sorted(pathlib.Path(tmp).glob("*.png"))]
decoded_times = [float(m) for m in re.findall(r"pts_time:([0-9eE.+-]+)", dec.stderr)]
if frames < 2:
	sys.exit(f"interpolate: need at least 2 output frames, got {frames}")
if len(images) < 2:
	sys.exit(f"interpolate: need at least 2 images, got {len(images)}")
def is_valid_times(seq) -> bool:
	return (
		isinstance(seq, list)
		and len(seq) >= len(images)
		and all(isinstance(v, (int, float)) and np.isfinite(v) for v in seq[: len(images)])
		and all(seq[i + 1] > seq[i] for i in range(len(images) - 1))
	)
if is_valid_times(decoded_times):
	times = [float(v) for v in decoded_times[: len(images)]]
elif is_valid_times(times):
	times = [float(v) for v in times[: len(images)]]
else:
	times = [float(i) for i in range(len(images))]

# Spread the beat's video frames evenly over the clip's real timestamps, so a Live Photo that slowed from 30 to 15fps
# in low light still moves at an even speed
rife = Rife(gpuid=0, model=str(model_dir), num_threads=max(4, os.cpu_count() or 4))
h, w = images[0].shape[:2]
enc = subprocess.Popen(
	["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", "60", "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv", "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-an", out],
	stdin=subprocess.PIPE
)
for j in range(frames):
	t = times[0] + j * (times[-1] - times[0]) / (frames - 1)
	k = min(len(times) - 2, int(np.searchsorted(times, t, side="right")) - 1)
	s = (t - times[k]) / (times[k + 1] - times[k])
	img = images[k] if s < 0.02 else images[k + 1] if s > 0.98 else rife.process_cv2(images[k], images[k + 1], timestep=s)
	enc.stdin.write(np.ascontiguousarray(img).tobytes())
enc.stdin.close()
if enc.wait():
	sys.exit("interpolate: ffmpeg encode failed")
print(f"interpolated {len(images)} -> {frames} images")
