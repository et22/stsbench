"""Predictions of every neuron over the 46 longer clips, one window every 3 frames (about 1 min).

Writes results/clips.npz: for each clip a (windows, neurons) array.
Run: python3 run_clips.py
"""

import csv

import numpy as np

from stsviewer import frames, model

STRIDE = 3  # frames between window starts


def main() -> None:
    net = model.load()
    out = {}
    with (model.RESULTS / "clips.csv").open(encoding="utf-8") as f:
        ids = [r["id"] for r in csv.DictReader(f)]
    for c in ids:
        clip = frames.decode(model.CACHE / "clips" / f"{c}.webm")
        starts = range(0, len(clip) - model.N_FRAMES + 1, STRIDE)
        windows = np.stack([clip[s : s + model.N_FRAMES] for s in starts])
        out[c] = model.predict(net, windows)
        print(f"{c}: {len(clip)} frames, {len(windows)} windows", flush=True)
    np.savez_compressed(model.RESULTS / "clips.npz", **out)


if __name__ == "__main__":
    main()
