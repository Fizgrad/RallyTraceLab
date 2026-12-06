"""Score single-network peaks at sparse, manually labelled tutorial exposures."""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import torch
from train import MODELS, metrics, predict


def score(clip, path, model, threshold, device, ffmpeg):
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-an",
        "-vf",
        "scale=480:270:flags=area,format=gray",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    result = subprocess.run(cmd, capture_output=True, check=True)
    frames = np.frombuffer(result.stdout, np.uint8).reshape(-1, 270, 480)
    if len(frames) != clip["n_frames"]:
        raise ValueError(f"Frame count changed in {path}")
    pts = [
        item
        for item in (clip["centres"] + clip["no_in_play_ball"])
        if item["frame"] >= 2
    ]
    pack = np.stack([frames[p["frame"] - 2 : p["frame"] + 1] for p in pts])
    pred = predict(model, torch.from_numpy(pack).to(device))
    size = np.array([clip["width"], clip["height"]])
    pred[:, :2] = (pred[:, :2] + 0.5) * size / [1920, 1080] - 0.5
    coords = np.array([p.get("xy", [-1, -1]) for p in pts])
    radius = np.full(len(pts), 0.01 * np.linalg.norm(size))
    return coords, pred, radius, metrics(coords, pred, threshold, radius)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--labels", required=True, type=Path)
    p.add_argument(
        "--clips",
        required=True,
        type=Path,
        help="Directory of clipped videos named <uid>.mp4",
    )
    p.add_argument("--architecture", required=True, choices=MODELS)
    p.add_argument("--checkpoint", required=True, type=Path)
    p.add_argument("--ffmpeg", default="ffmpeg")
    p.add_argument("--output", type=Path, required=True)
    a = p.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    bundle = torch.load(a.checkpoint, map_location=device, weights_only=True)
    model = MODELS[a.architecture]().to(device).eval()
    model.load_state_dict(bundle["state"])
    threshold = bundle["threshold"]
    by_clip = {}
    coords = []
    preds = []
    radii = []
    for clip in json.loads(a.labels.read_text())["clips"]:
        if not any(p["frame"] >= 2 for p in clip["centres"] + clip["no_in_play_ball"]):
            continue
        uid = clip["uid"]
        xy, pred, radius, by_clip[uid] = score(
            clip, a.clips / (uid + ".mp4"), model, threshold, device, a.ffmpeg
        )
        coords.append(xy)
        preds.append(pred)
        radii.append(radius)
    output = {
        "total": metrics(
            np.concatenate(coords),
            np.concatenate(preds),
            threshold,
            np.concatenate(radii),
        ),
        "by_clip": by_clip,
    }
    a.output.write_text(json.dumps(output, indent=2) + "\n")


if __name__ == "__main__":
    main()
