"""Summarise paired browser scores by video, keeping crops and source splits separate."""
import argparse
import csv
import json
import random
import statistics
from pathlib import Path


def load(path, split):
    with path.open(encoding="utf-8") as stream:
        result = {}
        for row in csv.DictReader(stream):
            if row["split"] != split:
                continue
            key = row["bvid"]
            if key in result:
                raise ValueError(f"Duplicate source {key} in {path}")
            result[key] = row
    return result


def compare(before, after):
    if not before or before.keys() != after.keys():
        raise ValueError("Paired views must cover the same nonempty set of source videos")
    result = {"sources": len(before)}
    for field in ("center_hit", "projection_hit", "accepted_projection_hit", "false_on_negative",
                  "shape_good", "named_corners_good", "wrong_metric_quad", "no_metric_quad"):
        pairs = []
        for bv in before:
            left, right = before[bv], after[bv]
            for key in ("positive", "negative", "table_labels", "outside_crop"):
                if left[key] != right[key]:
                    raise ValueError(f"Different {key} for {bv}")
            denominator = (int(left["negative"]) if field == "false_on_negative" else
                           int(left["table_labels"] == "4") if field in ("shape_good", "named_corners_good",
                                                                        "wrong_metric_quad", "no_metric_quad") else
                           int(left["positive"]))
            if denominator:
                pairs.append((int(left[field]), int(right[field]), denominator))
        if not pairs:
            continue
        changes = [(b-a)/n for a, b, n in pairs]
        rng = random.Random(200)
        bootstrap = sorted(statistics.mean(rng.choices(changes, k=len(changes))) for _ in range(3000))
        result[field] = dict(before=sum(a for a,b,n in pairs), after=sum(b for a,b,n in pairs),
                             denominator=sum(n for a,b,n in pairs), sources=len(pairs),
                             higher=sum(v>0 for v in changes), equal=changes.count(0),
                             lower=sum(v<0 for v in changes),
                             macro_before=round(statistics.mean(a/n for a,b,n in pairs), 5),
                             macro_after=round(statistics.mean(b/n for a,b,n in pairs), 5),
                             macro_delta_pp=round(100*statistics.mean(changes), 2),
                             source_bootstrap_delta_pp=[round(100*bootstrap[k], 2) for k in (75, 2924)])
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--split", choices=["development", "sealed"], default="sealed")
    args = parser.parse_args()
    print(json.dumps(compare(load(args.before, args.split), load(args.after, args.split)), indent=2))
