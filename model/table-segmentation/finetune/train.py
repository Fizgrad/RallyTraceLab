"""Fine-tune the shipping TableNet without changing its ONNX graph or IO."""
import argparse
import hashlib
import time
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnx import numpy_helper
from torch import nn
from torch.nn import functional as F

from frames import HIGHLIGHTS, rows


class TableNet(nn.Module):
    def __init__(self):
        super().__init__()

        def block(cin, cout, d1=1, d2=1):
            return nn.Sequential(nn.Conv2d(cin, cout, 3, dilation=d1, padding=d1), nn.ReLU(),
                                 nn.Conv2d(cout, cout, 3, dilation=d2, padding=d2), nn.ReLU())

        self.a = block(3, 8)
        self.b = block(8, 12)
        self.c = block(12, 16)
        self.context = block(16, 24, 2, 4)
        self.d = block(40, 16)
        self.e = block(28, 12)
        self.head = nn.Sequential(nn.Conv2d(20, 8, 3, padding=1), nn.ReLU(), nn.Conv2d(8, 1, 1))

    def forward(self, x):
        def merge(low, skip):
            up = F.interpolate(low, scale_factor=2, mode="bilinear", align_corners=False)
            return torch.cat([up, skip], dim=1)

        a = self.a(x.float() / 127.5 - 1)
        b = self.b(F.avg_pool2d(a, 2))
        c = self.c(F.avg_pool2d(b, 2))
        d = self.d(merge(self.context(F.avg_pool2d(c, 2)), c))
        return self.head(merge(self.e(merge(d, b)), a))


def verify(model, graph, samples):
    # Test the actual serialized graph before training and on every export.
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(graph.SerializeToString(), options, providers=["CPUExecutionProvider"])
    with torch.no_grad():
        logits = model(samples).cpu().numpy()
    for x, pred in zip(samples.cpu().numpy(), logits):
        actual = session.run(["mask"], {"image": x[None]})[0][0]
        np.testing.assert_allclose(actual, pred, rtol=1e-4, atol=2e-4)


def export(model, graph, samples, destination):
    for init in graph.graph.initializer:
        value = model.state_dict()[init.name].detach().cpu().numpy()
        init.CopyFrom(numpy_helper.from_array(value, init.name))
    onnx.checker.check_model(graph)
    verify(model, graph, samples)
    onnx.save(graph, destination)
    print(destination.name, hashlib.sha256(destination.read_bytes()).hexdigest(), flush=True)


def train(args):
    torch.set_num_threads(2)
    torch.manual_seed(args.seed)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False
    print(torch.__version__, torch.cuda.get_device_name(0) if args.device == "cuda" else "CPU", flush=True)
    graph = onnx.load(args.base)
    net = TableNet()
    net.load_state_dict({i.name: torch.from_numpy(numpy_helper.to_array(i).copy())
                         for i in graph.graph.initializer})
    net.to(args.device)
    with np.load(args.data) as data:
        dev = {r["bvid"] for r in rows(HIGHLIGHTS / "sources.csv") if r["split"] == "dev"}
        if not set(data["sources"]).issubset(dev):
            raise ValueError("Training sources must be development clips")
        x = torch.tensor(np.ascontiguousarray(data["x"]), device=args.device)
        y = torch.tensor(data["y"], device=args.device)
    samples = x[[0, len(x) // 2, -1]]
    verify(net, graph, samples)
    args.output.mkdir(parents=True, exist_ok=True)
    opt = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=.005)
    decay = torch.optim.lr_scheduler.CosineAnnealingLR(opt, args.steps, eta_min=args.lr * .1)
    start = time.monotonic()
    total = torch.zeros((), device=args.device)
    for step in range(1, args.steps + 1):
        ids = torch.randint(len(x), (args.batch,), device=args.device)
        target = y[ids].float() / 255
        logits = net(x[ids])
        # Supervise both the playing surface and the thin exterior strip on
        # which painted edge refinement depends. Empty images only use BCE.
        band = F.max_pool2d(target, 5, 1, 2) + F.max_pool2d(-target, 5, 1, 2)
        bce = F.binary_cross_entropy_with_logits(logits, target, weight=1 + band * 2)
        pred = logits.sigmoid()
        area = target.sum((1, 2, 3))
        dice = (2 * (pred * target).sum((1, 2, 3)) + 1) / (pred.sum((1, 2, 3)) + area + 1)
        loss = bce + .45 * ((1 - dice) * (area > 0)).mean()
        opt.zero_grad(set_to_none=True)
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 3)
        opt.step()
        decay.step()
        total += loss.detach()
        if step % 50 == 0 or step == args.steps:
            print(step, "mean loss", round(total.item() / step, 5),
                  "seconds", round(time.monotonic() - start, 2), flush=True)
        if step in (50, 150, 300, 600, args.steps):
            export(net, graph, samples, args.output / f"table-{step}.onnx")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--seed", type=int, default=2731)
    parser.add_argument("--lr", type=float, default=.00035)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--steps", type=int, default=900)
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    train(parser.parse_args())
