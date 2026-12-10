#!/usr/bin/env python3
"""
Extract a deterministic 6-band Mel-frequency audio spectrum for src/2026/index.html.

HyperFrames captures frames by deterministic seeking (tl.seek(t)), so live Web Audio
AnalyserNode output is silent during render. Precomputing a 60fps Mel spectrogram with
librosa keeps the 6-bar top-pill visualizer frame-accurate and music-reactive.

Usage:
  uv run --with librosa --with numpy --with scipy python3 src/2026/scripts/extract_spectrum.py
"""

import json
import subprocess
from pathlib import Path
import librosa
import numpy as np

PROJECT_DIR = Path(__file__).resolve().parent.parent
AUDIO_PATH = PROJECT_DIR / "assets" / "audio.mp3"
OUTPUT_PATH = PROJECT_DIR / "spectrum_6band.js"

SAMPLE_RATE = 44100
FPS = 60
NUM_BANDS = 6
ACTIVE_START_SEC = 3.2  # Skip quiet intro when calibrating per-band dynamic range


def main() -> None:
    pcm = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(AUDIO_PATH), "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "-"]
    )
    y = np.frombuffer(pcm, dtype=np.float32)
    duration = len(y) / SAMPLE_RATE

    # Exact 1/60s hop at 44100 Hz (735 samples) across 6 perceptual Mel bands (55 Hz -> 11 kHz)
    hop = SAMPLE_RATE // FPS
    n_frames = int(np.ceil(duration * FPS)) + 1
    mel = librosa.feature.melspectrogram(
        y=y, sr=SAMPLE_RATE, n_fft=2048, hop_length=hop, n_mels=NUM_BANDS, fmin=55, fmax=11000, power=2.0
    )
    mel_db = librosa.power_to_db(mel, ref=np.max)

    # Normalize each band independently against its 12th..98th percentile so mastered pop/EDM
    # stays expressive instead of pinning all bars at 100%.
    start_frame = int(ACTIVE_START_SEC * FPS)
    normalized = np.zeros_like(mel_db)
    for b in range(NUM_BANDS):
        band = mel_db[b]
        lo = np.percentile(band[start_frame:], 12)
        hi = np.percentile(band[start_frame:], 98)
        scaled = np.clip((band - lo) / max(1e-6, hi - lo), 0.0, 1.0)
        normalized[b] = np.power(scaled, 1.35)

    # Asymmetric attack/release envelope: fast rise on transients, smooth decay between beats.
    smoothed = np.zeros_like(normalized)
    for b in range(NUM_BANDS):
        level = 0.0
        for i in range(normalized.shape[1]):
            target = float(normalized[b, i])
            alpha = 0.65 if target > level else 0.22
            level += alpha * (target - level)
            smoothed[b, i] = level

    frames = np.round(smoothed.T[:n_frames] * 100).astype(int).tolist()
    payload = {"fps": FPS, "bands": NUM_BANDS, "frames": frames}
    OUTPUT_PATH.write_text(
        "// Generated via librosa 6-band Mel spectrogram (55Hz..11kHz) from assets/audio.mp3 at 60fps\n"
        f"window.AUDIO_SPECTRUM = {json.dumps(payload, separators=(',', ':'))};\n"
    )
    print(f"Wrote {OUTPUT_PATH} ({len(frames)} frames @ {FPS}fps)")


if __name__ == "__main__":
    main()
