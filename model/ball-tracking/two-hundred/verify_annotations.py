"""Check the public native coordinates and frame times independently of browser detections."""
import csv
import hashlib
from collections import Counter, defaultdict
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def records(filename):
    with (ROOT / filename).open(encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source))


def check():
    sources = {row["bvid"]: row for row in records("sources.csv")}
    times = {}
    for row in records("timestamps.csv"):
        bv = row["bvid"]
        source = sources[bv]
        ticks = list(map(int, row["clip_pts"].split(",")))
        if (bv in times or row["time_base"] != source["source_time_base"] or ticks[0] != 0
                or len(ticks) != int(source["decoded_frames"]) or any(a >= b for a, b in zip(ticks, ticks[1:]))
                or hashlib.sha256(row["clip_pts"].encode("ascii")).hexdigest() != source["frame_pts_sha256"]):
            raise ValueError(f"Inconsistent presentation timestamps in {bv}")
        times[bv] = ticks

    seen = set()
    corner_frames = defaultdict(dict)
    visible = Counter()
    corners = {"far_left", "far_right", "near_left", "near_right"}
    for row in records("labels.csv"):
        bv, frame, landmark = row["bvid"], int(row["frame"]), row["landmark"]
        key = (bv, frame, landmark)
        if key in seen or frame < 0 or landmark not in corners | {"ball_center"}:
            raise ValueError(f"Invalid annotation identity {key}")
        seen.add(key)
        source = sources[bv]
        expected = times[bv][frame] * Fraction(source["source_time_base"])
        if abs(Fraction(row["t"]) - expected) > Fraction(2, 1_000_000):
            raise ValueError(f"Annotation time differs from the recorded exposure {key}")
        u, v = row["u"], row["v"]
        if bool(u) != bool(v) or row["status"] == "visible" and not u:
            raise ValueError(f"Inconsistent visible coordinates {key}")
        if u and not (0 <= float(u) < int(source["source_width_px"])
                      and 0 <= float(v) < int(source["source_height_px"])):
            raise ValueError(f"Annotation outside the original coded raster {key}")
        if landmark in corners:
            if landmark in corner_frames[bv]:
                raise ValueError(f"Duplicate reference for {landmark} in {bv}")
            corner_frames[bv][landmark] = frame
        if row["status"] == "visible":
            visible[landmark] += 1
    if set(times) != sources.keys() or {bv for bv, _, _ in seen} != sources.keys():
        raise ValueError("Source coverage differs between the manifests")
    for bv in sources:
        refs = corner_frames[bv]
        if refs.keys() != corners or len(set(refs.values())) != 1:
            raise ValueError(f"Expected all four corner records on the same reference frame in {bv}")
    print(f"{len(sources)} videos, {len(seen)} native annotations, {visible['ball_center']} visible ball centres")


if __name__ == "__main__":
    check()
