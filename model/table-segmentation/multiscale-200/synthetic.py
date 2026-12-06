import argparse
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

W, H = 256, 144
corners = np.array(
    [[-1.37, -0.7625, 0], [1.37, -0.7625, 0], [1.37, 0.7625, 0], [-1.37, 0.7625, 0]]
)


def unit(a):
    return a / np.linalg.norm(a)


def generate(r):
    idx = lambda a, b: int(r.integers(a, b))

    def col(lo, hi):
        return tuple(map(int, r.integers(lo, hi, 3)))

    base = col(20, 160)
    floor = col(35, 180)
    strip = np.linspace(base, floor, H).clip(0, 255).astype(np.uint8)
    im = Image.fromarray(np.tile(strip[:, None, :], (1, W, 1)))
    draw = ImageDraw.Draw(im)
    for k in range(idx(5, 16)):
        x, y, sw, sh = idx(-30, W), idx(-18, H), idx(8, 97), idx(5, 55)
        draw.rectangle((x, y, x + sw, y + sh), fill=col(9, 196), outline=col(15, 180))
    mask = Image.new("L", (W, H))
    md = ImageDraw.Draw(mask)
    angle = r.uniform(0, 2 * np.pi)
    radius = r.uniform(2.9, 5.8)
    eye = np.array(
        [radius * np.cos(angle), radius * np.sin(angle), r.uniform(0.9, 3.9)]
    )
    f = unit(np.array([0, 0, -0.08]) - eye)
    right = unit(np.cross(f, [0, 0, 1]))
    up = np.cross(right, f)
    cam = np.array([right, -up, f])
    focus = r.uniform(230, 325)
    cx = r.uniform(0.36, 0.64) * W
    cy = r.uniform(0.4, 0.67) * H

    def proj(points):
        v = (np.asarray(points) - eye) @ cam.T
        return [tuple(map(float, p)) for p in v[:, :2] / v[:, 2:] * focus + [cx, cy]]

    def line(points, colour, width):
        draw.line(proj(points), fill=colour, width=width)

    pts = proj(corners)
    if r.random() < 0.13:
        return np.asarray(im), np.asarray(mask), np.full((4, 2), np.nan)
    depth = r.uniform(0.03, 0.12)
    edge = col(12, 65)
    for i in range(4):
        a, b = corners[i], corners[(i + 1) % 4]
        az = a - [0, 0, depth]
        bz = b - [0, 0, depth]
        draw.polygon(proj([a, b, bz, az]), fill=edge)
        line([a * 0.83, a * 0.83 - [0, 0, 0.65]], edge, idx(1, 4))
    c = np.array(col(20, 145))
    if r.random() < 0.83:
        c[0] = int(r.uniform(0.18, 0.85) * max(c[1:]))
    face = tuple(map(int, c))
    draw.polygon(pts, fill=face)
    md.polygon(pts, fill=1)
    paint = col(140, 246)
    if r.random() < 0.96:
        draw.line(pts + pts[:1], fill=paint, width=1)
    if r.random() < 0.8:
        line([[-1.37, 0, 0], [1.37, 0, 0]], paint, 1)
    a, b = [0, -0.82, 0], [0, 0.82, 0]
    at, bt = [0, -0.82, 0.1525], [0, 0.82, 0.1525]
    line([a, at], edge, 2)
    line([b, bt], edge, 2)
    line([at, bt], paint, 1)
    for frac in np.linspace(0, 1, 17):
        y = -0.82 + 1.64 * frac
        line([[0, y, 0], [0, y, 0.15]], edge, 1)
    if r.random() < 0.7:
        x = idx(0, W)
        y = idx(0, H)
        draw.ellipse((x, y, x + idx(4, 18), y + idx(13, 55)), fill=col(8, 220))
    return np.asarray(im), np.asarray(mask), np.array(pts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build segmentation masks for synthetic training and evaluation.")
    parser.add_argument("output", type=Path)
    output = parser.parse_args().output
    output.mkdir(parents=True, exist_ok=True)
    for name, seed, n in [("synth_train", 3643, 640), ("synth_challenge", 8173, 120)]:
        r = np.random.default_rng(seed)
        data = [generate(r) for _ in range(n)]
        np.savez(
            output / (name + ".npz"),
            images=np.array([v[0] for v in data]),
            masks=np.array([v[1] for v in data]),
            corners=np.array([v[2] for v in data]),
        )
