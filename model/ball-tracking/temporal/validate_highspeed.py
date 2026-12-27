"""Check exported ONNX files on OpenTTGames test_2 or independent highlights after selection.

Run the following commands from model/ball-tracking/temporal. Supply local
video folders, the original dual-head model and a separate output folder.
The training reference used PyTorch 2.6.0+cu118, NumPy 1.26.4, OpenCV 4.11.0,
ONNX 1.17.0 and ONNX Runtime 1.21.1.

    python prepare_highlights.py --clips HIGHLIGHTS --racketvision RACKETVISION --output cache
    python finetune_highlights.py --base base.onnx --cache cache --output candidate --steps 240 --device cuda --conservative
    python validate_highspeed.py --opentt OPENTT --models base.onnx candidate/ballnet.onnx

OPENTT contains test_2.mp4 and test_2/ball_markup.json. HIGHLIGHTS contains
the BVID-named clips listed in ../highlights/sources.csv. RACKETVISION is
optional and contains match{1,10,11,12,13}_000.mp4. The base model SHA-256
is 516df4def1d095d2aaa750769cc3b236702914aa963c1c6dc0d221182e95ab5f.
"""

import argparse
import hashlib
import json
import math
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort


def clips(root):
    labels = json.loads((root / "test_2" / "ball_markup.json").read_text(encoding="utf-8"))
    targets = {int(i): (p["x"], p["y"]) for i, p in labels.items()
               if int(i) % 8 == 0 and p["x"] >= 0 and p["y"] >= 0}
    offsets = (-8, -4, -2, -1, 0, 4)
    wanted = {i + k for i in targets for k in offsets}
    path = root / "test_2.mp4"
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
    frames = {}
    try:
        if not cap.isOpened() or abs(cap.get(cv2.CAP_PROP_FPS) - 120) > .2:
            raise ValueError(f"Expected the 120 Hz test_2 video at {path}")
        for i in range(max(wanted) + 1):
            if not cap.grab():
                raise ValueError(f"Missing source frame {i}")
            if i in wanted:
                ok, frame = cap.retrieve()
                if not ok or frame.shape[:2] != (1080, 1920):
                    raise ValueError(f"Unexpected source frame at {i}")
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                frames[i] = cv2.resize(gray, (480, 270), interpolation=cv2.INTER_AREA)
    finally:
        cap.release()
    images = np.stack([[frames[i + k] for k in offsets] for i in targets])
    return images, np.array(list(targets.values()))


def peak_error(logits, xy, size=(1920, 1080)):
    # The worker uses the same 3×3 soft-argmax at its fixed threshold of 0.46.
    y, x = np.unravel_index(logits.argmax(), logits.shape)
    if logits[y, x] < math.log(.46 / .54):
        return math.inf
    yy, xx = np.mgrid[-1:2, -1:2]
    xx, yy = np.clip(x + xx, 0, 239), np.clip(y + yy, 0, 134)
    weight = np.exp((logits[yy, xx] - logits[y, x]) * 1.5)
    point = np.array([(weight * xx).sum(), (weight * yy).sum()]) / weight.sum() * 8 + 1.5
    return np.linalg.norm((point + .5) * size / [1920, 1080] - .5 - xy)


def evaluate_highlights(path, examples):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])
    result = dict(model=path.name, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    for i, name in enumerate(("heatmap", "middle")):
        counts = dict(hit=0, wrong=0, missed=0, absent=0, false=0)
        for images, _, _, xy, size, _ in examples:
            logits = session.run([name], {"frames": images[None, i:i+3]})[0][0]
            err = peak_error(logits, xy, size)
            if xy[0] < 0:
                counts["absent"] += 1
                counts["false"] += int(np.isfinite(err))
            else:
                limit = max(3, math.hypot(*size) * .0082)
                counts["missed" if np.isinf(err) else "hit" if err <= limit else "wrong"] += 1
        result[name] = counts
    return result


def evaluate(path, images, target):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])
    result = dict(model=path.name, sha256=hashlib.sha256(path.read_bytes()).hexdigest(), visible=len(target))
    # Last exposure for the causal output and centre exposure for the middle output.
    for hz, name, indices in [(120, "heatmap", [2, 3, 4]), (30, "heatmap", [0, 1, 4]), (30, "middle", [1, 4, 5])]:
        errors = []
        for frames, xy in zip(images, target):
            logits = session.run([name], {"frames": frames[None, indices]})[0][0]
            errors.append(peak_error(logits, xy))
        values = np.asarray(errors)
        hit = int((values <= 10).sum())
        missed = int(np.isinf(values).sum())
        median = np.median(values)
        result[f"{name}_{hz}Hz"] = dict(hit=hit, wrong=len(target) - hit - missed, missed=missed,
                                        median_px=round(float(median), 3) if np.isfinite(median) else None)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--opentt", type=Path)
    group.add_argument("--highlights", type=Path, help="Directory with test clips named by BVID")
    parser.add_argument("--metadata", type=Path, default=Path(__file__).resolve().parents[2] / "gpu-validation" / "test")
    parser.add_argument("--models", type=Path, nargs="+", required=True)
    args = parser.parse_args()
    cv2.setNumThreads(1)
    cv2.ocl.setUseOpenCL(False)
    if args.highlights:
        from prepare_highlights import labelled_examples
        data = list(labelled_examples(args.highlights, args.metadata, "test"))
        if not data:
            raise ValueError("No labelled test exposures")
        for model in args.models:
            print(json.dumps(evaluate_highlights(model, data)), flush=True)
    else:
        images, target = clips(args.opentt)
        for model in args.models:
            print(json.dumps(evaluate(model, images, target)), flush=True)
