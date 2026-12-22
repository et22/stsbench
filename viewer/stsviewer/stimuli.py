"""Parametric motion stimuli in the model's input space, and optical flow.

Each stimulus is drawn on the 150 x 150 video-pixel crop the model sees (10.08 video pixels per
degree in every session, px_per_deg in the neuron table), 5 frames at 24 fps, then shrunk to
64 x 64 like a video frame. Direction 0 is rightward motion, 90 is upward. Luminance is 0..1 on
mid-grey. Functions return (5, 150, 150) luminance unless they say otherwise.
"""

import cv2
import numpy as np

from .frames import CROP_SIZE, FPS, shrink
from .model import N_FRAMES, SIZE, predict

PX_PER_DEG = 10.075732
CROP_DEG = CROP_SIZE / PX_PER_DEG  # 14.9 deg


def respond(net, luminance_clips, batch: int = 64) -> np.ndarray:
    """Predictions for an iterable of (5, 150, 150) luminance clips, drawn batch by batch."""
    out, todo = [], []
    for lum in luminance_clips:
        todo.append(to_clip(lum))
        if len(todo) == batch:
            out.append(predict(net, np.stack(todo)))
            todo = []
    if todo:
        out.append(predict(net, np.stack(todo)))
    return np.concatenate(out)


def to_clip(lum: np.ndarray) -> np.ndarray:
    """(5, 150, 150) luminance to a (5, 64, 64, 3) uint8 clip."""
    u8 = np.clip(np.round(lum * 255), 0, 255).astype(np.uint8)
    return np.repeat(np.stack([shrink(f) for f in u8])[..., None], 3, axis=-1)


def _coords() -> tuple[np.ndarray, np.ndarray]:
    """x (right) and y (up) of every crop pixel centre, in degrees from the crop centre."""
    c = (np.arange(CROP_SIZE) + 0.5 - CROP_SIZE / 2) / PX_PER_DEG
    return c[None, :], -c[:, None]


def blank() -> np.ndarray:
    return np.full((N_FRAMES, CROP_SIZE, CROP_SIZE), 0.5)


def grating(direction: float, sf: float, speed: float, contrast: float, phase: float) -> np.ndarray:
    """Sinusoidal grating, sf in cycles/deg, drifting in `direction` at `speed` deg/s."""
    x, y = _coords()
    th = np.deg2rad(direction)
    pos = x * np.cos(th) + y * np.sin(th)
    t = np.arange(N_FRAMES)[:, None, None] / FPS
    return 0.5 + 0.5 * contrast * np.sin(2 * np.pi * sf * (pos[None] - speed * t) + phase)


def static_grating(orientation: float, sf: float, contrast: float, phase: float) -> np.ndarray:
    """A still grating; orientation is the angle of the stripes (0 horizontal, 90 vertical)."""
    return grating(orientation + 90, sf, 0.0, contrast, phase)


def plaid(direction: float, sf: float, speed: float, contrast: float, phases) -> np.ndarray:
    """120 degree type I plaid: two gratings at direction -+ 60, each at half the contrast.

    sf and speed are the components'; the pattern moves in `direction` at twice that speed.
    """
    a = grating(direction - 60, sf, speed, contrast / 2, phases[0])
    b = grating(direction + 60, sf, speed, contrast / 2, phases[1])
    return a + b - 0.5


def dots(direction: float, speed: float, seed: int) -> np.ndarray:
    """100% coherent dots, half white and half black, 0.3 deg, 0.5 per square degree, wrapping."""
    rng = np.random.default_rng(seed)
    n = round(0.5 * CROP_DEG**2)
    xy = rng.uniform(-CROP_DEG / 2, CROP_DEG / 2, size=(n, 2))
    th = np.deg2rad(direction)
    step = speed / FPS * np.array([np.cos(th), np.sin(th)])
    half = round(0.3 * PX_PER_DEG / 2)
    out = blank()
    for k in range(N_FRAMES):
        p = (xy + k * step + CROP_DEG / 2) % CROP_DEG
        col = (p[:, 0] * PX_PER_DEG).astype(int)
        row = ((CROP_DEG - p[:, 1]) * PX_PER_DEG).astype(int)
        for i, (c, r) in enumerate(zip(col, row)):
            out[k, max(0, r - half) : r + half, max(0, c - half) : c + half] = 1 - i % 2
    return out


def square(direction: float, speed: float, centre: tuple, size: float = 2.0) -> np.ndarray:
    """A white square of `size` deg on grey; centre (x, y in deg) is its place on the 3rd frame."""
    x, y = _coords()
    th = np.deg2rad(direction)
    out = blank()
    for k in range(N_FRAMES):
        d = speed * (k - N_FRAMES // 2) / FPS
        cx, cy = centre[0] + d * np.cos(th), centre[1] + d * np.sin(th)
        out[k][(np.abs(x - cx) <= size / 2) & (np.abs(y - cy) <= size / 2)] = 1
    return out


def drift_image(img: np.ndarray, direction: float, speed: float) -> np.ndarray:
    """A still RGB image translated rigidly (sub-pixel), as a (5, 64, 64, 3) uint8 clip."""
    h, w = img.shape[:2]
    th = np.deg2rad(direction)
    out = []
    for k in range(N_FRAMES):
        s = speed * (k - N_FRAMES // 2) / FPS * PX_PER_DEG
        # Content moving right means the crop looks further left; image rows grow downwards.
        cx, cy = w / 2 - s * np.cos(th), h / 2 + s * np.sin(th)
        mat = np.array([[1, 0, cx - CROP_SIZE / 2], [0, 1, cy - CROP_SIZE / 2]], dtype=np.float32)
        flags = cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP
        crop = cv2.warpAffine(
            img, mat, (CROP_SIZE, CROP_SIZE), flags=flags, borderMode=cv2.BORDER_REFLECT
        )
        out.append(shrink(crop))
    return np.stack(out)


def flow(clip: np.ndarray) -> np.ndarray:
    """Farneback optical flow of a (5, 64, 64, 3) clip on the model's 8 x 8 readout grid.

    (64, 2) in deg/s, (right, up), averaged over the four frame pairs.
    """
    g = [cv2.cvtColor(f, cv2.COLOR_RGB2GRAY) for f in clip]
    acc = np.zeros((SIZE, SIZE, 2))
    for a, b in zip(g[:-1], g[1:]):
        acc += cv2.calcOpticalFlowFarneback(a, b, None, 0.5, 3, 9, 3, 5, 1.1, 0)
    grid = (acc / (N_FRAMES - 1)).reshape(8, 8, 8, 8, 2).mean(axis=(1, 3))
    return (grid * [1, -1]).reshape(64, 2) * (CROP_SIZE / SIZE / PX_PER_DEG * FPS)
