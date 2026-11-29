"""Summarize successive contacts in Extended OpenTTGames (120 frames/s).

Usage: python3 model/extract-rally-cadence.py PATH/TO/table_tennis_data
Source: https://github.com/moamal01/table_tennis_data
Revision: 36471a76b969a0340df59258a813bf8214e68e7c (12 matches).
The annotations are CC BY-NC-SA 4.0. This script outputs descriptive
statistics of the frame intervals. No annotations or video are redistributed.
"""

import json
import re
import sys
import subprocess
from collections import defaultdict
from pathlib import Path
from statistics import median, quantiles

profiles = {"forehand_loop": "loop", "backhand_chop": "chop",
            "backhand_block": "block", "backhand_flick": "flick", "forehand_push": "push"}
stroke = re.compile(r"(left|right)_(forehand|backhand)_(serve|loop|block|push|flick|chop|smash|lob)")
groups = defaultdict(list)
clips = defaultdict(set)
paths = sorted((Path(sys.argv[1]) / "data/raw/game_data").glob("*/*.json"))
if len(paths) != 12:
    raise SystemExit("Expected 12 match files in data/raw/game_data")

for path in paths:
    events = json.loads(path.read_text())
    previous = None
    bounces = 0
    for frame, label in sorted((int(f), v.split()[0]) for f, v in events.items()):
        if label == "net":
            continue
        if label == "bounce":
            bounces += 1
            continue
        hit = stroke.fullmatch(label)
        if not hit:
            # Rally ending, unlabeled event or malformed stroke.
            previous = None
            bounces = 0
            continue
        side, hand, kind = hit.groups()
        profile = profiles.get(f"{hand}_{kind}")
        if previous and profile:
            last_frame, last_side, last_kind = previous
            if last_side != side and bounces == (2 if last_kind == "serve" else 1):
                groups[profile].append((frame - last_frame) * 1000 / 120)
                clips[profile].add(path.stem)
        previous = (frame, side, kind)
        bounces = 0

report = {}
for key, times in sorted(groups.items()):
    quartiles = quantiles(times, n=4, method="inclusive")
    ms = [round(x) for x in (quartiles[0], median(times), quartiles[2])]
    report[key] = {"n": len(times), "clips": len(clips[key]), "ms": ms}
    print(key, len(times), len(clips[key]), *ms)

if "--check" in sys.argv:
    data = Path(__file__).resolve().parents[1] / "dist/assets/stroke-motion-data.js"
    published = subprocess.check_output(
        ["node", "-p", "JSON.stringify(require(process.argv[1]).cadence)", str(data)], text=True
    )
    if report != json.loads(published):
        raise SystemExit("Published stroke intervals differ from the pinned video annotations.")
