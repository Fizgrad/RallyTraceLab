"""Build the small browser lookup tables from the authors' fixed training split.

python3 model/fit_contacts.py /path/to/tt_rackets
Source: https://github.com/gossardt/tt_rackets, revision 159c6f040dd7832570b537b3b5fd00a97fc28c15.
NumPy is needed only to regenerate these tables. The browser runs offline.
"""
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
NORMAL = np.array([2., 5., 8., 11., 14.])
SLIP = np.array([0., 3., 6., 9., 12., 18.])
RADIUS = .02
INERTIA_RATIO = 1.5


def fit(path):
    raw = np.loadtxt(path, delimiter=",", skiprows=1)
    vin, vout = raw[:, 8:11], raw[:, 11:14]
    win, wout = raw[:, 2:5], raw[:, 5:8]
    approach = -vin[:, 2]
    slip = vin[:, :2] + RADIUS * np.column_stack((-win[:, 1], win[:, 0]))
    speed = np.linalg.norm(slip, axis=1)
    dv = vin[:, :2] - vout[:, :2]
    dw = wout - win
    spin_equivalent = RADIUS / INERTIA_RATIO * np.column_stack((dw[:, 1], -dw[:, 0]))
    # Estimate the single tangential impulse from two independent observables,
    # linear momentum and angular momentum. Both targets are in m/s.
    target = (dv + spin_equivalent) / 2
    aligned = np.sum(slip * target, axis=1)
    e_grid, alpha_grid = [], []
    for normal in NORMAL:
        for tangential in SLIP:
            distances = ((approach - normal) / 1.7)**2 + ((speed - tangential) / 2.0)**2
            weights = np.exp(-.5 * (distances - distances.min()))
            restitution = np.dot(weights, approach * vout[:, 2]) / np.dot(weights, approach**2)
            coupling = np.dot(weights, aligned) / np.dot(weights, speed**2)
            e_grid.append(round(float(np.clip(restitution, .1, .98)), 5))
            alpha_grid.append(round(float(np.clip(coupling, .01, .79)), 5))
    # An effective impulse-ratio ceiling for grazing contacts outside sample support.
    normal_impulse = approach + vout[:, 2]
    valid = (normal_impulse > .5) & (speed > .5)
    ratio = aligned[valid] / (speed[valid] * normal_impulse[valid])
    mu = float(np.clip(np.quantile(ratio, .99), .08, 1.6))
    return {"e": e_grid, "a": alpha_grid, "mu": round(mu, 5),
            "n": len(raw), "range": [round(float(x), 3) for x in
            (approach.min(), approach.max(), speed.min(), speed.max())]}


def main():
    train = Path(sys.argv[1]) / "data" / "train"
    samples = {f"{i:02d}": fit(train / f"racket_{i:02d}.csv") for i in range(1, 11)}
    obj = {"normal": NORMAL.tolist(), "slip": SLIP.tolist(), "samples": samples}
    target = ROOT / "dist" / "assets" / "contact-data.js"
    # One row per measured configuration keeps the fitted data inspectable.
    payload = json.dumps(obj, separators=(",", ":")).replace('},"', '},\n"')
    target.write_text(
        "/* Fitted with model/fit_contacts.py using only gossardt/tt_rackets data/train.\n"
        "   Source data copyright (c) 2026 Thomas Gossard, MIT. */\n"
        "(() => {\n  const data = " + payload + ";\n"
        "  if (typeof window !== 'undefined') window.RubberContactData = data;\n"
        "  if (typeof module !== 'undefined' && module.exports) module.exports = data;\n"
        "})();\n", encoding="utf-8")


if __name__ == "__main__":
    main()
