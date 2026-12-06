"""Train the multiscale tabletop segmenter and export its three logits as ONNX."""

import argparse
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


def convolution(inputs, outputs, kernel=3, stride=1, dilation=1, groups=1):
    return nn.Sequential(
        nn.Conv2d(inputs, outputs, kernel, stride, padding=(kernel // 2) * dilation,
                  groups=groups, dilation=dilation, bias=False),
        nn.BatchNorm2d(outputs), nn.ReLU(inplace=True),
    )


def separable(inputs, outputs, stride=1, dilation=1):
    return nn.Sequential(convolution(inputs, inputs, 3, stride, dilation, inputs),
                         convolution(inputs, outputs, 1))


class TablePyramid(nn.Module):
    def __init__(self):
        super().__init__()
        self.a = convolution(3, 12, stride=2)
        self.b = nn.Sequential(separable(12, 20, 2), separable(20, 20))
        self.c = nn.Sequential(separable(20, 32, 2), separable(32, 32))
        self.d = nn.Sequential(separable(32, 48, 2), separable(48, 48, dilation=2),
                               separable(48, 48, dilation=3))
        self.upc = separable(80, 32)
        self.upb = separable(52, 24)
        self.upa = separable(36, 20)
        self.head = nn.Conv2d(20, 3, 1)

    def forward(self, image):
        def merge(features, skip):
            return torch.cat((F.interpolate(features, scale_factor=2, mode="nearest"), skip), dim=1)

        a = self.a(image.float() / 127.5 - 1)
        b = self.b(a)
        c = self.c(b)
        d = self.d(c)
        x = self.upc(merge(d, c))
        x = self.upb(merge(x, b))
        x = self.upa(merge(x, a))
        return F.interpolate(self.head(x), scale_factor=2, mode="bilinear", align_corners=False)


class ExportHeads(nn.Module):
    def __init__(self, network):
        super().__init__()
        self.m = network

    def forward(self, image):
        logits = self.m(image)
        return logits[:, :1], logits[:, 1:2], logits[:, 2:3]


def augment(images, labels):
    count = len(images)

    def rand(*shape):
        return torch.rand(shape, device=images.device)

    sx = (.62 + 1.55 * rand(count)) * torch.where(rand(count) > .5, 1., -1.)
    sy = (.77 + .52 * rand(count)) * sx.abs()
    angle = (rand(count) - .5) * .30
    shear = (rand(count) - .5) * .18
    matrix = torch.stack([
        angle.cos() * sx, -angle.sin() * sy * .56 + shear, (rand(count) - .5) * .63,
        angle.sin() * sx * 1.78, angle.cos() * sy, (rand(count) - .5) * .76,
    ], dim=1).reshape(count, 2, 3)
    grid = F.affine_grid(matrix, images.shape, align_corners=False)
    images = F.grid_sample(images, grid, align_corners=False)
    inside = F.grid_sample(torch.ones_like(images[:, :1]), grid, align_corners=False)
    # Include small videos embedded in independently coloured or textured backgrounds.
    background = images.roll(3, 0)
    flat = rand(count, 3, 1, 1) * 150
    images += (1 - inside) * (rand(count, 1, 1, 1) > .5) * background + (1 - inside) * flat * .4
    maps = F.grid_sample(labels[:, :3], grid, mode="nearest", align_corners=False)
    images = (images * (.74 + .62 * rand(count, 1, 1, 1)) * (.78 + .45 * rand(count, 3, 1, 1))
              + 36 * (rand(count, 3, 1, 1) - .5)).clamp(0, 255)
    return images, maps, labels[:, 3, 0, 0].reshape(-1, 1, 1, 1)


def loss_fn(logits, truth, available):
    surface = truth[:, :1]
    probability = logits[:, :1].sigmoid()
    weight = (available > 0).float()
    ce = F.binary_cross_entropy_with_logits(logits[:, :1], surface, reduction="none")
    dice = (2 * (probability * surface).sum((2, 3)) + 1) / ((probability + surface).sum((2, 3)) + 1)
    segmentation = (ce * (1 + 2 * surface) * weight).mean() + (weight.flatten() * (1 - dice[:, 0])).mean()
    landmarks = truth[:, 1:]
    vicinity = F.max_pool2d(landmarks, 13, stride=1, padding=6)
    # A missing annotation on an occluded corner does not create a negative example.
    known = torch.where(available == 2, 0., torch.where(available == 1, 1., vicinity))
    ce = F.binary_cross_entropy_with_logits(logits[:, 1:], landmarks, reduction="none")
    return segmentation + (ce * (1 + 36 * landmarks) * known).mean()


def train(args):
    torch.set_num_threads(3)
    torch.manual_seed(6731)
    dev = torch.device(args.device)
    batches = [("train", 7), ("open", 3), ("synth", 6)]
    if args.stage == 2:
        batches = [("train", 4), ("new", 7), ("open", 2), ("synth", 3)]
    datasets = {}
    for name, _ in batches:
        with np.load(args.work / (name + ".npz")) as saved:
            images = torch.from_numpy(saved["x"]).permute(0, 3, 1, 2).contiguous().to(dev)
            datasets[name] = (images, torch.from_numpy(saved["y"]).to(dev))
    model = TablePyramid().to(dev)
    if args.stage == 2:
        model.load_state_dict(torch.load(args.work / "stage1.pt", map_location=dev, weights_only=True))
    optimizer = torch.optim.AdamW(model.parameters(), lr=.0027 if args.stage == 1 else .0012)
    for step in range(901):
        samples = []
        for name, n in batches:
            images, labels = datasets[name]
            indices = torch.randint(len(images), (n,), device=dev)
            samples.append((images[indices].float(), labels[indices].float()))
        images, labels = [torch.cat([sample[i] for sample in samples]) for i in (0, 1)]
        images, maps, available = augment(images, labels)
        loss = loss_fn(model(images), maps, available)
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        optimizer.step()
        if step in (480, 700):
            optimizer.param_groups[0]["lr"] *= .42
        if step in (300, 600, 900):
            print(f"stage {args.stage}, step {step}, loss {loss.item():.6f}", flush=True)
    model.eval()
    torch.save(model.state_dict(), args.work / f"stage{args.stage}.pt")
    torch.onnx.export(ExportHeads(model), torch.zeros(1, 3, 144, 256, dtype=torch.uint8, device=dev),
                      args.work / f"stage{args.stage}.onnx", dynamo=False, input_names=["image"],
                      output_names=["mask", "corners", "ends"], opset_version=15)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", required=True, type=int, choices=(1, 2))
    parser.add_argument("--work", required=True, type=Path)
    parser.add_argument("--device", default="cuda")
    train(parser.parse_args())
