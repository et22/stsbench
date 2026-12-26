"""Direction, orientation and pattern/component statistics of tuning curves.

The model predicts z-scored rates, which have no absolute zero, so every index is measured from the
prediction for a blank mid-grey screen (base).
"""

import numpy as np


def ang_diff(a, b):
    """Smallest absolute difference between two directions in degrees (0..180)."""
    return np.abs((np.asarray(a) - np.asarray(b) + 180) % 360 - 180)


def direction_stats(dirs: np.ndarray, r: np.ndarray, base: float) -> tuple[float, float]:
    """Preferred direction (angle of the vector sum of the responses above base) and DSI.

    DSI = (Rp - Rn) / (Rp + Rn) from base, Rp the largest response, Rn the response 180 degrees
    away, clipped at 0. NaN when no direction drives the neuron above base.
    """
    e = np.maximum(r - base, 0)
    if e.sum() <= 0:
        return np.nan, np.nan
    th = np.deg2rad(dirs)
    pref = np.rad2deg(np.arctan2((e * np.sin(th)).sum(), (e * np.cos(th)).sum())) % 360
    i = np.argmax(e)
    opposite = e[np.argmin(ang_diff(dirs, dirs[i] + 180))]
    return float(pref), float((e[i] - opposite) / (e[i] + opposite))


def orientation_stats(oris: np.ndarray, r: np.ndarray, base: float) -> tuple[float, float]:
    """Preferred orientation (0..180) and OSI: direction_stats on the doubled angle."""
    pref, osi = direction_stats(2 * np.asarray(oris), r, base)
    return pref / 2, osi


def pc_class(zp: float, zc: float) -> str:
    """Pattern if Zp exceeds Zc (or 0, if Zc is negative) by 1.28; component the other way round."""
    if zp - max(zc, 0) >= 1.28:
        return "pattern"
    if zc - max(zp, 0) >= 1.28:
        return "component"
    return "unclassified"


def predictions(dirs: np.ndarray, grating: np.ndarray, base: float) -> tuple:
    """Pattern and component predictions for a 120 degree plaid from a grating direction curve.

    Pattern: the grating curve itself. Component: the sum of the curve (from base) shifted to the
    two component directions, 60 degrees to either side.
    """
    k = round(60 / (dirs[1] - dirs[0]))
    g = grating - base
    return grating, np.roll(g, k) + np.roll(g, -k) + base


def pattern_component(dirs, plaid, grating, base: float) -> tuple[float, float, str]:
    """Zp, Zc and the class of one neuron (Movshon et al. 1985; Smith, Majaj and Movshon 2005).

    Partial correlations of the plaid curve with each prediction, Fisher z times sqrt(n - 3). Uses
    n = 12 directions at 30 degree steps, as Smith et al. do: n sets the size of Z.
    """
    pattern, component = predictions(dirs, grating, base)
    s = round(30 / (dirs[1] - dirs[0]))
    c = np.corrcoef([plaid[::s], pattern[::s], component[::s]])
    rp, rc, rpc = c[0, 1], c[0, 2], c[1, 2]
    part_p = (rp - rc * rpc) / np.sqrt((1 - rc**2) * (1 - rpc**2))
    part_c = (rc - rp * rpc) / np.sqrt((1 - rp**2) * (1 - rpc**2))
    zp, zc = np.arctanh([part_p, part_c]) * np.sqrt(len(plaid[::s]) - 3)
    return float(zp), float(zc), pc_class(zp, zc)
