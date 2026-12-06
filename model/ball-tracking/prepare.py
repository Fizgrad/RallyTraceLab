"""Prepare native labelled triplets for train.py without treating unlabelled frames as negatives."""

import argparse
import csv
import json
import subprocess
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

import numpy as np

PRIOR = "https://lab.osai.ai/datasets/openttgames/data/"
GEMINI_URL = (
    "https://huggingface.co/datasets/bryce301best/pingpong-ball-dual-camera/"
    "resolve/6a3c1063ba8c4a1f53d7b5effbdc57a0f2cc031c/gemini2/train/"
)
DURATIONS = {"game_1": 122, "game_2": 240, "game_3": 105, "test_2": 30, "test_3": 15}


def fetch_gemini(cache):
    cache.mkdir(parents=True, exist_ok=True)
    with Path(__file__).with_name("gemini2-samples.csv").open() as f:
        rows = list(csv.DictReader(f))
    columns = ("previous_2", "previous_1", "current")

    def fetch(name):
        dest = cache / name
        if not dest.exists():
            with urlopen(GEMINI_URL + name, timeout=60) as res:
                buf = res.read()
            if not (buf.startswith(b"\xff\xd8") and buf.endswith(b"\xff\xd9")):
                raise ValueError(f"Invalid JPEG received for {name}")
            partial = cache / (name + ".part")
            partial.write_bytes(buf)
            partial.replace(dest)

    with ThreadPoolExecutor(6) as pool:
        list(pool.map(fetch, sorted({row[k] for row in rows for k in columns})))
    return [
        {
            "frames": [cache / row[k] for k in columns],
            "width": 1280,
            "height": 720,
            "xy": [float(row["x"]), float(row["y"])] if row["x"] else None,
        }
        for row in rows
    ]


def photo_triplets(records):
    from PIL import Image

    images = np.empty((len(records), 3, 270, 480), np.uint8)
    coords = np.full((len(records), 2), -1, np.float32)
    for i, item in enumerate(records):
        for j, path in enumerate(item["frames"]):
            with Image.open(path) as frame:
                if (frame.width, frame.height) != (item["width"], item["height"]):
                    raise ValueError(
                        f"Image and annotation dimensions differ at {path}"
                    )
                images[i, j] = np.asarray(
                    frame.convert("L").resize(
                        (480, 270), getattr(Image, "Resampling", Image).BOX
                    )
                )
        if item["xy"] is not None:
            scale = np.array([1920 / item["width"], 1080 / item["height"]])
            coords[i] = (np.array(item["xy"]) + 0.5) * scale - 0.5
    return images, coords


def official_video(video, labels, seconds, ffmpeg):
    labels = {int(k): v for k, v in labels.items() if 2 <= int(k) < seconds * 120}
    last = max(labels)
    images = np.empty((len(labels), 3, 270, 480), np.uint8)
    xy = np.empty((len(labels), 2), np.float32)
    window = deque(maxlen=3)
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-i",
        str(video),
        "-map",
        "0:v:0",
        "-an",
        "-vf",
        "scale=480:270:flags=area,format=gray",
        "-fps_mode",
        "passthrough",
        "-frames:v",
        str(last + 1),
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as decoder:
        i = 0
        for k in range(last + 1):
            buf = decoder.stdout.read(480 * 270)
            if len(buf) != 480 * 270:
                raise ValueError(f"Truncated frame {k}")
            window.append(np.frombuffer(buf, np.uint8).reshape(270, 480))
            if k in labels:
                images[i] = np.stack(window)
                xy[i] = [labels[k]["x"], labels[k]["y"]]
                i += 1
        if decoder.wait():
            raise RuntimeError("ffmpeg failed")
    return images, xy


def main():
    p = argparse.ArgumentParser(description=__doc__)
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--manifest",
        type=Path,
        help="JSON array with frames [t-2,t-1,t], xy or null, width and height",
    )
    group.add_argument(
        "--opentt",
        choices=DURATIONS,
        help="Stream official annotated recording to its frozen cutoff",
    )
    group.add_argument(
        "--gemini",
        type=Path,
        metavar="IMAGE_CACHE",
        help="Fetch pinned Gemini2 training JPEGs into this directory",
    )
    group.add_argument(
        "--video", help="OpenTTGames 1920x1080, 120 fps full source video"
    )
    p.add_argument("--markup", type=Path)
    p.add_argument("--seconds", type=int)
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--output", type=Path, required=True)
    a = p.parse_args()
    if a.manifest:
        records = json.loads(a.manifest.read_text())
        for record in records:
            record["frames"] = [a.manifest.parent / f for f in record["frames"]]
        images, xy = photo_triplets(records)
    elif a.gemini:
        images, xy = photo_triplets(fetch_gemini(a.gemini))
    elif a.opentt:
        with (
            urlopen(PRIOR + a.opentt + ".zip", timeout=60) as response,
            ZipFile(BytesIO(response.read())) as archive,
        ):
            labels = json.loads(archive.read("ball_markup.json"))
        images, xy = official_video(
            PRIOR + a.opentt + ".mp4", labels, DURATIONS[a.opentt], a.ffmpeg
        )
    else:
        if not a.markup or not a.seconds:
            p.error("--video requires --markup and --seconds")
        images, xy = official_video(
            a.video, json.loads(a.markup.read_text()), a.seconds, a.ffmpeg
        )
    np.savez(a.output, images=images, xy=xy)
    print(f"{len(images)} labelled triplets, {int((xy[:, 0] >= 0).sum())} visible")


if __name__ == "__main__":
    main()
