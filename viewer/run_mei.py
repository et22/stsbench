"""The optimal five-frame clip of every neuron, by regularised gradient ascent (about 80 min).

In the style of Walker et al. 2019 and Willeke et al. 2023: start from low-contrast noise, follow
the gradient of one neuron's prediction, and after every step project the clip back onto a fixed
contrast (the L2 norm around mid-grey of the median natural clip) and the displayable range, so
an optimal clip cannot win by contrast alone. Grey-scale; Adam, step 0.05 falling to 0.005 on a
cosine schedule, 200 steps; gradient blurred with a 1-pixel Gaussian; random shifts of up to 2
pixels at each step. Two random starts, the better one is kept.

Resumable: each batch of 64 neurons is saved in cache/mei/. Writes results/mei.npz.
Run: python3 run_mei.py   (after run_natural.py; optional, the page works without it)
"""

import csv
import time

import numpy as np
import torch
import torch.nn.functional as F

from stsviewer import model, stimuli

BATCH = 64
STEPS = 200
SEEDS = (0, 1)
JITTER = 2
KERNEL = torch.exp(-(torch.arange(-3.0, 4) ** 2) / 2)
KERNEL = KERNEL / KERNEL.sum()
MEAN = torch.tensor(model.MEAN).view(1, 3, 1, 1, 1)
STD = torch.tensor(model.STD).view(1, 3, 1, 1, 1)


def natural_contrast() -> float:
    """Median L2 norm around mid-grey of the natural clips in grey scale."""
    norms = []
    with (model.RESULTS / "videos.csv").open(encoding="utf-8") as f:
        ids = [r["id"] for r in csv.DictReader(f)]
    for vid in ids:
        for clip in np.load(model.CACHE / "five" / f"{vid}.npy"):
            if clip.std() >= 4:  # the rule of run_natural.py
                grey = clip.astype(np.float32) / 255 @ np.float32([0.299, 0.587, 0.114])
                norms.append(np.linalg.norm(grey - 0.5))
    return float(np.median(norms))


def project(clip: torch.Tensor, contrast: float) -> torch.Tensor:
    for _ in range(4):
        d = clip - 0.5
        norm = d.flatten(1).norm(dim=1).clamp_min(1e-8).view(-1, 1, 1, 1)
        clip = (0.5 + d * (contrast / norm)).clamp(0, 1)
    return clip


def blur(g: torch.Tensor) -> torch.Tensor:
    x = g.reshape(-1, 1, model.SIZE, model.SIZE)
    x = F.conv2d(F.pad(x, (3, 3, 0, 0), mode="reflect"), KERNEL.view(1, 1, 1, -1))
    x = F.conv2d(F.pad(x, (0, 0, 3, 3), mode="reflect"), KERNEL.view(1, 1, -1, 1))
    return x.reshape(g.shape)


def own_response(net, clip: torch.Tensor, neurons: torch.Tensor) -> torch.Tensor:
    """The prediction of neuron neurons[i] for the grey-scale clip clip[i]."""
    y = net((clip[:, None].expand(-1, 3, -1, -1, -1) - MEAN) / STD)
    return y.reshape(len(clip), -1)[torch.arange(len(clip)), neurons]


def optimise(net, neurons: torch.Tensor, contrast: float, seed: int) -> tuple:
    """One clip per neuron, (B, 5, 64, 64) in 0..1, and each neuron's response to its own clip."""
    rng = torch.Generator().manual_seed(seed)
    noise = torch.randn(len(neurons), model.N_FRAMES, model.SIZE, model.SIZE, generator=rng)
    clip = project(0.5 + 0.02 * noise, contrast).requires_grad_(True)
    adam = torch.optim.Adam([clip], lr=0.05)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(adam, T_max=STEPS, eta_min=0.005)
    for _ in range(STEPS):
        adam.zero_grad()
        shift = torch.randint(-JITTER, JITTER + 1, (2,), generator=rng).tolist()
        (-own_response(net, torch.roll(clip, shift, dims=(2, 3)), neurons).sum()).backward()
        clip.grad = blur(clip.grad)
        adam.step()
        schedule.step()
        with torch.no_grad():
            clip.copy_(project(clip, contrast))
    clip = clip.detach()
    return clip, own_response(net, clip, neurons)


def main() -> None:
    net = model.load()
    contrast = natural_contrast()
    print(f"contrast (L2 norm around grey): {contrast:.2f}", flush=True)
    parts = model.CACHE / "mei"
    parts.mkdir(parents=True, exist_ok=True)
    start = time.time()
    for first in range(0, model.N_NEURONS, BATCH):
        part = parts / f"{first:04d}.npz"
        if part.exists():
            continue
        neurons = torch.arange(first, min(first + BATCH, model.N_NEURONS))
        runs = [optimise(net, neurons, contrast, s) for s in SEEDS]
        starts = torch.stack([r for _, r in runs], 1)
        best = starts.argmax(1)
        clips = torch.stack([runs[s][0][i] for i, s in enumerate(best)])
        clips = (clips * 255).round().to(torch.uint8)
        response = own_response(net, clips.float() / 255, neurons)
        ws = model.spatial_weights(net)[neurons]
        flow = np.stack([stimuli.flow(np.repeat(c[..., None], 3, axis=-1)) for c in clips.numpy()])
        motion = np.einsum("nc,ncd->nd", ws / ws.sum(1, keepdims=True), flow)
        np.savez_compressed(
            part, clips=clips, starts=starts, response=response, motion=motion.astype(np.float32)
        )
        print(f"neurons to {int(neurons[-1])}, {time.time() - start:.0f} s", flush=True)
    done = [np.load(p) for p in sorted(parts.glob("*.npz"))]
    np.savez_compressed(
        model.RESULTS / "mei.npz", **{k: np.concatenate([d[k] for d in done]) for k in done[0]}
    )


if __name__ == "__main__":
    main()
