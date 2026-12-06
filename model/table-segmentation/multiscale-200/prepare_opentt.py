"""Extract the exact RGB frames and segmentation labels used in the table model experiment."""

import argparse
import io
import json
from pathlib import Path
import subprocess
import zipfile

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument(
    "data",
    type=Path,
    help="Directory containing game_1.mp4, game_1.zip, and the other three pairs",
)
parser.add_argument("--ffmpeg", default="ffmpeg")
parser.add_argument("--output", required=True, type=Path)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
for game, frames in json.loads((root / "opentt-frames.json").read_text()).items():
    images, masks = [], []
    with zipfile.ZipFile(args.data / (game + ".zip")) as archive:
        names = {
            int(Path(k).stem): k
            for k in archive.namelist()
            if k.endswith(".png") and Path(k).stem.isdigit()
        }
        for index in frames:
            data = subprocess.check_output(
                [
                    args.ffmpeg,
                    "-nostdin",
                    "-v",
                    "error",
                    "-threads",
                    "2",
                    "-ss",
                    str((index - 0.20) / 120),
                    "-i",
                    str(args.data / (game + ".mp4")),
                    "-an",
                    "-filter_threads",
                    "1",
                    "-vf",
                    "scale=256:144:flags=area",
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "-threads",
                    "1",
                    "pipe:1",
                ]
            )
            images.append(np.frombuffer(data, np.uint8).reshape(144, 256, 3))
            with Image.open(io.BytesIO(archive.read(names[index]))) as mask:
                rgb = mask.convert("RGB").resize((256, 144), Image.Resampling.NEAREST)
                masks.append(np.asarray(rgb)[:, :, 0] > 127)
    np.savez(
        args.output / (game + ".npz"),
        images=np.asarray(images),
        masks=np.asarray(masks, dtype=np.uint8),
        frames=frames,
    )
