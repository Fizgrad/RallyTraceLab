"""Check stationary cameras across the whole clip using saved browser capture JSON."""

import argparse
import csv
import json
import math
from pathlib import Path

LABELS = Path(__file__).resolve().parents[1] / "model/ball-tracking/hundred"
CORNERS = ("near_left", "near_right", "far_right", "far_left")
CLIPS = ("BV1ht4y1a7qh", "BV16W4y1v7E5", "BV16M411w79J")


def labels_for(filename, clip):
    with (LABELS / filename).open() as file:
        return [row for row in csv.DictReader(file) if row["bvid"] == clip and row["u"]]


def distance(corners, row):
    point = float(row["u"]), float(row["v"])
    if row["landmark"] in CORNERS:
        return math.dist(point, corners[CORNERS.index(row["landmark"])])
    if row["landmark"] != "left_sideline_sample":
        raise ValueError(row["landmark"])
    (u, v), (x, y) = corners[0], corners[3]
    t = ((point[0]-u)*(x-u)+(point[1]-v)*(y-v))/((x-u)**2+(y-v)**2)
    t = max(0, min(1, t))
    return math.dist(point, (u+t*(x-u), v+t*(y-v)))


def check(directory, clip):
    data = json.loads((directory / (clip + ".json")).read_text())
    qa = data["qa"]
    ranges = list(zip(qa["ranges"], qa["cameras"], strict=True))
    # These three sources were manually checked for a stationary table / single shot.
    # Test *every* accepted range against the independent stationary reference. A wrong
    # initial segment might last less than the time to the first labelled exposure.
    fixed = [r for r in labels_for("labels.csv", clip) if r["landmark"] in CORNERS]
    assert len(fixed) >= 3, (clip, "missing stationary reference")
    end = 0
    for extent, camera in ranges:
        assert abs(extent["from"]-end) < .002, (clip, "coverage gap", extent)
        assert camera["ok"], (clip, "could not maintain this fixed camera", extent)
        end = extent["to"]
        for row in fixed:
            error = distance(camera["corners"], row)
            assert error <= 5, (clip, extent, row["landmark"], error)
    assert abs(end-data["page"]["duration"]) < .002, (clip, end, "incomplete coverage")
    for row in labels_for("table-startup-development.csv", clip):
        t = float(row["t"])
        camera = next(c for r, c in ranges if r["from"] <= t < r["to"])
        error = distance(camera["corners"], row)
        assert error <= 2*float(row["uncertainty_px"]), (clip, t, row["landmark"], error)
    print(f"{clip} passed for {end:.3f} s across {len(ranges)} calibrated range(s)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="browser output directory containing <BV>.json")
    args = parser.parse_args()
    for bvid in CLIPS:
        check(args.directory, bvid)
