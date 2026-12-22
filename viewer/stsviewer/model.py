"""The dorsal_stream_simple3d5 encoding model (3D CNN-5), loaded as encoding/test.py loads it.

Input: five consecutive 64 x 64 RGB frames. Output: the predicted z-scored firing rate of each of
the 2,244 neurons, 40 to 240 ms after stimulus onset.
"""

import pickle
import sys
from pathlib import Path

import numpy as np
import torch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "encoding"))
from baselines.simple3d import Simple3DConvNet5  # noqa: E402
from model import VideoModel  # noqa: E402

sys.path.pop(0)

VIEWER = REPO / "viewer"
RESULTS, CACHE, SITE = VIEWER / "results", VIEWER / "cache", VIEWER / "site"
CHECKPOINT = REPO / "encoding" / "checkpoints" / "dorsal_stream_simple3d5_64_none.pth"
TEST_LOG = REPO / "encoding" / "logs" / "dorsal_stream_simple3d5_64_none_test.npy"

N_NEURONS = 2244
N_FRAMES = 5
SIZE = 64
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)  # ImageNet, as in encoding/dataloader.py
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def load() -> VideoModel:
    if not CHECKPOINT.exists():
        sys.exit(f"{CHECKPOINT} is missing, see 'Pre-trained Models' in the repository README")
    device = torch.device("cpu")
    shape = (1, 3, N_FRAMES, SIZE, SIZE)
    net = VideoModel(Simple3DConvNet5(), "none", N_NEURONS, device, shape, endtoend=True)
    net.load_state_dict(torch.load(CHECKPOINT, map_location="cpu", weights_only=True))
    return net.eval().requires_grad_(False)


def neural_data() -> tuple:
    """The neuron table and the neural-data dictionary from dataset/, in the same neuron order."""
    out = []
    for name in ("dorsal_stream_neuron_table.pickle", "dorsal_stream_dataset.pickle"):
        path = REPO / "dataset" / name
        if not path.exists():
            sys.exit(f"{path} is missing, download it from the STSBench dataset on Kaggle")
        with path.open("rb") as f:
            out.append(pickle.load(f))
    return tuple(out)


def predict(net: VideoModel, clips: np.ndarray, batch: int = 64) -> np.ndarray:
    """(B, 5, 64, 64, 3) uint8 clips to (B, 2244) predictions."""
    out = []
    for i in range(0, len(clips), batch):
        x = (clips[i : i + batch].astype(np.float32) / 255 - MEAN) / STD
        x = torch.from_numpy(np.ascontiguousarray(x.transpose(0, 4, 1, 2, 3)))
        with torch.no_grad():
            out.append(net(x).reshape(len(x), N_NEURONS).numpy())
    return np.concatenate(out)


def spatial_weights(net: VideoModel) -> np.ndarray:
    """|w_s| of every neuron on the 8 x 8 readout grid, (2244, 64) in row-major order."""
    return net.w_s.detach().abs().reshape(N_NEURONS, -1).numpy()


def flat_neurons(net: VideoModel) -> np.ndarray:
    """Neurons whose readout the training shrank to nothing, so the prediction is ~0 for any input.

    For 15 neurons |w_s| sums to about 3e-4 (every other neuron: 0.12 or more). Their tuning
    statistics would be noise, so they are left out.
    """
    return spatial_weights(net).sum(1) < 0.01
