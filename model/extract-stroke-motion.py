"""Summarize Tabrizi et al. v2 racket gyroscope records (DOI 10.17632/b7bc9y232m.2).

Usage: python3 model/extract-stroke-motion.py /path/to/Raw.zip /path/to/Processed.zip
Prints the three participant-weighted summaries embedded in stroke-motion-data.js.
Download the original two files at https://data.mendeley.com/datasets/b7bc9y232m/2.
No frames, coach scores, or individual participant records are shipped in the app.
"""
import csv
import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path
from statistics import median
from zipfile import ZipFile

SHA = ["64baca9a17db0ba55f9a6eb9dd6edfdb2470688b177559cd002f83e6bb2e0abb",
       "cbda3e7195dad3eaf97a69bec13b0f8babb41ca5323f0c1cfb20926ecb990b99"]
TYPES = {"TOP": ("TOPSPIN", "loop"), "PUSH": ("PUSH", "push"), "BASIC": ("BASIC", "drive")}


def interp(curve, i):
    lo, hi = math.floor(i), math.ceil(i)
    return curve[lo] + (i - lo) * (curve[hi] - curve[lo])


def curve_summary(rows):
    if len(rows) < 9 or any(len(row) != 14 for row in rows):
        return None
    frames = [float(row[0]) for row in rows]
    if any(b-a != 1 for a, b in zip(frames, frames[1:])):
        return None
    # Table 1 of Tabrizi et al., Data in Brief 33 (2020), 106504.
    angular = [math.hypot(*map(float, row[8:11])) for row in rows]
    if not all(map(math.isfinite, angular)):
        return None
    smoothed = [median(angular[max(0, i-1):i+2]) for i in range(len(angular))]
    peak = max(smoothed)
    if peak <= 0:
        return None
    left = smoothed.index(peak)
    # Middle of the first contiguous plateau at maximum angular speed.
    right = left
    while right+1 < len(smoothed) and smoothed[right+1] == peak:
        right += 1
    center = (left+right)/2
    before, after = center, len(rows)-1-center
    if min(before, after) < 4:
        return None
    indices = [center + before*i/4 for i in range(-4, 0)]
    indices += [center + after*i/4 for i in range(5)]
    return [before/100, after/100, peak, *(interp(smoothed, i)/peak for i in indices)]


def quantile(values, p):
    return interp(sorted(values), p*(len(values)-1))


def summarize(raw, cleaned):
    names = set(cleaned.namelist())
    by_stroke = defaultdict(lambda: defaultdict(list))
    scores = csv.DictReader(raw.read("Raw/Samples-Scores/Samples-Scores.csv").decode().splitlines())
    for row in scores:
        player = row["Player"]
        if not player.startswith("P"):  # Professional sheet in Players-Level.xlsx.
            continue
        number = row["# "].strip()
        folder, stroke = TYPES[row["Stroke"].strip().upper()]
        if f"Processed/{folder}/{number}.csv" not in names:
            continue
        lines = raw.read(f"Raw/Sensory-Data/{number}.csv").decode().splitlines()
        result = curve_summary(list(csv.reader(lines)))
        if result:
            by_stroke[stroke][player].append(result)
    output = {}
    for stroke, players in sorted(by_stroke.items()):
        medians = [[median(col) for col in zip(*trials)] for trials in players.values()]
        before, after, peak, *activity = map(median, zip(*medians))
        output[stroke] = dict(
            trials=sum(map(len, players.values())), players=len(players),
            windowMs=[round(1000*before, 1), round(1000*after, 1)],
            peakDps=round(peak, 1),
            peakIqrDps=[round(quantile([r[2] for r in medians], q), 1) for q in (.25, .75)],
            activity=[round(v, 4) for v in activity])
    return output


if __name__ == "__main__":
    paths = [Path(name) for name in sys.argv[1:]]
    if len(paths) != 2 or [hashlib.sha256(p.read_bytes()).hexdigest() for p in paths] != SHA:
        raise SystemExit("Supply Raw.zip, then Processed.zip, from dataset version 2.")
    with ZipFile(paths[0]) as raw, ZipFile(paths[1]) as cleaned:
        print(json.dumps(summarize(raw, cleaned), indent=2))
