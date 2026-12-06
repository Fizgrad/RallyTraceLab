"""One causal output plus an independent current-vs-both-neighbours middle-exposure head."""

import argparse
import csv
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import train as prior


def released(path):
    """Load the unchanged causal weights from its original or dual-output ONNX graph."""
    import onnx
    from onnx import numpy_helper

    values = {
        w.name: torch.from_numpy(numpy_helper.to_array(w).copy())
        for w in onnx.load(str(path)).graph.initializer
    }
    model = prior.MobileCNN()
    prefix = "primary.net." if "primary.net.body.0.0.weight" in values else "net."
    model.load_state_dict({name: values[prefix + name] for name in model.state_dict()})
    return model


def balanced_ids(rows, rng, n, positive):
    sources = defaultdict(list)
    for i, row in enumerate(rows):
        if not positive or row["x"] >= 0:
            sources[row["bvid"]].append(i)
    sources = list(sources.values())
    return np.array(
        [rng.choice(sources[i]) for i in rng.integers(len(sources), size=n)]
    )


def targets(rows):
    return np.array(
        [
            [(r["x"] + 0.5) * 480 / r["w"] - 0.5, (r["y"] + 0.5) * 270 / r["h"] - 0.5]
            if r["x"] >= 0
            else [-1, -1]
            for r in rows
        ],
        np.float32,
    )


def scores(pred, rows, t):
    xy = np.array([[r["x"], r["y"]] for r in rows])
    size = np.array([[r["w"], r["h"]] for r in rows])
    points = (pred[:, :2] + 0.5) * size / [1920, 1080] - 0.5
    visible = xy[:, 0] >= 0
    emitted = pred[:, 2] >= t
    hit = (
        visible
        & emitted
        & (np.linalg.norm(xy - points, axis=1) <= np.linalg.norm(size, axis=1) * 0.0082)
    )
    earned = defaultdict(list)
    for row, h in zip(rows, hit):
        if row["x"] >= 0:
            earned[row["bvid"]].append(bool(h))
    return {
        "positive": int(visible.sum()),
        "negative": int((~visible).sum()),
        "hit": int(hit.sum()),
        "false": int((~visible & emitted).sum()),
        "wrong": int((visible & emitted & ~hit).sum()),
        "macro": float(np.mean([np.mean(v) for v in earned.values()])),
    }


def get_data(cut, directory, device):
    with (HERE / "sources.csv").open(encoding="utf8") as f:
        sources = list(csv.DictReader(f))
    with (HERE / "exposures.csv").open(encoding="utf8") as f:
        annotations = defaultdict(list)
        for row in csv.DictReader(f):
            annotations[row["bvid"]].append(row)
    arrays, rows = [], []
    # The recorded order groups new sources first, then the previous study.
    for source in sources:
        group = source["uploader_group"]
        key = hashlib.sha256(("rtl200-ball-v1/" + group).encode()).hexdigest()[:8]
        expected = "validation" if int(key, 16) % 4 == 0 else "train"
        if expected != source["split"]:
            raise ValueError(f"Unexpected group split for {source['bvid']}")
        if expected != cut:
            continue
        bvid = source["bvid"]
        array = np.load(directory / (bvid + ".npy"))
        if (
            array.shape != (len(annotations[bvid]), 3, 270, 480)
            or array.dtype != np.uint8
        ):
            raise ValueError(f"Unexpected frame tensor for {bvid}")
        arrays.append(array)
        for a in annotations[bvid]:
            rows.append(
                {
                    "bvid": bvid,
                    "w": int(source["width"]),
                    "h": int(source["height"]),
                    "x": float(a["u_px"]) if a["u_px"] else -1,
                    "y": float(a["v_px"]) if a["v_px"] else -1,
                }
            )
    return torch.tensor(np.concatenate(arrays), device=device), rows


class CenterHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.head = nn.Sequential(
            prior.conv(4, 8, 2),
            prior.conv(8, 12),
            prior.DepthwiseResidual(12, 1),
            prior.DepthwiseResidual(12, 2),
            prior.DepthwiseResidual(12, 3),
            nn.Conv2d(12, 1, 1),
        )

    def forward(self, frames):
        a, b, c = (frames.float() / 255).unbind(1)
        left, right = (b - a) * 4, (b - c) * 4
        features = torch.stack(
            ((b - 0.4) * 2, left, right, torch.minimum(left, right)), dim=1
        )
        return self.head(features)[:, 0]


class JointModel(nn.Module):
    def __init__(self, head, threshold, causal):
        super().__init__()
        self.primary = prior.BrowserModel(causal, 0.85)
        self.head = prior.BrowserModel(head, threshold)

    def forward(self, frames):
        return self.primary(frames), self.head(frames)


