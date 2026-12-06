"""Prepare the source-separated RGB frames and the three supervised target maps."""

import argparse
import csv
from collections import defaultdict
from pathlib import Path
import subprocess

import cv2
import numpy as np
from PIL import Image


WIDTH, HEIGHT = 256, 144
CORNERS = ("near_left", "near_right", "far_right", "far_left")
CLIP_GROUPS = ("train", "dev", "new", "check")


def targets(corners, mask=None, confirmed_empty=False):
    target = np.zeros((4, HEIGHT, WIDTH), np.uint8)
    valid = [p is not None and np.isfinite(p).all() for p in corners]
    if mask is not None:
        target[0] = mask > 0
    elif all(valid):
        cv2.fillConvexPoly(target[0], np.int32(np.round(corners)), 1)
    # Channel 3 is supervision metadata consumed only during training.
    target[3].fill(int(mask is not None or confirmed_empty or all(valid)))
    for point, visible in zip(corners, valid):
        if visible:
            cv2.circle(target[1], tuple(np.int32(np.round(point))), 2, 1, -1)
    for i, j in ((0, 1), (2, 3)):
        if valid[i] and valid[j]:
            cv2.line(target[2], tuple(np.int32(np.round(corners[i]))),
                     tuple(np.int32(np.round(corners[j]))), 1, 2)
    return target


def prepare_clips(args, dataset, row):
    width, height = int(row["width"]), int(row["height"])
    frame = int(row["frame"])
    image = args.work / "frames" / f"{row['bvid']}-{frame}.png"
    if not image.exists():
        clip = dataset / f"{row['bvid']}.mp4"
        subprocess.run([
            args.ffmpeg, "-v", "error", "-threads", "1", "-i", str(clip),
            "-vf", f"select=eq(n\\,{frame})", "-frames:v", "1",
            "-filter_threads", "1", "-y", str(image),
        ], check=True)
    with Image.open(image) as native:
        if native.size != (width, height):
            raise ValueError(f"Resolution mismatch for {row['bvid']}: {native.size}")
        rgb = np.asarray(native.convert("RGB").resize((WIDTH, HEIGHT), Image.Resampling.BOX))
    corners = [
        [float(row[name + "_u"]) * WIDTH / width, float(row[name + "_v"]) * HEIGHT / height]
        if row[name + "_u"] else None for name in CORNERS
    ]
    return rgb, targets(corners, confirmed_empty=row["confirmed_no_table"] == "1")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--old-clips", required=True, type=Path)
    parser.add_argument("--new-clips", required=True, type=Path)
    parser.add_argument("--opentt", required=True, type=Path,
                        help="Directory containing game_1.npz and game_3.npz")
    parser.add_argument("--synthetic", required=True, type=Path, help="synth_train.npz")
    parser.add_argument("--work", required=True, type=Path)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    (args.work / "frames").mkdir(parents=True, exist_ok=True)
    sets = defaultdict(list)
    with Path(__file__).with_name("samples.csv").open() as f:
        for row in csv.DictReader(f):
            folder = args.old_clips if row["cohort"] == "100" else args.new_clips
            sets[row["role"]].append(prepare_clips(args, folder, row))
    for game in ("game_1", "game_3"):
        with np.load(args.opentt / (game + ".npz")) as source:
            for rgb, mask in zip(source["images"], source["masks"]):
                y = targets([None] * 4, mask)
                y[3].fill(2)  # Only the segmentation label exists for OpenTTGames.
                sets["open"].append((rgb, y))
    with np.load(args.synthetic) as synthetic:
        for rgb, mask, q in zip(synthetic["images"], synthetic["masks"], synthetic["corners"]):
            sets["synth"].append((rgb, targets(q[[0, 3, 2, 1]], mask)))
    for name, samples in sets.items():
        images, labels = zip(*samples)
        np.savez(args.work / (name + ".npz"), x=np.asarray(images), y=np.asarray(labels))


if __name__ == "__main__":
    main()
