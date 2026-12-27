"""Score paired Chrome imports of the same local, silent Bilibili excerpts."""
import argparse
import bisect
import csv
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def projected(samples, t):
    if not samples or t < samples[0][0] - .0001 or t > samples[-1][0] + .0001:
        return None
    i = bisect.bisect_left(samples, t, key=lambda p: p[0])
    if i == 0 or i == len(samples):
        return samples[min(i, len(samples) - 1)][1:]
    a, b = samples[i - 1:i + 1]
    f = (t - a[0]) / (b[0] - a[0])
    return [a[j] + f * (b[j] - a[j]) for j in (1, 2)]


def corners_match(corners, label, diag):
    # x0-x1 and x2-x3 are end lines. A side line cannot become an end line.
    truth = {k: (float(label[f"x{k}"]), float(label[f"y{k}"]))
             for k in range(4) if label[f"x{k}"] != ""}
    if len(truth) < 2 or (label["table"] == "visible" and len(truth) != 4):
        raise ValueError(f"Insufficient labelled corners for {label['bvid']}")
    for order in ((0, 1, 2, 3), (2, 3, 0, 1), (1, 0, 3, 2), (3, 2, 1, 0)):
        errors = [math.dist(corners[order[k]], pt) for k, pt in truth.items()]
        if sum(errors) / len(errors) <= .006 * diag and max(errors) <= .012 * diag:
            return True
    return False


def score(case, labels, report):
    page, qa = report["page"], report["qa"]
    w, h = int(case["width"]), int(case["height"])
    n = int(case["frames"])
    if (case["clip_sha256"] != report["sha256"] or page["progress"] != "100%" or
            page["backend"] != "ai" or page["tableBackend"] != "ai" or page["detector"] != "ai" or
            len(report["times"]) != n or len(report["frames"]) != n or qa["inputFrames"] != n or
            len(qa["ranges"]) != len(qa["cameras"])):
        raise ValueError(f"Invalid import for {case['bvid']}")
    diag = math.hypot(w, h)
    radius = max(3, .0082 * diag)
    if sum(r["source"] == "fixed" for r in labels) != 1:
        raise ValueError(f"Expected one table check for {case['bvid']}")

    def raster(p):
        # Browser coordinates refer to the display aspect ratio of the MP4.
        return ((p[0] + .5) * w / page["width"] - .5, (p[1] + .5) * h / page["height"] - .5)

    out = dict(clips=1, frames=n, visible=0, hit=0, wrong=0, missed=0,
               empty=0, false_ball=0, projection=0, projection_hit=0, accepted_hit=0,
               tables=0, correct=0, wrong_camera=0, uncalibrated=0, absent=0, false_table=0,
               partial=0, partial_match=0, partial_wrong=0, partial_uncalibrated=0,
               clips_with_fit=int(bool(qa["fits"])), fits=len(qa["fits"]),
               accepted=sum(bool(f.get("accepted")) for f in qa["fits"]),
               depth_retries=sum(bool(f.get("depthOffset")) for f in qa["fits"]))
    for r in labels:
        i, t = int(r["frame"]), float(r["t"])
        if abs(report["times"][i] - t) > .003:
            raise ValueError(f"Frame timing mismatch for {case['bvid']} frame {i}")
        p = report["frames"][i]
        if r["ball"] == "none":
            out["empty"] += 1
            out["false_ball"] += int(p is not None)
        if r["ball"] == "visible":
            target = float(r["u"]), float(r["v"])
            out["visible"] += 1
            out["missed" if p is None else "hit" if math.dist(raster(p), target) <= radius else "wrong"] += 1
            projections = [(raster(x), f) for f in qa["fits"]
                           if (x := projected(f["samples"], t)) is not None]
            matched = [f for x, f in projections if math.dist(x, target) <= radius]
            out["projection"] += int(bool(projections))
            out["projection_hit"] += int(bool(matched))
            out["accepted_hit"] += int(any(f.get("accepted") for f in matched))
        if r["source"] != "fixed":
            continue
        # A cut starts the new shot. Score only its camera, once per BV.
        camera = next((c for a, c in zip(qa["ranges"], qa["cameras"])
                       if a["from"] <= t + 1e-9 < a["to"] and c["ok"]), None)
        if r["table"] == "none":
            out["absent"] = 1
            out["false_table"] = int(bool(camera))
        if r["table"] == "partial" and sum(bool(r[f"x{k}"]) for k in range(4)) >= 2:
            # Visible corners constrain this view but cannot validate hidden geometry.
            out["partial"] = 1
            if not camera:
                out["partial_uncalibrated"] = 1
            else:
                match = corners_match(list(map(raster, camera["corners"])), r, diag)
                out["partial_match" if match else "partial_wrong"] = 1
        if r["table"] != "visible":
            continue
        out["tables"] = 1
        if not camera:
            out["uncalibrated"] = 1
            continue
        correct = corners_match(list(map(raster, camera["corners"])), r, diag)
        out["correct" if correct else "wrong_camera"] = 1
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("captures", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--metadata", type=Path, default=HERE, help="Directory with sources.csv and labels.csv")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--split", choices=["dev", "check", "audit", "test"])
    group.add_argument("--initial", action="store_true", help="Only the initial 119 clips, before the audit")
    args = parser.parse_args()
    labels = defaultdict(list)
    for label in read_csv(args.metadata / "labels.csv"):
        labels[label["bvid"]].append(label)
    totals, rows = defaultdict(Counter), []
    versions = set()
    for case in read_csv(args.metadata / "sources.csv"):
        bv, split = case["bvid"], case["split"]
        if (args.split and split != args.split) or (args.initial and split not in ("dev", "check")):
            continue
        report = json.loads((args.captures / (bv + ".json")).read_text(encoding="utf-8"))
        versions.add(json.dumps(report["assets"], sort_keys=True))
        result = score(case, labels[bv], report)
        totals[split].update(result)
        rows.append(dict(bvid=bv, split=split, **result))
    if len(versions) != 1:
        raise ValueError("Expected one consistent build across all clips")
    with args.output.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    for split, counts in totals.items():
        visible = [r for r in rows if r["split"] == split and r["visible"]]
        counts["sources_with_ball"] = len(visible)
        if visible:
            for k in ("hit", "projection_hit"):
                counts[k + "_macro"] = round(sum(r[k] / r["visible"] for r in visible) / len(visible), 5)
    print(json.dumps(totals, indent=2))


if __name__ == "__main__":
    main()
