"""Fetch immutable public test inputs for the browser's release benchmarks."""
import hashlib
import io
import re
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

SPIN_COMMIT = "ebc8a9eac32e42cdbe2978767ef0134d67dfc123"
RACKET_COMMIT = "159c6f040dd7832570b537b3b5fd00a97fc28c15"
RAW = "https://raw.githubusercontent.com"
SPIN_HASH = "c2a5e0597117c5af59d0e56a95aa3e35f541ad255b3e2687d92dc3e0c5fb5474"
RACKET_HASHES = (
    "299088908425fc913670be9d24caecb417d7582b5c9dc81dd27433411c526070",  # racket_01.csv
    "9f7fef2d52502998a7fcf474cc17e6f93ddecd93db8d223d03514e071d4fa73b",  # racket_02.csv
    "c563e6760d213a27297edebe8db284c160f56ad71ba115cf6044cb245dddffd1",  # racket_03.csv
    "37ad7051208381f3eb59aba82a98c5ec2bb1af8bf18cac23cc3dddd165bfd84f",  # racket_04.csv
    "b307aa17ec56429a8a8cd3dfa7b6dd90c9a06b082b1493d965b293968f3dec24",  # racket_05.csv
    "60407dee6884536acb8776161e2add6befbe91ab1d87969ca41cb3ccaa889568",  # racket_06.csv
    "dfc8eeac3ecc15b65947a0c1d0b5242244a5c2001e914b75cc1ded5081ec6cdb",  # racket_07.csv
    "7144d6534ce5241df733343ed43bba5369bc5ec38850f45070e3c995928d015c",  # racket_08.csv
    "03c94312a0c437c6e57dc7f2745719b84ca30307d6ebd11ccc0361a05ff838db",  # racket_09.csv
    "74b5c9630120a87c236633578aec58c0d2278f6b336e21c224eb881cfccdea21",  # racket_10.csv
)

CADENCE_COMMIT = "36471a76b969a0340df59258a813bf8214e68e7c"
CADENCE_FILES = {
    "test/test_1.json": "b2f873a0749eb02c23d479501e7cdc46e41d43a96cde8281910f3bc4ced7d011",
    "test/test_2.json": "c966d06dbef07b35b57a53e44bd9b6d41c07d3a85de2cb7709fdfd8735b53252",
    "test/test_3.json": "4f0491d5c01e010df00b001adac906d7a2e9fc0d5dac72ad5a39d5394f249c64",
    "test/test_4.json": "dc0bdf8c002b6700216a11feaec673ab163ad443aa0582e292a40a610c92f821",
    "test/test_5.json": "4c9e5f6d13fd54e4da02f90ef80a751704c1ea68236762ba612871848cce870a",
    "test/test_6.json": "66cb0ad090496711aec2aadda6a1c6ba67016c5c9a3994750be1f117ac95ba64",
    "test/test_7.json": "745f3571bfef87a5035847a1126f410e65c4cc60c6c62970ecb907728d5c637a",
    "train/game_1.json": "ef0fdbf0a2dcb0bf1004a2f6a55c71e6dc1fc87939e5fa9aa7a14750dc8c25e0",
    "train/game_2.json": "7466f1f8c46316406ae224a17491354eac89f9cc2de858633b6f893573db4fe7",
    "train/game_3.json": "b15160849fb31d18147faacb81aa45284155064f9c590468a2e7933dba8f60bb",
    "train/game_4.json": "9d6a558a1a933341b9c9beabc8561327da928e387d4fe743a492f76627207271",
    "train/game_5.json": "df691b76600bd8e417322d3732e60507200c6e1d35507b9848ed66deccf44c3f",
}

def fetch(url, checksum):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                data = response.read()
            break
        except (TimeoutError, urllib.error.URLError):
            if attempt == 2:
                raise
            time.sleep(1 + attempt)
    if hashlib.sha256(data).hexdigest() != checksum:
        raise ValueError(f"Unexpected SHA-256 for {url}")
    return data

def main(destination):
    rackets = destination / "rackets" / "data" / "test"
    flight = destination / "flight"
    rackets.mkdir(parents=True, exist_ok=True)
    flight.mkdir(parents=True, exist_ok=True)
    data = fetch(f"{RAW}/cogsys-tuebingen/spindoe/{SPIN_COMMIT}/data/trajectories/trajectories.zip", SPIN_HASH)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for member in archive.namelist():
            name = Path(member).name
            if re.fullmatch(r"(?:index|[0-9]{3})\.csv", name):
                (flight / name).write_bytes(archive.read(member))
    for index, checksum in enumerate(RACKET_HASHES, start=1):
        name = f"racket_{index:02}.csv"
        (rackets / name).write_bytes(fetch(f"{RAW}/gossardt/tt_rackets/{RACKET_COMMIT}/data/test/{name}", checksum))

    for name, checksum in CADENCE_FILES.items():
        folder = "data/raw/game_data"
        local = destination / "cadence" / folder / name
        local.parent.mkdir(parents=True, exist_ok=True)
        local.write_bytes(fetch(f"{RAW}/moamal01/table_tennis_data/{CADENCE_COMMIT}/{folder}/{name}", checksum))

if __name__ == "__main__":
    main(Path(sys.argv[1]))
