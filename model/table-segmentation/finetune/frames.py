"""TableNet examples from the frame-indexed highlights annotations."""
import csv
import hashlib
from pathlib import Path

import cv2
import numpy as np

W, H = 256, 144
HIGHLIGHTS = Path(__file__).resolve().parents[2] / "ball-tracking" / "highlights"


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def examples(directory, split, metadata=HIGHLIGHTS):
    labels = {r["bvid"]: r for r in rows(metadata / "labels.csv") if r["source"] == "fixed"}
    for source in rows(metadata / "sources.csv"):
        if source["split"] != split:
            continue
        bv = source["bvid"]
        label = labels[bv]
        # Missing corners are not negatives. Do not create labels by extrapolating.
        if label["table"] not in ("none", "visible"):
            continue
        path = directory / (bv + ".mp4")
        if hashlib.sha256(path.read_bytes()).hexdigest() != source["clip_sha256"]:
            raise ValueError(f"Wrong input for {bv}")
        video = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
        try:
            for _ in range(int(label["frame"]) + 1):
                if not video.grab():
                    raise ValueError(f"Could not decode {bv}")
            ok, frame = video.retrieve()
        finally:
            video.release()
        w, h = int(source["width"]), int(source["height"])
        if not ok or frame.shape[:2] != (h, w):
            raise ValueError(f"Unexpected size for {bv}")
        q = None
        if label["table"] == "visible":
            q = np.array([(float(label[f"x{k}"]), float(label[f"y{k}"])) for k in range(4)])
            q = (q + .5) * [W / w, H / h] - .5
        yield bv, cv2.resize(frame, (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1].copy(), q


def mask(corners):
    # Area coverage of each input pixel, including the outer painted lines.
    y = np.zeros((4 * H, 4 * W), np.uint8)
    if corners is not None:
        cv2.fillConvexPoly(y, np.int32(np.round((corners + .5) * 4 - .5)), 255)
    return cv2.resize(y, (W, H), interpolation=cv2.INTER_AREA)


def transform(image, q, rng):
    # Sometimes move a table edge across the frame boundary. Mirror padding
    # would introduce a second table sharing the same edge.
    angle = rng.uniform(-5, 5)
    mat = cv2.getRotationMatrix2D(((W - 1) / 2, (H - 1) / 2), angle, rng.uniform(.88, 1.45))
    mat[0, :2] *= rng.uniform(.78, 1.25)
    if rng.random() < .5:
        mat[0] *= -1
        mat[0, 2] += W - 1
    mat[:, 2] += rng.uniform([-.12 * W, -.15 * H], [.12 * W, .15 * H])
    if q is not None:
        q = q @ mat[:, :2].T + mat[:, 2]
        if rng.random() < .4:
            x = int(rng.integers(2))
            anchor = q[:, 0].max() if x else q[:, 0].min()
            shift = (W - 1 if x else 0) + (1 if x else -1) * rng.uniform(1, 28) - anchor
            mat[0, 2] += shift
            q[:, 0] += shift
    border = tuple(map(int, rng.integers(5, 110, 3)))
    a = cv2.warpAffine(image, mat, (W, H), borderValue=border)
    if q is not None and rng.random() < .35:
        # A player can hide the corner without changing the target footprint.
        x, y = np.int32(q[rng.integers(4)])
        cv2.ellipse(a, (int(x), int(y)), (int(rng.integers(4, 17)), int(rng.integers(10, 39))),
                    float(rng.uniform(-25, 25)), 0, 360, tuple(map(int, rng.integers(10, 220, 3))), -1)
    gain = rng.uniform(.76, 1.19) * rng.uniform(.88, 1.12, 3)
    lut = (np.arange(256)[:, None] * gain + rng.uniform(-15, 15)).clip(0, 255).astype(np.uint8)
    return cv2.LUT(a, lut.reshape(256, 1, 3)), mask(q)


def evaluate(samples, model):
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    session = ort.InferenceSession(str(model), opts, providers=["CPUExecutionProvider"])
    stats = {"full": [], "crop": [], "empty": []}
    for _, im, q in samples:
        def compare(a, p, group):
            x = a.transpose(2, 0, 1)[None]
            pred = session.run(["mask"], {"image": x})[0][0, 0] >= 0
            if p is None:
                stats["empty"].append(pred.mean())
                return
            truth = mask(p) >= 128
            stats[group].append((pred & truth).sum() / max(1, (pred | truth).sum()))

        compare(im, q, "full")
        if q is not None:
            for side in (0, 1):
                x = int(round(np.max(q[:, 0]) - 7 if side else np.min(q[:, 0]) + 7))
                l, r = (0, x) if side else (x, W)
                crop = cv2.resize(im[:, l:r], (W, H), interpolation=cv2.INTER_LINEAR)
                compare(crop, (q + .5 - [l, 0]) * [W / (r - l), 1] - .5, "crop")
    return {key: (len(vals), round(float(np.mean(vals)), 5)) for key, vals in stats.items() if vals}


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("clips", type=Path)
    parser.add_argument("models", nargs="+", type=Path)
    parser.add_argument("--metadata", type=Path, default=HIGHLIGHTS)
    parser.add_argument("--split", default="check")
    args = parser.parse_args()
    data = list(examples(args.clips, args.split, args.metadata))
    for candidate in args.models:
        print(candidate.name, evaluate(data, candidate))
