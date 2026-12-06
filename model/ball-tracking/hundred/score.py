"""Score native-frame annotations against captures from the browser's default import."""
import argparse
import bisect
import csv
import itertools
import json
import math
from collections import defaultdict
from pathlib import Path

CORNERS = ("near_left", "near_right", "far_right", "far_left")
HERE = Path(__file__).resolve().parent


def projected(samples, t):
    if not samples or not samples[0][0] - 0.0001 <= t <= samples[-1][0] + 0.0001:
        return None
    i = bisect.bisect_left(samples, t, key=lambda p: p[0])
    if i in (0, len(samples)):
        return samples[min(i, len(samples) - 1)][1:]
    a, b = samples[i - 1:i + 1]
    fraction = (t - a[0]) / (b[0] - a[0])
    return [a[j] + fraction * (b[j] - a[j]) for j in (1, 2)]


def score(case, labels, capture):
    qa = capture["qa"]
    page = capture["page"]
    display_width = case.get("display_width", case["width"])
    display_height = case.get("display_height", case["height"])
    def coded_pixels(uv):
        # Native annotations index the coded raster. HTMLVideoElement and its
        # overlay use the independently checked presentation aspect ratio.
        return [(uv[0] + .5) * case["width"] / display_width - .5,
                (uv[1] + .5) * case["height"] / display_height - .5]

    if (capture["sha256"] != case["sha256"] or capture["errors"] or capture["writes"]
            or page["progress"] != "100%" or page["backend"] != "ai" or page["tableBackend"] != "ai"
            or page["width"] != display_width or page["height"] != display_height
            or len(qa["ranges"]) != len(qa["cameras"])):
        raise ValueError(f"Invalid browser capture for {case['bvid']}")
    dx, dy = case.get("crop_x", 0), case.get("crop_y", 0)
    diag = math.hypot(case.get("source_width", case["width"]), case.get("source_height", case["height"]))
    radius = max(3, diag * 0.0082)
    result = dict(bvid=case["bvid"], split=case["split"], radius_px=round(radius, 2),
                  positive=0, center_hit=0, outside_crop=0, negative=0, false_on_negative=0,
                  held_or_stationary=0, detected_held_or_stationary=0, unresolved=0, projection_covered=0,
                  projection_hit=0, accepted_projection_hit=0, table_labels=0, shape_good=0,
                  named_corners_good=0, wrong_metric_quad=0, no_metric_quad=0, plane_shape_good=0,
                  metric_max_px="", shape_max_px="", segments_3d=len(qa["fits"]),
                  accepted_segments=sum(bool(f.get("accepted")) for f in qa["fits"]))
    corners = {}
    for r in labels:
        t = float(r["t"])
        status = r["status"]
        xy = (float(r["u"]) - dx, float(r["v"]) - dy) if r["u"] else None
        inside = xy and 0 <= xy[0] < case["width"] and 0 <= xy[1] < case["height"]
        if r["landmark"] in CORNERS:
            if inside:
                corners[r["landmark"]] = xy
                table_t = t
            continue
        observed = [p for p in qa["points"] if abs(p["t"] - t) <= 0.003]
        if status == "no_in_play_ball":
            result["negative"] += 1
            result["false_on_negative"] += bool(observed)
        elif status in ("held_ball", "stationary_ball"):
            result["held_or_stationary"] += 1
            result["detected_held_or_stationary"] += bool(observed)
        elif status != "visible":
            result["unresolved"] += 1
        elif not inside:
            result["outside_crop"] += 1
        else:
            result["positive"] += 1
            result["center_hit"] += any(math.dist(coded_pixels((p["u"], p["v"])), xy) <= radius for p in observed)
            projections = [(p, f) for f in qa["fits"] if (p := projected(f["samples"], t)) is not None]
            result["projection_covered"] += bool(projections)
            matches = [f for p, f in projections if math.dist(coded_pixels(p), xy) <= radius]
            result["projection_hit"] += bool(matches)
            result["accepted_projection_hit"] += any(f.get("accepted") for f in matches)
    result["table_labels"] = len(corners)
    if len(corners) == 4:
        # The studio includes its start frame and gives the cut frame to the new shot.
        shots = list(zip(qa["ranges"], qa["cameras"]))
        camera = next((c for r, c in reversed(shots)
                       if r["from"] <= table_t + 1e-9 < r["to"]), None)
        is_metric = bool(camera and camera.get("ok"))
        result["no_metric_quad"] = int(not is_metric)
        candidate = camera.get("corners") if camera else None
        if candidate and len(candidate) == 4:
            candidate = [coded_pixels(p) for p in candidate]
            truth = [corners[c] for c in CORNERS]
            def errors(points):
                return [math.dist(a, b) for a, b in zip(points, truth)]
            def good(err):
                return sum(err) / 4 <= 0.006 * diag and max(err) <= 0.012 * diag
            # A geometry-only score allows the eight cyclic orderings. The named score
            # checks the app's actual coordinate axes and preserves near/far semantics.
            alternatives = [points[i:] + points[:i] for points in (candidate, candidate[::-1]) for i in range(4)]
            candidates = [errors(a) for a in alternatives]
            best = min(candidates, key=lambda e: (not good(e), sum(e)))
            named = errors(candidate)
            if is_metric:
                result.update(shape_good=int(good(best)), named_corners_good=int(good(named)),
                              wrong_metric_quad=int(not good(best)),
                              metric_max_px=round(max(named), 2), shape_max_px=round(max(best), 2))
            if camera.get("plane") and (is_metric or camera.get("reason") == "weak-perspective") and good(best):
                result["plane_shape_good"] = 1
        elif is_metric:
            result["wrong_metric_quad"] = 1
    return result


