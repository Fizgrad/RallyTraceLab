"""Extract the reviewed and timing triplets from the original resolution, exact-time video cuts."""

import argparse
import csv
import hashlib
import subprocess
from collections import defaultdict
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent


def read_rows(name):
    with (HERE / name).open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--previous-root",
        type=Path,
        required=True,
        help="Earlier 100-source dataset root containing clips/",
    )
    p.add_argument(
        "--new-root",
        type=Path,
        required=True,
        help="New 200-source dataset root containing clips/",
    )
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    groups = defaultdict(list)
    for row in read_rows("exposures.csv"):
        groups[row["bvid"]].append(row)
    timing = read_rows("timing-inputs.csv")
    benchmark = {}
    args.output.mkdir(parents=True, exist_ok=True)
    for source in read_rows("sources.csv"):
        bvid = source["bvid"]
        base = (
            args.previous_root
            if source["collection"] == "previous-100"
            else args.new_root
        )
        video = base / source["file"]
        if hashlib.sha256(video.read_bytes()).hexdigest() != source["clip_sha256"]:
            raise ValueError(f"Clip SHA-256 differs for {bvid}")
        pixels = subprocess.check_output(
            [
                args.ffmpeg,
                "-v",
                "error",
                "-threads",
                "1",
                "-i",
                str(video),
                "-an",
                "-vf",
                "scale=480:270:flags=area,format=gray",
                "-vsync",
                "0",
                "-threads",
                "1",
                "-pix_fmt",
                "gray",
                "-f",
                "rawvideo",
                "pipe:1",
            ]
        )
        images = np.frombuffer(pixels, np.uint8).reshape(-1, 270, 480)
        idx = [
            [int(r[k]) for k in ("previous_frame", "center_frame", "following_frame")]
            for r in groups[bvid]
        ]
        np.save(args.output / f"{bvid}.npy", images[idx])
        for i, row in enumerate(timing):
            if row["bvid"] == bvid:
                benchmark[i] = images[
                    [int(row[k]) for k in ("first", "middle", "last")]
                ]
    samples = args.output / "latency-inputs.bin"
    np.stack([benchmark[i] for i in range(len(timing))]).tofile(samples)
    print(
        f"{sum(map(len, groups.values()))} reviewed triplets, {len(timing)} timing inputs"
    )
    print("Timing input SHA-256", hashlib.sha256(samples.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
