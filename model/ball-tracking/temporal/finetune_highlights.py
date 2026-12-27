"""Fine-tune the released BallNet heads on labelled dev clips and select on check.

Run prepare_highlights.py first. Pass its output folder as --cache and the
unchanged dual-output ONNX as --base. The original graph and its score
calibrations are preserved. selected.json reports per-head detections before
temporal association, including one record for each labelled presentation.
"""

import argparse
import copy
import hashlib
import json
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnx import numpy_helper
from torch.nn import functional as F

from prepare_highlights import LABELS, read_rows
from train_centered import CenterHead, prior


SEED = 48713
HEADS = (("primary.net.", "heatmap", prior.MobileCNN), ("head.net.", "middle", CenterHead))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Samples:
    def __init__(self, cache, split, device):
        with np.load(cache / (split + ".npz"), allow_pickle=False) as data:
            if str(data["split"]) != split:
                raise ValueError("Mismatched cache partition")
            self.bvid, self.xy, self.size = data["bvid"], data["xy"], data["size"]
            if split != "racketvision":
                allowed = {s["bvid"] for s in read_rows(LABELS / "sources.csv") if s["split"] == split}
                if not set(self.bvid).issubset(allowed):
                    raise ValueError("Source outside the requested split")
            images = data["images"]
            if images.dtype != np.uint8 or images.shape != (len(self.xy), 5, 270, 480):
                raise ValueError("Expected five 480×270 grayscale exposures per row")
            self.images = torch.from_numpy(images).to(device)
        self.visible = self.xy[:, 0] >= 0
        self.target = np.where(self.visible[:, None], (self.xy + .5) * [480, 270] / self.size - .5, -1)
        self.radius = 10 if split == "racketvision" else np.maximum(3, np.linalg.norm(self.size, axis=1) * .0082)

    def measure(self, pred):
        # prior.predict returns subpixel coordinates on a 1920×1080 reference grid.
        native = (pred[:, :2] + .5) * self.size / [1920, 1080] - .5
        near = np.linalg.norm(self.xy - native, axis=1) <= self.radius
        emitted = pred[:, 2] >= .46
        hit = self.visible & near & emitted
        per_clip = [hit[(self.bvid == name) & self.visible].mean() for name in np.unique(self.bvid[self.visible])]
        return dict(visible=int(self.visible.sum()), absent=int((~self.visible).sum()),
                    hit=int(hit.sum()), wrong=int((self.visible & ~near & emitted).sum()),
                    false=int((~self.visible & emitted).sum()), macro=round(float(np.mean(per_clip)), 6))


def unpack(graph, index):
    prefix, output, net = HEADS[index]
    tensors = {w.name: torch.from_numpy(numpy_helper.to_array(w).copy())
               for w in graph.initializer if w.name.startswith(prefix)}
    model = net()
    model.load_state_dict({name: tensors[prefix + name] for name in model.state_dict()})
    # The last Add in each branch maps its raw threshold to the browser's 0.46.
    node = next(n for n in graph.node if output in n.output)
    bias = next(n for n in graph.node if node.input[1] in n.output)
    if node.op_type != "Add" or bias.op_type != "Constant":
        raise ValueError("Unexpected output calibration")
    return model, float(numpy_helper.to_array(bias.attribute[0].t))


def patch_weights(graph, index, state):
    prefix = HEADS[index][0]
    for w in graph.initializer:
        if w.name.startswith(prefix):
            value = state[w.name[len(prefix):]].detach().cpu().numpy()
            w.CopyFrom(numpy_helper.from_array(value, w.name))


def predict(net, images, shift):
    wrapped = prior.BrowserModel(net.eval(), .46)
    wrapped.shift = shift
    return prior.predict(wrapped, images, batch=6)


def utility(s):
    # Frame recall and source-balanced recall. Wrong detections disrupt tracks,
    # particularly on clips manually marked as having no visible ball.
    return (.60 * s["hit"] / s["visible"] + .40 * s["macro"]
            - .25 * s["wrong"] / s["visible"] - .25 * s["false"] / max(1, s["absent"]))


