"""Build a repeatable mix of real, cropped and synthetic TableNet examples."""
import argparse
import sys
import zipfile
from pathlib import Path

import cv2
import numpy as np

from frames import H, W, examples, mask, transform

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "multiscale-200"))
from synthetic import generate


def side_views(directory, rng):
    """Rehearse original training views. Never read OpenTTGames test clips."""
    indices = {14, 29, 43, 94, 109, 146}
    video = cv2.VideoCapture(str(directory / "game_1.mp4"), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
    try:
        with zipfile.ZipFile(directory / "game_1.zip") as archive:
            names = {int(Path(k).stem): k for k in archive.namelist()
                     if k.endswith(".png") and Path(k).stem.isdigit()}
            for i in range(max(indices) + 1):
                if not video.grab():
                    raise ValueError(f"Missing game_1 frame {i}")
                if i not in indices:
                    continue
                ok, bgr = video.retrieve()
                if not ok or bgr.shape[:2] != (1080, 1920):
                    raise ValueError("Expected the original game_1 recording")
                rgb = bgr[:, :, ::-1].copy()
                encoded = np.frombuffer(archive.read(names[i]), dtype=np.uint8)
                red = cv2.imdecode(encoded, cv2.IMREAD_COLOR)[:, :, 2]
                target = cv2.resize(np.uint8(red > 127) * 255, (1920, 1080), interpolation=cv2.INTER_NEAREST)
                for j in range(64):
                    # Wide to tightly cropped. Keep the actual labelled area
                    # when either end of the playing surface disappears.
                    w = int(rng.integers(870, 1921))
                    h = int(rng.integers(505, 1081))
                    l, t = int(rng.integers(1921 - w)), int(rng.integers(min(1081 - h, 430)))
                    region = np.s_[t:t+h, l:l+w]
                    x = cv2.resize(rgb[region], (W, H), interpolation=cv2.INTER_AREA)
                    y = cv2.resize(target[region], (W, H), interpolation=cv2.INTER_AREA)
                    if j % 2:
                        x, y = x[:, ::-1], y[:, ::-1]
                    yield cv2.convertScaleAbs(x, alpha=rng.uniform(.82, 1.18)), y
    finally:
        video.release()


def prepare(clips, out, seed, opentt):
    cv2.setNumThreads(1)
    rng = np.random.default_rng(seed)
    training = list(examples(clips, "dev"))
    if not training:
        raise ValueError("No labelled development images")
    print(len(training), "images,", sum(q is None for _, _, q in training), "empty")
    frames, masks = [], []
    for _, image, q in training:
        frames.append(image)
        masks.append(mask(q))
        for _ in range(39):
            x, y = transform(image, q, rng)
            frames.append(x)
            masks.append(y)
    # Preserve a range of camera positions and colours absent from the clips.
    for _ in range(320):
        x, y, _ = generate(rng)
        frames.append(x)
        masks.append(y * 255)
    if opentt:
        for x, y in side_views(opentt, rng):
            frames.append(x)
            masks.append(y)
    assert np.shape(frames) == (len(masks), H, W, 3)
    out.parent.mkdir(parents=True, exist_ok=True)
    np.savez(out, x=np.stack(frames).transpose(0, 3, 1, 2), y=np.stack(masks)[:, None],
             sources=np.array([bv for bv, _, _ in training]))
    print(len(masks), "examples")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("clips", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--seed", type=int, default=2731)
    parser.add_argument("--opentt", type=Path, help="Training game_1.mp4 and game_1.zip")
    args = parser.parse_args()
    prepare(args.clips, args.output, args.seed, args.opentt)
