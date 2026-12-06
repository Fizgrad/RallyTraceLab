"""Compare one normal browser upload with the corresponding native-pixel labels."""
import argparse
import bisect
import csv
import json
import math
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("clip", help="English clip_id in broadcast-clips.csv")
parser.add_argument("capture", type=Path, help="JSON from observe-broadcast.js")
args = parser.parse_args()
folder = Path(__file__).resolve().parent
with (folder / "broadcast-clips.csv").open(encoding="utf-8-sig") as f:
    clips = {row["clip_id"]: row for row in csv.DictReader(f)}
if args.clip not in clips:
    parser.error("Unknown clip. See broadcast-clips.csv.")
clip = clips[args.clip]
with (folder / "broadcast-labels.csv").open(encoding="utf-8-sig") as f:
    labels = [r for r in csv.DictReader(f) if r["clip_id"] == args.clip]
capture = json.loads(args.capture.read_text())
qa = capture.get("qa", capture)
if capture.get("sha256") and capture["sha256"] != clip["clip_sha256"]:
    parser.error("Video SHA-256 does not match the selected clip.")
radius = int(clip["ball_match_radius_px"])
points = qa["points"]
corner_order = ["near_left", "near_right", "far_right", "far_left"]
hits = total = negative_errors = negatives = projected_hits = covered = 0
table = {}


def projected_pixel(samples, t):
    if not samples or t < samples[0][0] - .0001 or t > samples[-1][0] + .0001:
        return None
    i = bisect.bisect_left([sample[0] for sample in samples], t)
    if i == 0 or i == len(samples):
        return samples[min(i, len(samples) - 1)][1:]
    a, b = samples[i - 1:i + 1]
    f = (t - a[0]) / (b[0] - a[0])
    return [a[k] + f * (b[k] - a[k]) for k in (1, 2)]


for row in labels:
    t, mark = float(row["clip_pts_s"]), row["landmark"]
    if mark == "ball_center":
        nearest = min(points, key=lambda p: abs(p["t"] - t), default=None)
        matched = nearest is not None and abs(nearest["t"] - t) <= .003
        if row["status"] == "no_in_play_ball":
            negatives += 1
            negative_errors += matched
        elif row["status"] == "visible":
            total += 1
            uv = [float(row["u_px"]), float(row["v_px"])]
            hits += matched and math.dist(uv, [nearest["u"], nearest["v"]]) <= radius
            projections = [p for fit in qa["fits"] if (p := projected_pixel(fit["samples"], t)) is not None]
            if projections:
                covered += 1
                projected_hits += min(math.dist(uv, p) for p in projections) <= radius
    elif mark in corner_order and row["u_px"] and row["v_px"]:
        camera = next((c for r, c in zip(qa["ranges"], qa["cameras"]) if r["from"] <= t < r["to"]), None)
        error = None
        if camera and camera["ok"]:
            error = round(math.dist(camera["corners"][corner_order.index(mark)],
                                    [float(row["u_px"]), float(row["v_px"])]), 2)
        table.setdefault(t, {})[mark] = error
print(json.dumps(dict(clip=args.clip, radiusPx=radius, visibleLabels=total, centerHits=hits,
                      negativeFrames=negatives, falseOnNegative=negative_errors, projectedCoverage=covered,
                      projectedHits=projected_hits, cornerErrorsPx=table), indent=2))