def short_motion_loss(student, teacher, patch, rng, coord):
    """Keep the teacher's peak response on small displacements, using only dev backgrounds."""
    n = 12
    device = patch.device
    # A short exposure triplet can show <1 ball diameter of travel per step.
    # Freeze one real background patch and vary velocity, contrast and radius.
    bg = patch[-n:, 1:2]
    params = torch.tensor(rng.uniform(size=(n, 7)), dtype=torch.float32, device=device)
    cx, cy = 15 + params[:, 0] * 34, 15 + params[:, 1] * 34
    speed, angle = .6 + params[:, 2] * 5.4, params[:, 3] * 6.283185
    time = torch.arange(-1, 2, device=device)
    x = cx[:, None] + (speed * angle.cos())[:, None] * time
    y = cy[:, None] + (speed * angle.sin())[:, None] * time
    dist = ((coord[None, None, :, None] - y[:, :, None, None]).square()
            + (coord[None, None, None, :] - x[:, :, None, None]).square()).sqrt()
    radius, blur = .8 + params[:, 4] * 2.2, .32 + params[:, 5] * .58
    alpha = ((radius[:, None, None, None] - dist) / blur[:, None, None, None]).sigmoid()
    synthetic = torch.lerp(bg, (165 + params[:, 6] * 90)[:, None, None, None], alpha)
    with torch.no_grad():
        original = teacher(synthetic)
        peaks = original.flatten(1).topk(6, dim=1).indices
    current = student(synthetic)
    return F.smooth_l1_loss(current.flatten(1).gather(1, peaks), original.flatten(1).gather(1, peaks))


def training_loss(student, teacher, train, index, rng, pools, coord, conservative):
    positive, hard, wrong, weights, peaks = pools
    ids = np.r_[rng.choice(positive, 20, p=weights), rng.choice(hard, 6),
                rng.choice(wrong, 10), rng.choice(len(train.xy), 4)]
    loc = train.target[ids].copy()
    loc[26:36] = peaks[ids[26:36]]
    loc[36:] = rng.uniform([0, 0], [480, 270], (4, 2))
    offset = np.clip(np.rint(loc + rng.uniform(-14, 14, loc.shape) - 32), [0, 0], [416, 206]).astype(int)
    device = coord.device
    row, left, top = (torch.as_tensor(x, device=device) for x in (ids, offset[:, 0], offset[:, 1]))
    # Reversing time leaves the centre fixed. For the causal head reverse
    # the *following* three exposures so the label still targets the last.
    reverse = rng.random() < .5
    first = index if not reverse else 2 - index
    patch = train.images[row[:, None, None], first:first + 3,
                         top[:, None, None] + coord[None, :, None],
                         left[:, None, None] + coord[None, None, :]].permute(0, 3, 1, 2).float()
    if reverse:
        patch = patch.flip(1)
    xy = torch.as_tensor(train.target[ids] - offset, device=device, dtype=torch.float32)
    if rng.random() < .5:
        patch = patch.flip(3)
        xy[:, 0] = 63 - xy[:, 0]
    patch = (patch * rng.uniform(.84, 1.16) + rng.uniform(-12, 12)).clamp(0, 255)
    grid = coord[::2]
    d2 = ((grid[None, None, :] - xy[:, 0, None, None]).square()
          + (grid[None, :, None] - xy[:, 1, None, None]).square())
    target = torch.exp(-d2 / (2 * 1.25 ** 2)) * torch.as_tensor(train.visible[ids], device=device)[:, None, None]
    student.train()
    logits = student(patch)
    positive_loss = (target * F.softplus(-logits)).sum() / target.sum().clamp_min(1)
    negatives = F.softplus(logits) * (1 - target) ** 4
    with torch.no_grad():
        original = teacher(patch)
    # Distil across the patch. Saturated background logits carry little signal.
    keep = F.smooth_l1_loss(logits.clamp(-7, 7), original.clamp(-7, 7))
    regularizer = 2.4 * keep + .55 * short_motion_loss(student, teacher, patch, rng, coord) if conservative else .6 * keep
    return positive_loss + negatives.flatten(1).topk(12, 1).values.mean() + .16 * negatives.mean() + regularizer


