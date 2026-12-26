"""Tuning of every neuron for parametric stimuli (about 6 min on a laptop CPU).

Drifting gratings: 16 directions x 5 spatial frequencies x 6 speeds x 6 contrasts, 8 phases each.
Random dots: 16 directions x 6 speeds, 16 layouts each.
Plaids (120 degrees): 24 directions x 5 SFs x 6 component speeds x 6 contrasts, 8 phase pairs each,
and gratings at the contrast of one component on the same grid, for the pattern and component
predictions.
Drifting square (2 deg, white): 16 directions x 6 speeds, 25 paths across the crop each.
Drifting natural images: stills from 8 of the longer clips, 16 directions x 6 speeds.
Still gratings: 8 orientations x 5 SFs x 6 contrasts, 8 phases each.

Gratings and plaid components above 10 Hz are left out (NaN): at 24 fps they come close to
aliasing into the opposite direction.

Writes results/tuning.npz, and the 8 stills to site/data/images/.
Run: python3 run_tuning.py   (after fetch_clips.py)
"""

import time
from itertools import product

import numpy as np
from PIL import Image

from stsviewer import frames, model, stimuli, tuning

DIRS16 = np.arange(0, 360, 22.5)
DIRS24 = np.arange(0, 360, 15.0)
ORIS = np.arange(0, 180, 22.5)
SFS = np.array([0.125, 0.25, 0.5, 1, 2])  # cycles/deg
SPEEDS = np.array([2.0, 4, 8, 16, 32, 64])  # deg/s
CONTRASTS = np.array([0.03, 0.06, 0.125, 0.25, 0.5, 1])
PHASES = np.arange(8) * np.pi / 4
PHASE_PAIRS = np.random.default_rng(7).uniform(0, 2 * np.pi, size=(8, 2))
PATHS = list(product((-6, -3, 0, 3, 6), repeat=2))
STILLS = ("c03", "c14", "c17", "c21", "c29", "c33", "c40", "c42")
START = time.time()


def measure(net, name: str, draw, *axes, repeats) -> np.ndarray:
    """Mean response over repeats of draw(*condition, repeat): (neurons, *axes).

    axes are the values of each stimulus dimension. With an SF and a speed axis next to each other
    (axes[1], axes[2] being SFS, SPEEDS), conditions above 10 Hz stay NaN.
    """
    shape = [len(a) for a in axes]
    out = np.full((model.N_NEURONS, *shape), np.nan, np.float32)
    fast = len(axes) > 2 and axes[1] is SFS and axes[2] is SPEEDS
    where = [i for i in np.ndindex(*shape) if not (fast and SFS[i[1]] * SPEEDS[i[2]] > 10)]
    clips = (draw(*(a[k] for a, k in zip(axes, i)), r) for i in where for r in repeats)
    r = stimuli.respond(net, clips).reshape(len(where), len(repeats), -1).mean(1)
    for i, x in zip(where, r):
        out[(slice(None), *i)] = x
    print(f"{name}: {len(where) * len(repeats)} stimuli, {time.time() - START:.0f} s", flush=True)
    return out


def main() -> None:
    net = model.load()
    blank = stimuli.respond(net, [stimuli.blank()])[0]
    grating = measure(
        net, "gratings", stimuli.grating, DIRS16, SFS, SPEEDS, CONTRASTS, repeats=PHASES
    )
    dots = measure(net, "dots", stimuli.dots, DIRS16, SPEEDS, repeats=range(16))
    plaid = measure(
        net, "plaids", stimuli.plaid, DIRS24, SFS, SPEEDS, CONTRASTS, repeats=PHASE_PAIRS
    )
    component = measure(
        net, "plaid components", stimuli.grating, DIRS24, SFS, SPEEDS, [0.5], repeats=PHASES
    )[..., 0]
    square = measure(net, "squares", stimuli.square, DIRS16, SPEEDS, repeats=PATHS)
    still = measure(
        net, "still gratings", stimuli.static_grating, ORIS, SFS, CONTRASTS, repeats=PHASES
    )

    (model.SITE / "data" / "images").mkdir(parents=True, exist_ok=True)
    image = np.zeros((model.N_NEURONS, len(STILLS), len(DIRS16), len(SPEEDS)), np.float32)
    for k, c in enumerate(STILLS):
        img = frames.read(model.CACHE / "clips" / f"{c}.webm")[24]  # 1 s into the clip
        shown = Image.fromarray(stimuli.drift_image(img, 0, 0)[2])
        shown.save(model.SITE / "data" / "images" / f"{c}.webp", quality=90)
        clips = [stimuli.drift_image(img, d, v) for d, v in product(DIRS16, SPEEDS)]
        r = model.predict(net, np.stack(clips))
        image[:, k] = r.T.reshape(model.N_NEURONS, len(DIRS16), len(SPEEDS))
    image = image.mean(1)

    # Each neuron at its own best full-contrast grating, dot speed, and so on.
    rows = []
    for n, base in enumerate(blank):
        d, f, v = np.unravel_index(np.nanargmax(grating[n, ..., -1]), grating.shape[1:4])
        dv, sv, iv = (np.argmax(a[n].max(0)) for a in (dots, square, image))
        o, sf = np.unravel_index(np.argmax(still[n, ..., -1]), still.shape[1:3])
        zp, zc, kind = tuning.pattern_component(
            DIRS24, plaid[n, :, f, v, -1], component[n, :, f, v], base
        )
        g_dir, g_dsi = tuning.direction_stats(DIRS16, grating[n, :, f, v, -1], base)
        rows.append(
            {
                "grating_dir": g_dir,
                "grating_dsi": g_dsi,
                "dots_dir": tuning.direction_stats(DIRS16, dots[n, :, dv], base)[0],
                "plaid_dir": tuning.direction_stats(DIRS24, plaid[n, :, f, v, -1], base)[0],
                "square_dir": tuning.direction_stats(DIRS16, square[n, :, sv], base)[0],
                "image_dir": tuning.direction_stats(DIRS16, image[n, :, iv], base)[0],
                "still_ori": tuning.orientation_stats(ORIS, still[n, :, sf, -1], base)[0],
                "zp": zp,
                "zc": zc,
                "class": kind,
                "best_dir": d,
                "best_sf": f,
                "best_speed": v,
                "still_best_ori": o,
                "still_best_sf": sf,
            }
        )
    stats = {k: np.array([r[k] for r in rows]) for k in rows[0]}
    flat = model.flat_neurons(net)
    for a in stats.values():
        if a.dtype.kind == "f":
            a[flat] = np.nan
    stats["class"] = np.where(flat, "flat", stats["class"])

    np.savez_compressed(
        model.RESULTS / "tuning.npz",
        blank=blank, grating=grating, dots=dots, plaid=plaid, component=component, square=square,
        image=image, still=still, **stats,
    )  # fmt: skip
    kinds, counts = np.unique(stats["class"][stats["grating_dsi"] >= 0.3], return_counts=True)
    print("neurons with grating DSI of at least 0.3:", dict(zip(kinds.tolist(), counts.tolist())))


if __name__ == "__main__":
    main()
