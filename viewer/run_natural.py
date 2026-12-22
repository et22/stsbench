"""Predictions and motion of the five-frame natural clips (about 2 min for 2,000 videos).

For every window: the prediction of every neuron, and its optical flow on the model's 8 x 8 readout
grid. For every neuron: the motion direction its predictions favour in natural clips, the vector
sum over windows of (prediction - mean prediction) times the unit direction of the window's flow,
weighted by the neuron's own readout map. Windows slower than 0.5 deg/s add nothing.

Writes results/natural.npz.
Run: python3 run_natural.py   (after fetch_clips.py and run_tuning.py)
"""

import csv

import numpy as np

from stsviewer import model, stimuli, tuning


def main() -> None:
    with (model.RESULTS / "videos.csv").open(encoding="utf-8") as f:
        ids = [r["id"] for r in csv.DictReader(f)]
    windows, video, row = [], [], []
    for v, vid in enumerate(ids):
        for k, clip in enumerate(np.load(model.CACHE / "five" / f"{vid}.npy")):
            if clip.std() >= 4:  # not a blank or title frame
                windows.append(clip)
                video.append(v)
                row.append(k)
    windows = np.stack(windows)
    print(f"{len(ids)} videos, {len(windows)} windows", flush=True)

    net = model.load()
    pred = model.predict(net, windows)
    flow = np.stack([stimuli.flow(w) for w in windows])  # windows, 64, 2

    ws = model.spatial_weights(net)
    ws = ws / ws.sum(1, keepdims=True)
    direction = np.full(len(ws), np.nan)
    for n in np.flatnonzero(~model.flat_neurons(net)):
        v = np.einsum("c,wcd->wd", ws[n], flow)
        speed = np.hypot(v[:, 0], v[:, 1])
        moving = speed >= 0.5
        gain = pred[moving, n] - pred[:, n].mean()
        x, y = (gain[:, None] * v[moving] / speed[moving, None]).sum(0)
        direction[n] = np.rad2deg(np.arctan2(y, x)) % 360

    np.savez_compressed(
        model.RESULTS / "natural.npz",
        pred=pred, video=video, row=row, flow=flow.mean(1), direction=direction,
    )  # fmt: skip

    t = np.load(model.RESULTS / "tuning.npz")
    tuned = t["grating_dsi"] >= 0.3
    d = tuning.ang_diff(t["grating_dir"][tuned], direction[tuned])
    print(
        f"{tuned.sum()} neurons with grating DSI of at least 0.3: natural and grating directions "
        f"within 45 degrees for {(d <= 45).mean():.1%}, median {np.median(d):.1f} degrees apart"
    )


if __name__ == "__main__":
    main()
