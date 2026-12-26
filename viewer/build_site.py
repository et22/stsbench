"""Write the page's data files (site/data, site/clips) from results/ and cache/.

Per-neuron numbers are int16, value x 1000 (-32768: not measured), in files of 64 neurons, so the
page loads only the block it needs. Clips are WebP sprites (one row per window, five frames side by
side) and, for the longer clips, H.264.

If encoding/logs/dorsal_stream_simple3d5_64_none_test.npy exists (written by encoding/test.py),
the neuron list is sorted by test R^2; otherwise by reliability.

Run: python3 build_site.py
"""

import csv
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

import run_tuning as rt
from run_clips import STRIDE
from stsviewer import frames, model, tuning

DATA = model.SITE / "data"
CHUNK = 64  # neurons per file
EXAMPLE = 207  # the neuron the page opens with: a clear direction preference


def write_json(name: str, value) -> None:
    text = json.dumps(value, ensure_ascii=False, allow_nan=False)
    (DATA / name).write_text(text + "\n", encoding="utf-8")


def int16(a: np.ndarray) -> np.ndarray:
    out = np.round(np.nan_to_num(np.asarray(a, float), nan=-32.768) * 1000)
    return out.clip(-32768, 32767).astype("<i2")


def chunks(a: np.ndarray, prefix: str) -> None:
    """(neurons, X) to files of CHUNK neurons."""
    (DATA / prefix).parent.mkdir(parents=True, exist_ok=True)
    for k, i in enumerate(range(0, len(a), CHUNK)):
        a[i : i + CHUNK].tofile(DATA / f"{prefix}{k:02d}.bin")


def numbers(a: np.ndarray, digits: int = 2) -> list:
    return [None if np.isnan(x) else round(float(x), digits) for x in a]


def sprite(clips: np.ndarray, path: Path, **options) -> None:
    """(rows, 5, 64, 64[, 3]) to one image, a clip per row."""
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = np.concatenate(np.moveaxis(clips, 1, 0), axis=2)
    Image.fromarray(np.concatenate(rows)).save(path, **options)


def read_csv(name: str) -> list[dict]:
    with (model.RESULTS / name).open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def five_frame_clips(natural) -> None:
    videos = read_csv("videos.csv")
    write_json("five/videos.json", videos)
    for r in videos:
        out = DATA / "five" / "v" / f"{r['id']}.webp"
        if not out.exists():
            sprite(np.load(model.CACHE / "five" / f"{r['id']}.npy"), out, quality=88, method=6)
    windows = {
        "v": natural["video"].tolist(),
        "r": natural["row"].tolist(),
        "fx": natural["flow"][:, 0].round(3).tolist(),
        "fy": natural["flow"][:, 1].round(3).tolist(),
    }
    write_json("five/windows.json", windows)
    chunks(int16(natural["pred"].T), "five/s")


