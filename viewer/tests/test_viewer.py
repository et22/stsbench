"""Run from viewer/: python3 -m pytest

The last test needs the checkpoint, dataset/ and a page built or unpacked into site/.
"""

import json
import re

import numpy as np
import pytest
from PIL import Image

from stsviewer import frames, model, stimuli, tuning

SITE = model.SITE


def test_crop_is_the_box_of_encoding_dataloader():
    f = np.zeros((360, 640, 3), np.uint8)
    f[115:265, 260:410] = 200
    assert (frames.crop_shrink(f) == 200).all()
    f[:] = 255
    f[115:265, 260:410] = 0
    assert (frames.crop_shrink(f) == 0).all()


def test_stimuli_drift_in_their_direction():
    texture = np.random.default_rng(0).integers(0, 256, (45, 80), np.uint8)
    texture = np.repeat(np.kron(texture, np.ones((8, 8), np.uint8))[..., None], 3, axis=-1)
    for d in (0, 90, 225):
        clips = {
            "dots": stimuli.to_clip(stimuli.dots(d, 8, seed=1)),
            "plaid": stimuli.to_clip(stimuli.plaid(d, 0.25, 4, 1, (0, 1))),  # pattern at 8 deg/s
            "image": stimuli.drift_image(texture, d, 8),
            "square": stimuli.to_clip(stimuli.square(d, 12, (0, 0), size=4)),
        }
        for name, clip in clips.items():
            right, up = stimuli.flow(clip).mean(0)
            assert tuning.ang_diff(np.rad2deg(np.arctan2(up, right)), d) < 10, (name, d)
            if name != "square":  # the still background lowers its mean
                assert abs(np.hypot(right, up) - 8) < 2, (name, d)


def test_gratings_drift_or_stay_still():
    speed = 2 / stimuli.PX_PER_DEG * frames.FPS  # 2 crop pixels per frame
    right, up = (stimuli.grating(d, 0.3, speed, 1, 0) for d in (0, 90))
    assert np.allclose(right[1][:, 2:], right[0][:, :-2])
    assert np.allclose(up[1][:-2], up[0][2:])
    still = stimuli.static_grating(0, 0.5, 1, 0.4)  # 0 degrees: horizontal stripes
    assert np.allclose(still[0], still[4]) and np.allclose(still[0][:, 0], still[0][:, 77])


def test_direction_and_orientation_statistics():
    dirs = np.arange(0, 360, 45.0)
    r = np.array([1.5, 2, 4, 2, 1.5, 1, 1, 1])  # peak at 90, base 0.5
    pref, dsi = tuning.direction_stats(dirs, r, 0.5)
    assert pref == pytest.approx(90) and dsi == pytest.approx((3.5 - 0.5) / (3.5 + 0.5))
    assert np.isnan(tuning.direction_stats(dirs, np.zeros(8), 0.5)).all()
    pref, osi = tuning.orientation_stats(dirs / 2, r, 0.5)
    assert pref == pytest.approx(45) and osi == pytest.approx(0.75)


def test_pattern_and_component_cells():
    dirs = np.arange(0, 360, 15.0)
    grating = 0.2 + np.exp(2.5 * np.cos(np.deg2rad(dirs - 90)))
    noise = np.random.default_rng(3).normal(0, 0.05, len(dirs))
    for want, plaid in zip(("pattern", "component"), tuning.predictions(dirs, grating, 0.2)):
        assert tuning.pattern_component(dirs, plaid + noise, grating, 0.2)[2] == want
    assert tuning.pc_class(1.0, -0.5) == "unclassified"  # Zp must also exceed 0 by 1.28


def test_page_has_every_element_the_script_looks_up():
    js, html = ((SITE / f).read_text(encoding="utf-8") for f in ("app.js", "index.html"))
    used = set(re.findall(r'getElementById\("([^"]+)"\)', js))
    assert used <= set(re.findall(r'\bid="([^"]+)"', html))


@pytest.mark.skipif(
    not (model.CHECKPOINT.exists() and (SITE / "data" / "neurons.json").exists()),
    reason="needs the checkpoint and the page's data",
)
@pytest.mark.parametrize("n", [207, 1016, 2117])
def test_page_shows_what_the_model_predicts(n):
    """One neuron's gratings, dots, optimal clip and metadata, computed again from scratch."""
    net = model.load()
    page = json.loads((SITE / "data" / "neurons.json").read_text(encoding="utf-8"))
    meta = json.loads((SITE / "data" / "meta.json").read_text(encoding="utf-8"))["tuning"]
    table, data = model.neural_data()
    assert page["cls"][n] == table["template_type"][n]
    assert page["rel"][n] == pytest.approx(data["reliability"][n], abs=1e-4)

    dirs, sfs, speeds = meta["dirs"], meta["sfs"], meta["speeds"]
    values = np.fromfile(SITE / "data" / "tuning.bin", "<i2").reshape(-1, meta["per_neuron"])[n]
    grating = values[:480].reshape(16, 5, 6) / 1000
    dots = values[492:588].reshape(16, 6) / 1000
    d, f, v = np.unravel_index(grating.argmax(), grating.shape)
    assert (page["g_sf"][n], page["g_speed"][n]) == (sfs[f], speeds[v])
    for i in (d, (d + 8) % 16):  # the best direction and the opposite one
        phases = np.arange(8) * np.pi / 4
        clips = [stimuli.grating(dirs[i], sfs[f], speeds[v], 1, p) for p in phases]
        assert stimuli.respond(net, clips)[:, n].mean() == pytest.approx(grating[i, f, v], abs=2e-3)
        clips = [stimuli.dots(dirs[i], 8, seed) for seed in range(16)]
        assert stimuli.respond(net, clips)[:, n].mean() == pytest.approx(dots[i, 2], abs=2e-3)

    if "mei" not in page:  # run_mei.py was left out
        return
    sheet = np.asarray(Image.open(SITE / "data" / "mei" / f"m{n // 64:02d}.webp").convert("RGB"))
    clip = sheet[n % 64 * 64 :][:64].reshape(64, 5, 64, 3).swapaxes(0, 1)
    assert model.predict(net, clip[None])[0, n] == pytest.approx(page["mei"][n], abs=0.006)
