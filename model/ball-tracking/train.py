"""Train or compare small three-frame ball-centre networks with the browser's ONNX contract.

NPZ inputs contain uint8 images [N,3,270,480] and xy [N,2] in the 1920x1080
reference grid. Only explicit absent labels have xy=(-1,-1). Use separate recordings
for --train, --validation and --evaluate. Threshold and checkpoint selection use validation only.
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn


class DilatedCNN(nn.Module):
    def __init__(self):
        super().__init__()
        self.body = nn.Sequential(
            nn.Conv2d(3, 12, 3, padding=1),
            nn.ReLU(),
            nn.Conv2d(12, 20, 3, stride=2, padding=1),
            nn.ReLU(),
            nn.Conv2d(20, 24, 3, padding=1),
            nn.ReLU(),
            nn.Conv2d(24, 24, 3, padding=2, dilation=2),
            nn.ReLU(),
            nn.Conv2d(24, 20, 3, padding=3, dilation=3),
            nn.ReLU(),
            nn.Conv2d(20, 12, 3, padding=1),
            nn.ReLU(),
            nn.Conv2d(12, 1, 1),
        )

    def forward(self, frames):
        return self.body(temporal_features(frames))[:, 0]


def temporal_features(frames):
    x = frames.float() / 255
    return torch.stack(
        ((x[:, 2] - 0.40) * 2, (x[:, 2] - x[:, 1]) * 4, (x[:, 1] - x[:, 0]) * 4), dim=1
    )


def conv(cin, cout, stride=1, dilation=1):
    return nn.Sequential(
        nn.Conv2d(cin, cout, 3, stride, padding=dilation, dilation=dilation), nn.ReLU()
    )


class PyramidCNN(nn.Module):
    """A two-resolution feature pyramid; retain fine motion and fuse coarse spatial context."""

    def __init__(self):
        super().__init__()
        self.stem = nn.Sequential(conv(3, 8), conv(8, 14, 2), conv(14, 14))
        self.context = nn.Sequential(
            conv(14, 20, 2), conv(20, 24, dilation=2), conv(24, 16)
        )
        self.head = nn.Sequential(conv(30, 16), conv(16, 12), nn.Conv2d(12, 1, 1))

    def forward(self, frames):
        fine = self.stem(temporal_features(frames))
        coarse = F.interpolate(self.context(fine), scale_factor=2, mode="nearest")
        coarse = coarse[:, :, : fine.shape[-2], : fine.shape[-1]]
        return self.head(torch.cat([fine, coarse], dim=1))[:, 0]


class DepthwiseResidual(nn.Module):
    def __init__(self, channels, dilation):
        super().__init__()
        self.block = nn.Sequential(
            nn.Conv2d(
                channels,
                channels,
                3,
                padding=dilation,
                dilation=dilation,
                groups=channels,
            ),
            nn.ReLU(),
            nn.Conv2d(channels, channels, 1),
        )

    def forward(self, x):
        return F.relu(x + self.block(x))


class MobileCNN(nn.Module):
    """Residual depthwise-separable context blocks at half resolution."""

    def __init__(self):
        super().__init__()
        self.body = nn.Sequential(
            conv(3, 8),
            conv(8, 20, 2),
            DepthwiseResidual(20, 1),
            DepthwiseResidual(20, 2),
            DepthwiseResidual(20, 3),
            DepthwiseResidual(20, 2),
            conv(20, 12),
            nn.Conv2d(12, 1, 1),
        )

    def forward(self, frames):
        return self.body(temporal_features(frames))[:, 0]


MODELS = {"dilated": DilatedCNN, "pyramid": PyramidCNN, "mobile": MobileCNN}


class BrowserModel(nn.Module):
    def __init__(self, net, threshold):
        super().__init__()
        self.net = net
        self.shift = math.log(0.46 / 0.54) - math.log(threshold / (1 - threshold))

    def forward(self, frames):
        return self.net(frames) + self.shift


def load_dataset(path, device):
    with np.load(path) as src:
        im = torch.from_numpy(src["images"]).to(device)
        xy = src["xy"].astype(float)
    if (
        im.dtype != torch.uint8
        or im.shape[1:] != (3, 270, 480)
        or xy.shape != (len(im), 2)
    ):
        raise ValueError(f"Invalid frame or target shape in {path}")
    valid = np.isfinite(xy).all(1) & ((xy >= 0).all(1) | (xy == -1).all(1))
    if not valid.all():
        print(
            f"Excluded {int((~valid).sum())} partial coordinate annotations from {path.name}",
            flush=True,
        )
        return im[torch.as_tensor(valid, device=device)], xy[valid]
    return im, xy


@torch.inference_mode()
def predict(net, images, batch=8):
    results = []
    for part in images.split(batch):
        maps = net(part)
        n, h, w = maps.shape
        values, ix = maps.flatten(1).max(1)
        x, y = ix % w, ix // w
        d = torch.arange(-1, 2, device=maps.device)
        dy, dx = torch.meshgrid(d, d, indexing="ij")
        xx = (x[:, None] + dx.flatten()).clamp(0, w - 1)
        yy = (y[:, None] + dy.flatten()).clamp(0, h - 1)
        logits = maps[torch.arange(n, device=maps.device)[:, None], yy, xx]
        weights = (1.5 * logits).softmax(1)
        coords = torch.stack(((weights * xx).sum(1), (weights * yy).sum(1)), 1)
        results.append(
            torch.cat((coords * 8 + 1.5, values.sigmoid()[:, None]), 1).cpu().numpy()
        )
    return np.concatenate(results)


def metrics(xy, pred, threshold, radius=10):
    visible = (xy >= 0).all(1)
    emitted = pred[:, 2] >= threshold
    error = np.linalg.norm(pred[:, :2] - xy, axis=1)
    correct = visible & emitted & (error <= radius)
    tp, n_emit, n_vis = [int(a.sum()) for a in (correct, emitted, visible)]
    return {
        "visible": n_vis,
        "absent": len(xy) - n_vis,
        "hits": tp,
        "emitted": n_emit,
        "false_on_absent": int((emitted & ~visible).sum()),
        "wrong_on_visible": int((emitted & visible & ~correct).sum()),
        "median_hit_error": float(np.median(error[correct])) if tp else None,
        "f05": 1.25 * tp / max(1, n_emit + 0.25 * n_vis),
    }


def crop_batch(images, xy, source_windows, hard, rng, size=64):
    # Equal sampling probability for each recording avoids domination by long matches.
    # Hard negatives and synthetic overlays are drawn exclusively from training images.
    n_pos, n_neg = 36, 28
    positives = np.concatenate(
        [
            rng.choice(pos, cnt)
            for (_, _, pos), cnt in zip(
                source_windows,
                rng.multinomial(
                    n_pos, np.ones(len(source_windows)) / len(source_windows)
                ),
            )
            if cnt
        ]
    )
    background = np.concatenate(
        [
            rng.integers(lo, hi, size=cnt)
            for (lo, hi, _), cnt in zip(
                source_windows,
                rng.multinomial(
                    n_neg, np.ones(len(source_windows)) / len(source_windows)
                ),
            )
            if cnt
        ]
    )
    h, w = images.shape[2:]
    centers = np.vstack(
        [
            xy[positives] + rng.uniform(-17, 17, (n_pos, 2)),
            rng.uniform([0, 0], [w, h], (n_neg, 2)),
        ]
    )
    if len(hard):
        selected = hard[rng.integers(len(hard), size=18)]
        background[:18] = selected[:, 0].astype(int)
        centers[n_pos : n_pos + 18] = selected[:, 1:] + rng.uniform(-8, 8, (18, 2))
    ids = np.concatenate([positives, background])
    start = np.clip(np.rint(centers - size / 2), [0, 0], [w - size, h - size]).astype(
        int
    )
    device = images.device
    ix, left, top = [
        torch.as_tensor(a, device=device) for a in (ids, start[:, 0], start[:, 1])
    ]
    offset = torch.arange(size, device=device)
    crops = (
        images[
            ix[:, None, None],
            :,
            top[:, None, None] + offset[None, :, None],
            left[:, None, None] + offset[None, None, :],
        ]
        .permute(0, 3, 1, 2)
        .float()
    )
    loc = torch.tensor(xy[ids] - start, device=device, dtype=torch.float32)
    visible = torch.tensor((xy[ids] >= 0).all(1), device=device)

    # Inject a moving defocused ball into empty regions, varying apparent diameter,
    # angular displacement, brightness and exposure blur independently of camera rate.
    empty = ~visible | ((loc < -8) | (loc > size + 8)).any(1)
    selected = torch.where(empty)[0].cpu().numpy()
    if len(selected):
        selected = rng.choice(selected, min(9, len(selected)), replace=False)
        count = len(selected)
        make = lambda a: torch.as_tensor(a, device=device, dtype=torch.float32)
        center = make(rng.uniform(8, size - 8, (count, 2)))
        speed = np.exp(rng.uniform(np.log(0.8), np.log(22), count))
        angle = rng.uniform(0, 2 * np.pi, count)
        velocity = make(np.stack((np.cos(angle) * speed, np.sin(angle) * speed), 1))
        times = make(np.arange(-2, 1))[None, :, None]
        p = center[:, None, :] + times * velocity[:, None, :]
        ox = offset[None, None, None, :] - p[:, :, 0, None, None]
        oy = offset[None, None, :, None] - p[:, :, 1, None, None]
        radius = make(np.exp(rng.uniform(np.log(0.72), np.log(5.0), count)))[
            :, None, None, None
        ]
        blur = make(rng.uniform(0.45, 1.25, count))[:, None, None, None]
        stretch = make(rng.uniform(0.0, 0.33, count) * speed)[:, None, None, None]
        sin = make(np.sin(angle))[:, None, None, None]
        cos = make(np.cos(angle))[:, None, None, None]
        along = (ox * cos + oy * sin).abs().sub(stretch * 0.5).clamp_min(0)
        across = -ox * sin + oy * cos
        alpha = torch.sigmoid(
            (radius - (along.square() + across.square()).clamp_min(1e-6).sqrt()) / blur
        )
        color = make(rng.uniform(135, 255, count))[:, None, None, None]
        crops[selected] = crops[selected] * (1 - alpha) + color * alpha
        loc[selected] = center
        visible[selected] = True
    if rng.random() < 0.5:
        crops = crops.flip([3])
        loc[:, 0] = size - 1 - loc[:, 0]
    gain = torch.empty((len(ids), 1, 1, 1), device=device).uniform_(0.74, 1.26)
    brightness = torch.empty_like(gain).uniform_(-23, 23)
    return (crops * gain + brightness).clamp(0, 255), loc, visible


def train(net, sources, steps, seed):
    rng = np.random.default_rng(seed)
    images = torch.cat([im for im, _ in sources], 0)
    xy_native = np.concatenate([xy for _, xy in sources])
    xy = np.where(xy_native >= 0, (xy_native + 0.5) / 4 - 0.5, -1)
    source_windows = []
    lo = 0
    for im, points in sources:
        hi = lo + len(im)
        pos = np.flatnonzero((points >= 0).all(1)) + lo
        if not len(pos):
            raise ValueError("Each training NPZ must include visible examples")
        source_windows.append((lo, hi, pos))
        lo = hi
    opt = torch.optim.AdamW(net.parameters(), lr=0.0018)
    hard = []
    device = images.device
    grid = torch.arange(32, device=device) * 2
    for step in range(steps):
        if step in (steps // 3, 2 * steps // 3):
            pieces = []
            for lo, hi, _ in source_windows:
                ids = rng.choice(
                    np.arange(lo, hi), size=min(420, hi - lo), replace=False
                )
                pred = predict(net, images[torch.as_tensor(ids, device=device)])
                wrong = (xy_native[ids, 0] < 0) | (
                    np.linalg.norm(pred[:, :2] - xy_native[ids], axis=1) > 24
                )
                pieces.append(
                    np.column_stack((ids[wrong], (pred[wrong, :2] + 0.5) / 4 - 0.5))
                )
            hard = np.concatenate(pieces)
            opt.param_groups[0]["lr"] *= 0.64
        crops, loc, visible = crop_batch(images, xy, source_windows, hard, rng)
        logits = net(crops)
        dsq = (grid[None, None, :] - loc[:, 0, None, None]) ** 2 + (
            grid[None, :, None] - loc[:, 1, None, None]
        ) ** 2
        target = torch.exp(-dsq / (2 * 1.25**2)) * visible[:, None, None]
        posloss = (target * F.softplus(-logits)).sum() / target.sum().clamp_min(1)
        neg = F.softplus(logits) * (1 - target) ** 4
        loss = posloss + neg.flatten(1).topk(12, dim=1).values.mean() + 0.2 * neg.mean()
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        if not step or (step + 1) % 200 == 0:
            print(f"step {step + 1}/{steps}, loss {loss.item():.4f}", flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--architecture", choices=MODELS, required=True)
    p.add_argument("--train", type=Path, nargs="+")
    p.add_argument("--validation", type=Path)
    p.add_argument("--evaluate", type=Path, nargs="+", default=[])
    p.add_argument("--checkpoint", type=Path)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--steps", type=int, default=1000)
    p.add_argument("--seed", type=int, default=3729)
    a = p.parse_args()
    if a.train and not a.validation:
        p.error("Provide a separate validation recording")
    if not a.train and not a.checkpoint:
        p.error("Provide training data or a checkpoint")
    if a.train and (
        {f.resolve() for f in a.train}
        & {v.resolve() for v in [a.validation, *a.evaluate]}
    ):
        p.error("A training file appears in validation/test")
    a.output.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(a.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = MODELS[a.architecture]().to(device)
    threshold = 0.46
    if a.checkpoint:
        checkpoint = torch.load(a.checkpoint, map_location=device, weights_only=True)
        model.load_state_dict(checkpoint["state"])
        threshold = checkpoint["threshold"]
    result = {
        "architecture": a.architecture,
        "parameters": sum(p.numel() for p in model.parameters()),
    }
    if a.train:
        sources = [load_dataset(path, device) for path in a.train]
        result["train"] = [
            {
                "source": path.stem,
                "frames": len(xy),
                "visible": int((xy[:, 0] >= 0).sum()),
            }
            for path, (_, xy) in zip(a.train, sources)
        ]
        train(model, sources, a.steps, a.seed)
        del sources
        images, xy = load_dataset(a.validation, device)
        pred = predict(model.eval(), images)
        threshold = max(
            np.arange(0.05, 1, 0.005), key=lambda t: metrics(xy, pred, t)["f05"]
        )
        result["validation"] = metrics(xy, pred, threshold)
        result["validation_source"] = a.validation.stem
        torch.save(
            {"state": model.state_dict(), "threshold": float(threshold)},
            a.output / "model.pt",
        )
        del images
    result["threshold"] = float(threshold)
    result["evaluation"] = {}
    for path in a.evaluate:
        images, xy = load_dataset(path, device)
        pred = predict(model.eval(), images)
        result["evaluation"][path.stem] = metrics(xy, pred, threshold)
        np.savez(a.output / (path.stem + "-predictions.npz"), predictions=pred)
        del images
    with torch.inference_mode():
        browser = BrowserModel(model.eval().cpu(), threshold)
        torch.onnx.export(
            browser,
            torch.zeros(1, 3, 270, 480, dtype=torch.uint8),
            str(a.output / "ballnet.onnx"),
            input_names=["frames"],
            output_names=["heatmap"],
            opset_version=15,
            dynamo=False,
        )
    (a.output / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
