"""Video files to the frames the model gets, by the STSBench pipeline.

24 fps, 640 x 360, the 150 x 150 crop at top 115 and left 260 (center_crop in
encoding/dataloader.py), shrunk to 64 x 64.
"""

import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from .model import SIZE

FPS = 24
FRAME_W, FRAME_H = 640, 360
CROP_TOP, CROP_LEFT, CROP_SIZE = 115, 260, 150


def cover(w: int, h: int) -> str:
    """ffmpeg filter: 24 fps, scaled to cover w x h and centre-cropped (never stretched)."""
    return (
        f"fps={FPS},scale={w}:{h}:force_original_aspect_ratio=increase:flags=bicubic,crop={w}:{h}"
    )


def shrink(patch: np.ndarray) -> np.ndarray:
    """A 150 x 150 crop (grey or RGB, uint8) to 64 x 64."""
    return np.asarray(Image.fromarray(patch).resize((SIZE, SIZE), Image.BILINEAR))


def crop_shrink(frame: np.ndarray) -> np.ndarray:
    rows = slice(CROP_TOP, CROP_TOP + CROP_SIZE)
    return shrink(frame[rows, CROP_LEFT : CROP_LEFT + CROP_SIZE])


def read(path: Path, cut_short: bool = False) -> np.ndarray:
    """All frames at 24 fps, (T, 360, 640, 3) uint8.

    cut_short=True is for a partial download: ffmpeg's error at the cut is ignored.
    """
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), "-an", "-vf", cover(FRAME_W, FRAME_H)]
    cmd += ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = subprocess.run(cmd, check=not cut_short, capture_output=True).stdout
    size = FRAME_H * FRAME_W * 3
    n = len(raw) // size
    return np.frombuffer(raw, np.uint8, count=n * size).reshape(n, FRAME_H, FRAME_W, 3)


def decode(path: Path, cut_short: bool = False) -> np.ndarray:
    """All frames as the model gets them, (T, 64, 64, 3) uint8."""
    return np.array([crop_shrink(f) for f in read(path, cut_short)])