def tune(graph, train, check, index, steps, conservative):
    device = train.images.device
    rng = np.random.default_rng(SEED + index)
    model, shift = unpack(graph, index)
    teacher = model.to(device).eval().requires_grad_(False)
    student = copy.deepcopy(teacher).requires_grad_(True)
    optimizer = torch.optim.AdamW(student.parameters(), lr=.00024, weight_decay=.001)
    coord = torch.arange(64, device=device)
    check_frames = check.images[:, index:index+3]
    baseline = check.measure(predict(teacher, check_frames, shift))
    best = dict(step=0, fraction=0., score=baseline)
    records = [best]
    selected = teacher.state_dict()
    train_pred = predict(teacher, train.images[:, index:index+3], shift)
    peaks = (train_pred[:, :2] + .5) / 4 - .5
    positive = np.flatnonzero(train.visible)
    _, source_ids, count = np.unique(train.bvid[positive], return_inverse=True, return_counts=True)
    weights = 1 / np.sqrt(count[source_ids])
    far = np.linalg.norm(peaks - train.target, axis=1) > 5
    hard = np.flatnonzero(train.visible & (far | (train_pred[:, 2] < .46)))
    wrong = np.flatnonzero((far | ~train.visible) & (train_pred[:, 2] >= .30))
    pools = positive, hard, wrong, weights / weights.sum(), peaks
    for step in range(1, steps + 1):
        optimizer.zero_grad(set_to_none=True)
        loss = training_loss(student, teacher, train, index, rng, pools, coord, conservative)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(student.parameters(), 2.)
        optimizer.step()
        if step not in (steps // 4, steps // 2, steps):
            continue
        optimizer.param_groups[0]["lr"] *= .7
        blend = copy.deepcopy(teacher)
        for fraction in ((.25, .5) if conservative else (.5, 1.)):
            state = {k: torch.lerp(v, student.state_dict()[k], fraction) for k, v in teacher.state_dict().items()}
            blend.load_state_dict(state)
            score = check.measure(predict(blend, check_frames, shift))
            candidate = dict(step=step, fraction=fraction, score=score)
            records.append(candidate)
            if (score["hit"] >= baseline["hit"] and score["false"] <= baseline["false"]
                    and utility(score) > utility(best["score"])):
                best, selected = candidate, state
        print(HEADS[index][1], step, "loss", round(loss.item(), 4), "best", best, flush=True)
    return selected, {"before": baseline, "selected": best, "candidates": records}


def verify(model, sample):
    # Independent runtime parity check on the input and exported graph.
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    session = ort.InferenceSession(model.SerializeToString(), opts, providers=["CPUExecutionProvider"])
    actual = session.run(["heatmap", "middle"], {"frames": sample.numpy()})
    with torch.no_grad():
        for i, out in enumerate(actual):
            net, shift = unpack(model.graph, i)
            np.testing.assert_allclose(out, (net.eval()(sample) + shift).numpy(), rtol=2e-5, atol=5e-5)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--base", type=Path, required=True)
    p.add_argument("--cache", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--steps", type=int, default=240)
    p.add_argument("--conservative", action="store_true",
                   help="Distil on short simulated displacements and retain at least half the original weights")
    p.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    args = p.parse_args()
    if args.steps < 4 or args.base.resolve() == (args.output / "ballnet.onnx").resolve():
        p.error("Choose at least four steps and a separate output directory")
    torch.manual_seed(SEED)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.allow_tf32 = False
    train = Samples(args.cache, "dev", args.device)
    check = Samples(args.cache, "check", args.device)
    device = torch.cuda.get_device_name() if args.device == "cuda" else "cpu"
    print(device, "dev", len(train.xy), "check", len(check.xy), flush=True)
    model = onnx.load(str(args.base))
    probe = train.images[:1, :3].cpu()
    verify(model, probe)
    report = dict(base=digest(args.base), seed=SEED, steps=args.steps, device=device, torch=torch.__version__,
                  numpy=np.__version__, cuda=torch.version.cuda, dev=len(train.xy), check=len(check.xy),
                  manifests={name: digest(LABELS / name) for name in ("sources.csv", "labels.csv")}, heads={})
    report["conservative"] = args.conservative
    for i, (_, output, _) in enumerate(HEADS):
        state, result = tune(model.graph, train, check, i, args.steps, args.conservative)
        patch_weights(model.graph, i, state)
        report["heads"][output] = result
    onnx.checker.check_model(model)
    verify(model, probe)
    args.output.mkdir(parents=True, exist_ok=True)
    output = args.output / "ballnet.onnx"
    onnx.save(model, str(output))
    report["sha256"] = digest(output)
    print("Exported", output, report["sha256"], flush=True)
    # No external evaluation clip is loaded until both selections are final.
    if (args.cache / "racketvision.npz").exists():
        external = Samples(args.cache, "racketvision", args.device)
        for i, (_, name, _) in enumerate(HEADS):
            validation = {}
            for label, graph in (("before", onnx.load(str(args.base)).graph), ("after", model.graph)):
                head, shift = unpack(graph, i)
                pred = predict(head.to(args.device), external.images[:, i:i+3], shift)
                validation[label] = external.measure(pred)
            report["heads"][name]["racketvision"] = validation
            print(name, "external", validation, flush=True)
    (args.output / "selected.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