def longer_clips() -> None:
    clips = read_csv("clips.csv")
    pred = np.load(model.RESULTS / "clips.npz")
    (model.SITE / "clips").mkdir(exist_ok=True)
    for c in clips:
        out = model.SITE / "clips" / f"{c['id']}.mp4"
        if not out.exists():
            source = model.CACHE / "clips" / f"{c['id']}.webm"
            cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(source), "-an"]
            cmd += ["-vf", frames.cover(480, 270), "-c:v", "libx264", "-crf", "34"]
            cmd += ["-preset", "slow", "-g", "12", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
            subprocess.run([*cmd, str(out)], check=True)
        c["file"] = f"clips/{c['id']}.mp4"
        c["windows"] = len(pred[c["id"]])
        c["dur"] = round(((c["windows"] - 1) * STRIDE + model.N_FRAMES) / frames.FPS, 1)
    write_json("clips.json", clips)
    np.stack([pred[c["id"]].mean(0) for c in clips], 1).astype("<f4").tofile(DATA / "clipmean.bin")
    curves = np.concatenate([pred[c["id"]] for c in clips]).T  # neurons, windows of all clips
    lo, hi = curves.min(1), curves.max(1)
    scaled = (curves - lo[:, None]) / np.maximum(hi - lo, 1e-6)[:, None] * 255
    chunks(scaled.round().astype(np.uint8), "time/t")
    write_json("time/scale.json", {"lo": numbers(lo, 3), "hi": numbers(hi, 3)})


def tuning_curves(t) -> dict:
    n = np.arange(model.N_NEURONS)
    d, f, v = t["best_dir"], t["best_sf"], t["best_speed"]
    # tuning.bin: gratings at full contrast, their contrast curves at the best and the opposite
    # direction, dots, blank.
    a = [t["grating"][..., -1], t["grating"][n, d, f, v], t["grating"][n, (d + 8) % 16, f, v]]
    first = np.concatenate([x.reshape(len(n), -1) for x in [*a, t["dots"], t["blank"]]], 1)
    int16(first).tofile(DATA / "tuning.bin")

    # tune2/: plaid map (speed, direction) at the best grating SF, pattern and component
    # predictions, squares, images, still gratings, their contrast curve, and the plaid contrast
    # curves at the preferred and the opposite direction.
    second = []
    for i in n:
        plaid = t["plaid"][i, :, f[i]]  # direction, speed, contrast
        contrast = np.full((2, len(rt.CONTRASTS)), np.nan)
        if not np.isnan(t["plaid_dir"][i]):
            # the nearest of the 24 directions, rounded as in app.js
            p = int(round(float(t["plaid_dir"][i]), 1) / 15 + 0.5) % 24
            contrast = plaid[[p, (p + 12) % 24], v[i]]
        parts = [
            plaid[..., -1].T,
            *tuning.predictions(rt.DIRS24, t["component"][i, :, f[i], v[i]], t["blank"][i]),
            t["square"][i],
            t["image"][i],
            t["still"][i, ..., -1],
            t["still"][i, t["still_best_ori"][i], t["still_best_sf"][i]],
            contrast,
        ]
        second.append(np.concatenate([x.ravel() for x in parts]))
    chunks(int16(np.stack(second)), "tune2/u")
    return {
        "tuning": {
            "dirs": rt.DIRS16.tolist(),
            "sfs": rt.SFS.tolist(),
            "speeds": rt.SPEEDS.tolist(),
            "contrasts": rt.CONTRASTS.tolist(),
            "per_neuron": first.shape[1],
        },
        "tuning2": {
            "dirs24": rt.DIRS24.tolist(),
            "oris": rt.ORIS.tolist(),
            "image_clips": rt.STILLS,
            "per_neuron": len(second[0]),
        },
    }


def read_test_r2() -> np.ndarray | None:
    """encoding/test.py saves Pearson r per neuron; squared here as in plotting/make_table1.py."""
    return np.load(model.TEST_LOG) ** 2 if model.TEST_LOG.exists() else None


def neuron_table(t, natural) -> dict:
    table, data = model.neural_data()
    cell = table["template_type"].to_numpy()
    r2 = read_test_r2()
    score = np.nan_to_num(data["reliability"] if r2 is None else r2, nan=-1)
    best = np.argsort(-score, kind="stable")
    featured = [EXAMPLE]
    for c in sorted(set(cell)):  # and the four best of each cell class
        featured += [int(i) for i in best if cell[i] == c and i != EXAMPLE][:4]
    out = {
        "cls": cell.tolist(),
        "monkey": table["monkey_id"].tolist(),
        "rel": numbers(data["reliability"], 4),
        "r2": None if r2 is None else numbers(r2, 4),
        "featured": featured,
        "flat": np.flatnonzero(t["class"] == "flat").tolist(),
        "pc": [c[0] for c in t["class"].tolist()],
        "zp": numbers(t["zp"]),
        "zc": numbers(t["zc"]),
        "g_dir": numbers(t["grating_dir"], 1),
        "g_sf": rt.SFS[t["best_sf"]].tolist(),
        "g_speed": rt.SPEEDS[t["best_speed"]].tolist(),
        "d_dir": numbers(t["dots_dir"], 1),
        "n_dir": numbers(natural["direction"], 1),
        "pl_dir": numbers(t["plaid_dir"], 1),
        "sq_dir": numbers(t["square_dir"], 1),
        "im_dir": numbers(t["image_dir"], 1),
        "st_ori": numbers(t["still_ori"], 1),
        "st_sf": rt.SFS[t["still_best_sf"]].tolist(),
    }
    if (model.RESULTS / "mei.npz").exists():
        m = np.load(model.RESULTS / "mei.npz")
        for k, i in enumerate(range(0, model.N_NEURONS, CHUNK)):
            sprite(m["clips"][i : i + CHUNK], DATA / "mei" / f"m{k:02d}.webp", lossless=True)
        x, y = m["motion"].T
        out |= {
            "mei": numbers(m["response"]),
            "mei_nat": numbers(natural["pred"].max(0)),
            "mei_grat": numbers(np.nanmax(t["grating"][..., -1], axis=(1, 2, 3))),
            "mei_s": [numbers(s) for s in m["starts"]],
            "mei_dir": numbers(np.rad2deg(np.arctan2(y, x)) % 360, 1),
            "mei_sp": numbers(np.hypot(x, y), 1),
        }
    return out


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    t = dict(np.load(model.RESULTS / "tuning.npz"))
    natural = dict(np.load(model.RESULTS / "natural.npz"))
    (DATA / "five").mkdir(exist_ok=True)
    five_frame_clips(natural)
    longer_clips()
    write_json(
        "meta.json", {"stride": STRIDE, "fps": frames.FPS, "chunk": CHUNK} | tuning_curves(t)
    )
    write_json("neurons.json", neuron_table(t, natural))
    made = [p.stat().st_size for d in ("data", "clips") for p in (model.SITE / d).rglob("*.*")]
    print(f"site/data and site/clips: {sum(made) / 1e6:.0f} MB in {len(made)} files")


if __name__ == "__main__":
    main()
