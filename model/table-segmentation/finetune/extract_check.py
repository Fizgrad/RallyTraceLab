"""Decode the five evaluation exposures for evaluate.cjs. Requires opencv-python."""
import csv
import hashlib
import json
import sys
from pathlib import Path

import cv2

LABELS = Path(__file__).resolve().parents[2] / "ball-tracking" / "highlights"


def read(folder, name):
    with (folder / name).open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def decode(directory, cache, source, label):
    bvid = source["bvid"]
    path = directory / (bvid + ".mp4")
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    if sha != source["clip_sha256"]:
        raise ValueError(f"Clip checksum mismatch for {bvid}")
    width, height = int(source["width"]), int(source["height"])
    index, t = int(label["frame"]), float(label["t"])
    # Cache only original pixels, never masks or detections. Select by actual
    # presentation time so that non-integer frame rates use the same exposure.
    prefix = cache / f"{sha}-{cv2.__version__}-{index}"
    metadata = cache / (prefix.name + ".json")
    if metadata.exists():
        samples = json.loads(metadata.read_text())
        if len(samples) == 5 and all(Path(s["file"]).is_file() and
                                    Path(s["file"]).stat().st_size == width * height * 4
                                    for s in samples):
            return samples
    capture = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        frames = {}
        i = 0
        while capture.grab():
            time = capture.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if time > t + .55:
                break
            if time >= t - .55:
                ok, bgr = capture.retrieve()
                if not ok or bgr.shape[:2] != (height, width):
                    raise ValueError(f"Invalid frame {bvid} #{i}")
                frames[i] = (time, bgr)
            i += 1
    finally:
        capture.release()
    indices = [min(frames, key=lambda i: abs(frames[i][0] - t - dt))
               for dt in (-.45, -.225, 0, .225, .45)]
    if indices[2] != index or abs(frames[index][0] - t) > .003 or len(set(indices)) != 5:
        raise ValueError(f"Frame timing mismatch for {bvid} at {t}s")
    samples = []
    for i in indices:
        time, bgr = frames[i]
        raw = cache / f"{prefix.name}-{i}.rgba"
        raw.write_bytes(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGBA).tobytes())
        samples.append(dict(frame=i, t=time, file=str(raw)))
    metadata.write_text(json.dumps(samples))
    return samples


def main(directory, cache, metadata=None):
    cache.mkdir(parents=True, exist_ok=True)
    cases = []
    split = "test" if metadata else "check"
    folder = metadata or LABELS
    sources = [s for s in read(folder, "sources.csv") if s["split"] == split]
    labels = read(folder, "labels.csv")
    for source in sources:
        bvid = source["bvid"]
        label, = [r for r in labels if r["bvid"] == bvid and r["source"] == "fixed"]
        corners = [[float(label[f"x{i}"]), float(label[f"y{i}"])]
                   if label[f"x{i}"] else None for i in range(4)]
        cases.append(dict(bvid=bvid, width=int(source["width"]), height=int(source["height"]),
                          table=label["table"], kind=label.get("kind", ""), corners=corners,
                          samples=decode(directory, cache, source, label)))
    print(json.dumps(cases))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
