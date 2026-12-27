"""Prepare five distinct exposures per annotated frame. Only dev and check enter this cache."""

import argparse
import csv
import hashlib
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np


HERE = Path(__file__).resolve().parent
LABELS = HERE.parent / "highlights"
SPLITS = ("dev", "check")


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def repeated(a, b, older):
    """Match the browser's sameExposure test, including dispersed compression noise."""
    diff = cv2.absdiff(a, b)
    count = np.count_nonzero(diff > 8)
    if count <= 4:
        return diff.mean() < 0.6
    if older is None or count > diff.size * 0.004 or np.count_nonzero(diff > 28) > 4:
        return False
    if diff.mean() > 0.30:
        return False
    patches = []
    for y, x in np.argwhere(diff > 8):
        if not any(abs(x - i) < 18 and abs(y - j) < 18 for i, j in patches):
            patches.append((x, y))
            if len(patches) == 3:
                prev = cv2.absdiff(b, older)
                return np.count_nonzero(prev > 8) > count * 5 and prev.sum() > diff.sum() * 4
    return False


def exposures(path, labels, size):
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
    if not cap.isOpened():
        raise OSError(path)
    fps = cap.get(cv2.CAP_PROP_FPS)
    images, indices, group = [], [], {}
    try:
        for i in range(max(labels) + 21):
            ok, frame = cap.read()
            if not ok:
                break
            if frame.shape[:2] != size[::-1]:
                raise ValueError(f"Unexpected size for {path}")
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            gray = cv2.resize(gray, (480, 270), interpolation=cv2.INTER_AREA)
            older = images[-2] if len(images) >= 2 and fps > 42 and i - indices[-1] < fps * .06 else None
            if not images or not repeated(gray, images[-1], older):
                images.append(gray)
                indices.append(i)
            group[i] = len(images) - 1
            if i >= max(labels) and group[i] >= group[max(labels)] + 2:
                break
    finally:
        cap.release()
    for i, xy in labels.items():
        if i not in group:
            raise ValueError(f"Missing frame {i} in {path}")
        j = group[i]
        if 2 <= j < len(images) - 2:
            yield np.stack(images[j-2:j+3]), i, indices[j], xy


def save(path, split, examples):
    images, frame, exposure, xy, size, bvid = map(np.asarray, zip(*examples))
    np.savez(path / (split + ".npz"), split=split, images=images, frame=frame,
             exposure=exposure, xy=xy, size=size, bvid=bvid)
    print(split, len(examples), "labels,", len(set(zip(bvid, exposure))),
          "exposures,", len(set(bvid)), "clips", flush=True)


def labelled_examples(folder, metadata, split):
    sources = {s["bvid"]: s for s in read_rows(metadata / "sources.csv") if s["split"] == split}
    labels = defaultdict(dict)
    for r in read_rows(metadata / "labels.csv"):
        if r["bvid"] not in sources or r["ball"] not in ("visible", "none"):
            continue
        xy = (float(r["u"]), float(r["v"])) if r["ball"] == "visible" else (-1., -1.)
        labels[r["bvid"]][int(r["frame"])] = xy
    for key, src in sources.items():
        if key not in labels:
            continue
        clip = folder / (key + ".mp4")
        if hashlib.sha256(clip.read_bytes()).hexdigest() != src["clip_sha256"]:
            raise ValueError(f"Unexpected video digest for {key}")
        size = int(src["width"]), int(src["height"])
        for row in exposures(clip, labels[key], size):
            yield (*row, size, key)


def racketvision(folder, out):
    labels = defaultdict(dict)
    for r in read_rows(HERE.parents[2] / "tests" / "fixtures" / "racketvision-ball.csv"):
        key = "match" + r["match"] + "_000"
        labels[key][int(r["frame"])] = (float(r["x"]), float(r["y"])) if int(r["visible"]) else (-1., -1.)
    examples = []
    for key, rows in labels.items():
        size = 1920, 1080
        examples.extend((*row, size, key) for row in exposures(folder / (key + ".mp4"), rows, size))
    save(out, "racketvision", examples)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clips", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--racketvision", type=Path, help="Optional external validation clips")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    cv2.setNumThreads(1)
    cv2.ocl.setUseOpenCL(False)
    for split in SPLITS:
        save(args.output, split, list(labelled_examples(args.clips, LABELS, split)))
    if args.racketvision:
        racketvision(args.racketvision, args.output)