def cases(path, crop):
    if path.suffix != ".csv":
        return [json.loads(line) for line in path.read_text().splitlines()]
    rows = []
    with path.open(encoding="utf-8-sig") as source:
        for entry in csv.DictReader(source):
            width, height = (int(entry[f"source_{k}_px"]) for k in ("width", "height"))
            case = dict(bvid=entry["bvid"], split=entry["split"], width=width, height=height,
                        sha256=entry["clip_sha256"], source_width=width, source_height=height)
            if crop:
                case.update(sha256=entry["crop_sha256"], crop_x=int(entry["crop_x_px"]),
                            crop_y=int(entry["crop_y_px"]), width=int(entry["crop_width_px"]),
                            height=int(entry["crop_height_px"]))
            prefix = "crop" if crop else "source"
            case["display_width"] = int(entry.get(f"{prefix}_display_width_px") or case["width"])
            case["display_height"] = int(entry.get(f"{prefix}_display_height_px") or case["height"])
            rows.append(case)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Public sources.csv or local clips.jsonl / crops.jsonl")
    parser.add_argument("captures", type=Path, help="Directory of <BV>.json default-import captures")
    parser.add_argument("output_csv", type=Path)
    parser.add_argument("--crop", action="store_true", help="Use crop geometry from the public CSV")
    parser.add_argument("--labels", type=Path, default=HERE / "labels.csv")
    parser.add_argument("--split", choices=["development", "sealed"])
    parser.add_argument("--ball-sample-prefix", help="Restrict ball scoring to a sample_method prefix, e.g. fixed")
    args = parser.parse_args()
    by_clip = defaultdict(list)
    with args.labels.open(encoding="utf-8-sig") as source:
        for r in csv.DictReader(source):
            if (args.ball_sample_prefix and r["landmark"] == "ball_center"
                    and not r.get("sample_method", "").startswith(args.ball_sample_prefix)):
                continue
            by_clip[r["bvid"]].append(r)
    results = []
    for case in cases(args.manifest, args.crop):
        key = case["bvid"]
        if args.split and case["split"] != args.split:
            continue
        if not by_clip[key]:
            raise ValueError(f"No labels for {key}")
        capture = json.loads((args.captures / f"{key}.json").read_text())
        results.append(score(case, by_clip[key], capture))
    with args.output_csv.open("w", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=results[0], lineterminator="\n")
        writer.writeheader()
        writer.writerows(results)
    for split, group in itertools.groupby(sorted(results, key=lambda r: r["split"]), key=lambda r: r["split"]):
        rows = list(group)
        totals = {k: sum(r[k] for r in rows) for k in rows[0] if k not in
                  ("bvid", "split", "radius_px", "metric_max_px", "shape_max_px", "table_labels")}
        fractions = [r["center_hit"] / r["positive"] for r in rows if r["positive"]]
        print(json.dumps(dict(split=split, sources=len(rows), full_table=sum(r["table_labels"] == 4 for r in rows),
                              positive_sources=len(fractions), macro_center=round(sum(fractions)/len(fractions), 4)
                              if fractions else None, **totals), ensure_ascii=False))


if __name__ == "__main__":
    main()
