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
import json, os, pathlib, subprocess, sys, tempfile, urllib.request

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

# Decode exactly the images the export's ffmpeg cut keeps (frames in [start, end)), rotated upright
vf = ",".join(f for f in (f"trim=end={end}", extra_vf, f"scale='min({max_width},iw)':-2") if f)
with tempfile.TemporaryDirectory() as tmp:
	subprocess.run(
		["ffmpeg", "-v", "error", "-hwaccel", "auto", "-copyts", "-ss", str(start), "-i", src, "-vf", vf, "-fps_mode", "passthrough", f"{tmp}/%04d.png"],
		check=True
	)
	images = [cv2.imread(str(p)) for p in sorted(pathlib.Path(tmp).glob("*.png"))]
if frames < 2:
	sys.exit(f"interpolate: need at least 2 output frames, got {frames}")
if len(images) < 2:
	sys.exit(f"interpolate: need at least 2 images, got {len(images)}")
valid_times = (
	isinstance(times, list)
	and len(times) >= len(images)
	and all(isinstance(v, (int, float)) and np.isfinite(v) for v in times[: len(images)])
	and all(times[i + 1] > times[i] for i in range(len(images) - 1))
)
times = [float(v) for v in times[: len(images)]] if valid_times else [float(i) for i in range(len(images))]

# Spread the beat's video frames evenly over the clip's real timestamps, so a Live Photo that slowed from 30 to 15fps
# in low light still moves at an even speed
rife = Rife(gpuid=0, model=str(model_dir), num_threads=max(4, os.cpu_count() or 4))
h, w = images[0].shape[:2]
enc = subprocess.Popen(
	["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", "60", "-i", "-", "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-an", out],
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
