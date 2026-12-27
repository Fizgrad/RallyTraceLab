"""Compare exported TableNet graphs on the original OpenTTGames test masks."""
import argparse
import json
import zipfile
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from frames import W, H


def test_samples(folder, game, indices):
    capture = cv2.VideoCapture(str(folder / (game + ".mp4")), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
    try:
        with zipfile.ZipFile(folder / (game + ".zip")) as archive:
            names = {int(Path(k).stem): k for k in archive.namelist()
                     if k.endswith(".png") and Path(k).stem.isdigit()}
            for i in range(max(indices) + 1):
                if not capture.grab():
                    raise ValueError(f"Missing frame {game} #{i}")
                if i not in indices:
                    continue
                ok, bgr = capture.retrieve()
                if not ok or bgr.shape[:2] != (1080, 1920):
                    raise ValueError(f"Unexpected frame for {game} #{i}")
                image = cv2.resize(bgr, (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1]
                encoded = np.frombuffer(archive.read(names[i]), dtype=np.uint8)
                red = cv2.imdecode(encoded, cv2.IMREAD_COLOR)[:, :, 2]
                yield image.transpose(2, 0, 1)[None], cv2.resize(
                    red, (W, H), interpolation=cv2.INTER_NEAREST_EXACT) > 127
    finally:
        capture.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("opentt", type=Path)
    parser.add_argument("models", type=Path, nargs="+")
    args = parser.parse_args()
    cv2.setNumThreads(1)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    sessions = [ort.InferenceSession(str(f), options, providers=["CPUExecutionProvider"]) for f in args.models]
    manifest = Path(__file__).resolve().parents[1] / "multiscale-200" / "opentt-frames.json"
    frames = json.loads(manifest.read_text(encoding="utf-8"))
    for game in ("test_2", "test_3"):
        scores = [[] for _ in sessions]
        for image, target in test_samples(args.opentt, game, set(frames[game])):
            for session, values in zip(sessions, scores):
                pred = session.run(["mask"], {"image": image})[0][0, 0] >= 0
                values.append((pred & target).sum() / (pred | target).sum())
        for path, values in zip(args.models, scores):
            print(game, path, len(values), "mean IoU", round(float(np.mean(values)), 5))


if __name__ == "__main__":
    main()
