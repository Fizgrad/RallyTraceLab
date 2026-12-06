"""Check the public clip inventory and, optionally, local decoded frames."""
import argparse
import csv
import hashlib
import json
import os
import re
import subprocess
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path
from urllib.parse import urlsplit


def require(condition, message):
    if not condition:
        raise ValueError(message)


def file_hash(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            digest.update(block)
    return digest.hexdigest()


def pts_hash(values):
    return hashlib.sha256(",".join(map(str, values)).encode("ascii")).hexdigest()


def check_row(row):
    bv = row["bvid"]
    require(re.fullmatch(r"BV[0-9A-Za-z]{10}", bv), f"Invalid BV {bv}")
    url = urlsplit(row["source_url"])
    require(url.hostname == "www.bilibili.com" and url.path.rstrip("/") == f"/video/{bv}", f"{bv} URL")
    for key in ("retained_source_sha256", "full_source_sha256", "clip_sha256", "crop_sha256", "frame_pts_sha256"):
        require(re.fullmatch(r"[0-9a-f]{64}", row[key]), f"{bv} {key}")
    for key in ("phash_12pct", "phash_50pct", "phash_88pct"):
        require(re.fullmatch(r"[0-9a-f]{16}", row[key]), f"{bv} {key}")
    source_bytes = int(row["source_asset_bytes"])
    retained_bytes = int(row["retained_source_bytes"])
    scope = "complete" if retained_bytes == source_bytes else "prefix"
    require(0 < retained_bytes <= source_bytes and row["source_hash_scope"] == scope, f"{bv} hash scope")
    require(row["full_source_file"] == f"原始视频/{bv}.mp4", f"{bv} local source path")
    if scope == "complete":
        require(row["retained_source_sha256"] == row["full_source_sha256"], f"{bv} full SHA")
    require(int(row["full_source_frames"]) >= int(row["source_frame_start"]) + int(row["decoded_frames"])
            and int(row["full_source_duration_ticks"]) >= int(row["source_end_pts_exclusive"]),
            f"{bv} complete source extent")
    tb = Fraction(row["source_time_base"])
    start = int(row["source_start_pts"])
    end = int(row["source_end_pts_exclusive"])
    duration = (end - start) * tb
    require(start * tb == Fraction(row["source_start_s"]), f"{bv} start")
    require(end * tb == Fraction(row["source_end_s_exclusive"]), f"{bv} end")
    require(duration == Fraction(row["retained_s"]) and 2.5 <= duration <= 5, f"{bv} duration")
    require(int(row["decoded_frames"]) > 0 and int(row["source_frame_start"]) >= 0, f"{bv} frame count")
    for axis, size in (("x", "width"), ("y", "height")):
        offset = int(row[f"crop_{axis}_px"])
        crop_size = int(row[f"crop_{size}_px"])
        require(offset > 0 and crop_size > 0 and
                2 * offset + crop_size == int(row[f"source_{size}_px"]), f"{bv} crop {axis}")
    for prefix in ("source", "crop"):
        if f"{prefix}_sar" not in row:
            continue
        sar = Fraction(row[f"{prefix}_sar"])
        require(sar > 0, f"{bv} {prefix} sample aspect ratio")
        width = int(row[f"{prefix}_width_px"])
        height = int(row[f"{prefix}_height_px"])
        natural = (int(width * max(1, sar) + Fraction(1, 2)),
                   int(height * max(1, 1 / sar) + Fraction(1, 2)))
        require(natural == (int(row[f"{prefix}_display_width_px"]), int(row[f"{prefix}_display_height_px"])),
                f"{bv} {prefix} display dimensions")
    require(row["event_group"] and row["uploader_id"].isdigit(), f"{bv} group")
    if row["selection"] == "prior_diagnostic":
        require(row["split"] == "development", f"{bv} diagnostic leak")
    else:
        require(row["selection"] == "new_selection", f"{bv} selection")


def ffprobe(path, binary, fields, source=False):
    cmd = [binary, "-v", "error", "-threads", "1", "-select_streams", "v:0",
           "-show_entries", fields, "-of", "json", str(path)]
    result = subprocess.run(cmd, check=True, capture_output=True, text=True)
    # A retained source prefix can end mid-packet after the selected interval.
    if not source:
        require(not result.stderr.strip(), f"{path.name} decode errors: {result.stderr[:200]}")
    return json.loads(result.stdout)


def check_media(row, root, binary, decode_sources):
    bv = row["bvid"]
    tb = Fraction(row["source_time_base"])
    start = int(row["source_start_pts"])
    end = int(row["source_end_pts_exclusive"])
    frames = int(row["decoded_frames"])
    for directory, crop in (("clips", False), ("cropped", True)):
        path = root / directory / f"{bv}.mp4"
        prefix = "crop" if crop else "source"
        require(file_hash(path) == row["crop_sha256" if crop else "clip_sha256"], f"{bv} {directory} SHA")
        meta = ffprobe(path, binary, "stream=width,height,sample_aspect_ratio,time_base,pix_fmt,codec_name,duration_ts:frame=best_effort_timestamp")
        video = meta["streams"][0]
        ticks = [int(f["best_effort_timestamp"]) for f in meta["frames"]]
        require(len(ticks) == frames and ticks[0] == 0 and
                all(a < b for a, b in zip(ticks, ticks[1:])), f"{bv} {directory} frames")
        require(pts_hash(ticks) == row["frame_pts_sha256"] and Fraction(video["time_base"]) == tb,
                f"{bv} {directory} PTS")
        require(video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p", f"{bv} encoding")
        require(video["width"] == int(row[f"{prefix}_width_px"]) and
                video["height"] == int(row[f"{prefix}_height_px"]), f"{bv} dimensions")
        if f"{prefix}_sar" in row:
            sar = Fraction(video.get("sample_aspect_ratio", "1:1").replace(":", "/"))
            require(sar == Fraction(row[f"{prefix}_sar"]), f"{bv} {directory} sample aspect ratio")
        expected_end = int(row["crop_container_duration_ticks"]) if crop else end - start
        require(int(video["duration_ts"]) == expected_end, f"{bv} {directory} container duration")
    full = root / row["full_source_file"]
    require(full.stat().st_size == int(row["source_asset_bytes"]) and
            file_hash(full) == row["full_source_sha256"], f"{bv} complete source bytes")
    if decode_sources:
        cmd = [binary, "-v", "error", "-err_detect", "explode", "-threads", "2", "-select_streams", "v:0",
               "-count_frames", "-show_entries", "stream=time_base,duration_ts,nb_read_frames", "-of", "json", str(full)]
        result = subprocess.run(cmd, check=True, capture_output=True, text=True)
        require(not result.stderr.strip(), f"{bv} complete source decode: {result.stderr[:200]}")
        stream = json.loads(result.stdout)["streams"][0]
        require(Fraction(stream["time_base"]) == tb and int(stream["nb_read_frames"]) == int(row["full_source_frames"])
                and int(stream["duration_ts"]) == int(row["full_source_duration_ticks"]), f"{bv} complete timeline")
    retained = root / "源视频区段" / f"{bv}.mp4"
    require(retained.stat().st_size == int(row["retained_source_bytes"]) and
            file_hash(retained) == row["retained_source_sha256"], f"{bv} retained bytes")
    source = ffprobe(retained, binary, "stream=time_base:packet=pts", source=True)
    require(Fraction(source["streams"][0]["time_base"]) == tb, f"{bv} source time base")
    pts = sorted(int(p["pts"]) for p in source["packets"] if "pts" in p)
    first = int(row["source_frame_start"])
    window = pts[first:first + frames]
    require(len(window) == frames and window[0] == start and pts[first + frames] == end and
            pts_hash([t - start for t in window]) == row["frame_pts_sha256"], f"{bv} source interval")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=Path(__file__).with_name("sources.csv"))
    parser.add_argument("--media-root", type=Path, help="Check the local source bytes and decode every original and cropped clip")
    parser.add_argument("--decode-sources", action="store_true", help="Also decode every frame in each full source")
    parser.add_argument("--ffprobe", default=os.environ.get("FFPROBE", "ffprobe"))
    parser.add_argument("--workers", type=int, default=3)
    args = parser.parse_args()
    if args.decode_sources and args.media_root is None:
        parser.error("--decode-sources requires --media-root")
    with args.csv.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source))
    # Each published collection has a frozen source count and an exact split.
    # Identity checks below catch copies of the same video at a different path.
    if len(rows) == 200:
        expected_split = {"development": 140, "sealed": 60}
        previous = Path(__file__).with_name("sources.csv")
        with previous.open(encoding="utf-8", newline="") as stream:
            earlier = list(csv.DictReader(stream))
        for key in ("bvid", "uploader_id", "clip_sha256"):
            require({r[key] for r in earlier}.isdisjoint(r[key] for r in rows), f"Previous collection shares {key}")
        expected_diagnostic, expected_frames = 0, 21941
        expected_seconds = Fraction(91215481, 120000)
    else:
        expected_split = {"development": 69, "sealed": 31}
        expected_diagnostic, expected_frames = 8, 10889
        expected_seconds = Fraction("380.070875")
    require(len(rows) == sum(expected_split.values()), "Unexpected source count")
    for row in rows:
        check_row(row)
    for key in ("bvid", "uploader_id", "full_source_sha256", "retained_source_sha256", "clip_sha256", "crop_sha256"):
        require(len({r[key] for r in rows}) == len(rows), f"Repeated {key}")
    require(Counter(r["split"] for r in rows) == expected_split, "Split counts")
    require(Counter(r["selection"] for r in rows)["prior_diagnostic"] == expected_diagnostic, "Known clip count")
    dev_events = {r["event_group"] for r in rows if r["split"] == "development"}
    require(not any(r["event_group"] in dev_events for r in rows if r["split"] == "sealed"), "Shared event group")
    frame_count = sum(int(r["decoded_frames"]) for r in rows)
    seconds = sum(Fraction(r["retained_s"]) for r in rows)
    require(frame_count == expected_frames and seconds == expected_seconds, "Total source frames or duration")
    if args.media_root:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            list(pool.map(lambda row: check_media(row, args.media_root, args.ffprobe, args.decode_sources), rows))
    print(f"Verified {len(rows)} sources, {frame_count} frames, {float(seconds):.6f} seconds")
    if args.media_root:
        print(f"Verified {len(rows)} full and retained inputs, decoded {2*len(rows)} clips, and checked presentation timestamps")


if __name__ == "__main__":
    main()