def load_old(rng, files, device):
    ims = []
    xy = []
    for p in files:
        with np.load(p) as a:
            labels = {
                n: c
                for n, c in zip(a["frames"], a["xy"])
                if (c >= 0).all() or (c == -1).all()
            }
            ids = np.array([i for i, n in enumerate(a["frames"]) if n - 1 in labels])
            ids = rng.choice(ids, min(450, len(ids)), replace=False)
            ims.append(a["images"][ids])
            xy.extend(labels[n - 1] for n in a["frames"][ids])
    return torch.tensor(np.concatenate(ims), device=device), np.array(xy)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--triplets", required=True, type=Path)
    parser.add_argument("--game1", required=True, type=Path)
    parser.add_argument("--game2", required=True, type=Path)
    parser.add_argument("--causal-onnx", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(2)
    rng = np.random.default_rng(40571)
    torch.manual_seed(40571)
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    training, rows = get_data("train", args.triplets, device)
    validation, validation_rows = get_data("validation", args.triplets, device)
    opentt_frames, opentt_xy = load_old(rng, [args.game1, args.game2], device)
    opentt_xy = np.where(opentt_xy >= 0, (opentt_xy + 0.5) / 4 - 0.5, -1)
    development_xy = targets(rows)
    images = torch.cat([training, opentt_frames])
    development_count = len(development_xy)
    xy = np.vstack([development_xy, opentt_xy])
    grid_coordinates = np.arange(32) * 2
    grid = torch.tensor(grid_coordinates, dtype=torch.float32, device=device)
    model = CenterHead().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.0018)
    opentt_visible = np.flatnonzero(opentt_xy[:, 0] >= 0)
    mined_peaks = None
    for step in range(950):
        if step in (200, 460, 710):
            model.eval()
            mined_peaks = (
                prior.predict(model, training, batch=6)[:, :2] + 0.5
            ) / 4 - 0.5
            for p in optimizer.param_groups:
                p["lr"] *= 0.75
        positive_ids = balanced_ids(rows, rng, 22, True)
        background_ids = balanced_ids(rows, rng, 16, False)
        opentt_positive_ids = development_count + rng.choice(opentt_visible, size=14)
        opentt_background_ids = development_count + rng.choice(
            len(opentt_frames), size=8
        )
        ids = np.r_[
            positive_ids, background_ids, opentt_positive_ids, opentt_background_ids
        ]
        crop_centers = xy[ids] + rng.uniform(-16, 16, (len(ids), 2))
        random = rng.uniform([0, 0], [480, 270], (len(background_ids), 2))
        crop_centers[len(positive_ids) : len(positive_ids) + len(background_ids)] = (
            random
            if mined_peaks is None
            else np.where(
                rng.random((len(background_ids), 1)) < 0.75,
                mined_peaks[background_ids]
                + rng.uniform(-6, 6, (len(background_ids), 2)),
                random,
            )
        )
        crop_centers[-len(opentt_background_ids) :] = rng.uniform(
            [0, 0], [480, 270], (len(opentt_background_ids), 2)
        )
        offset = np.clip(np.rint(crop_centers - 32), [0, 0], [416, 206]).astype(int)
        image_ids, left, top = [
            torch.tensor(a, device=device) for a in [ids, offset[:, 0], offset[:, 1]]
        ]
        offsets = torch.arange(64, device=device)
        patch = (
            images[
                image_ids[:, None, None],
                :,
                top[:, None, None] + offsets[None, :, None],
                left[:, None, None] + offsets[None, None, :],
            ]
            .permute(0, 3, 1, 2)
            .float()
        )
        target = torch.tensor(xy[ids] - offset, device=device, dtype=torch.float32)
        visible = torch.tensor(xy[ids, 0] >= 0, device=device)
        # Reversing presentation order preserves the target in the middle exposure.
        if rng.random() < 0.5:
            patch = patch.flip([1])
        if rng.random() < 0.5:
            patch = patch.flip([3])
            target[:, 0] = 63 - target[:, 0]
        patch = (patch * rng.uniform(0.75, 1.25) + rng.uniform(-15, 15)).clamp(0, 255)
        model.train()
        logit = model(patch)
        distance_sq = (grid[None, :, None] - target[:, 1, None, None]) ** 2 + (
            grid[None, None, :] - target[:, 0, None, None]
        ) ** 2
        target_heatmap = torch.exp(-distance_sq / (2 * 1.3**2)) * visible[:, None, None]
        negative_loss = F.softplus(logit) * (1 - target_heatmap) ** 4
        loss = (
            (target_heatmap * F.softplus(-logit)).sum()
            / target_heatmap.sum().clamp_min(1)
            + negative_loss.flatten(1).topk(12, 1).values.mean()
            + 0.16 * negative_loss.mean()
        )
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        optimizer.step()
        if step + 1 in (460, 710, 950):
            torch.save(model.state_dict(), out / f"s{step + 1}.pt")
    results = []
    for p in [out / f"s{step}.pt" for step in (460, 710, 950)]:
        model.load_state_dict(torch.load(p, map_location=device, weights_only=True))
        pred = prior.predict(model.eval(), validation)
        for t in np.arange(0.55, 1.0, 0.01):
            results.append(
                {
                    "checkpoint": p.name,
                    "threshold": float(t),
                    "score": scores(pred, validation_rows, t),
                }
            )

    def validation_score(r):
        return (
            r["score"]["macro"]
            - 0.55 * r["score"]["false"] / max(1, r["score"]["negative"])
            - 0.12 * r["score"]["wrong"] / max(1, r["score"]["positive"])
        )

    best = max(results, key=validation_score)
    model.load_state_dict(
        torch.load(out / best["checkpoint"], map_location="cpu", weights_only=True)
    )
    (out / "selected.json").write_text(json.dumps(best, indent=2))
    with torch.no_grad():
        torch.onnx.export(
            JointModel(
                model.eval().cpu(), best["threshold"], released(args.causal_onnx)
            ).eval(),
            torch.zeros(1, 3, 270, 480, dtype=torch.uint8),
            str(out / "ballnet.onnx"),
            input_names=["frames"],
            output_names=["heatmap", "middle"],
            opset_version=15,
            dynamo=False,
        )
    print(json.dumps(best, indent=2), flush=True)


if __name__ == "__main__":
    main()
