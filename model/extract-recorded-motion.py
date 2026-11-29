"""Select three openly licensed, anonymous professional forehand swing examples.

python3 model/extract-recorded-motion.py /path/to/Raw.zip /path/to/Processed.zip
Source: Tabrizi, Javani & Pashazadeh (2020), DOI 10.17632/b7bc9y232m.2, CC BY 4.0.
"""
import csv
import hashlib
import json
import math
import runpy
import sys
from pathlib import Path
from statistics import median
from zipfile import ZipFile

here = Path(__file__).resolve().parent
summary = runpy.run_path(str(here / "extract-stroke-motion.py"))
raw_path, processed_path = map(Path, sys.argv[1:3])
if [hashlib.sha256(p.read_bytes()).hexdigest() for p in [raw_path, processed_path]] != summary["SHA"]:
    raise SystemExit("Expected the two archives of Mendeley Data version 2.")

samples = {}
with ZipFile(raw_path) as raw, ZipFile(processed_path) as processed:
    target = summary["summarize"](raw, processed)
    accepted = set(processed.namelist())
    best = {}
    for row in csv.DictReader(raw.read("Raw/Samples-Scores/Samples-Scores.csv").decode().splitlines()):
        if not row["Player"].startswith("P") or median(float(row["C"+str(i)]) for i in range(1,6)) < 80:
            continue
        folder, key = summary["TYPES"][row["Stroke"].strip().upper()]
        record = row["# "].strip()
        if f"Processed/{folder}/{record}.csv" not in accepted:
            continue
        rows = list(csv.reader(raw.read(f"Raw/Sensory-Data/{record}.csv").decode().splitlines()))
        result = summary["curve_summary"](rows)
        if not result:
            continue
        before, after, speed, *curve = result
        group = target[key]
        # Compare on dimensionless scales, then break ties by public record ID.
        distance = sum(math.log(a/b)**2 for a,b in zip(
            (before*1000, after*1000, speed), (*group["windowMs"], group["peakDps"])))
        distance += sum((a-b)**2 for a,b in zip(curve,group["activity"]))/len(curve)
        rank = (distance, int(record))
        if key not in best or rank < best[key]:
            best[key] = rank
            samples[key] = {"record":record, "hz":100, "peakFrame":round(before*100,4),
                            "gyro":[list(map(float,r[8:11])) for r in rows]}

out = here.parent / "dist/assets/recorded-motion-data.js"
header = """/* Derived from Tabrizi, Javani and Pashazadeh, Mendeley Data V2 (2020).
 * Original sensor samples: https://doi.org/10.17632/b7bc9y232m.2
 * CC BY 4.0, https://creativecommons.org/licenses/by/4.0/.
 * Selected trials; retained only local angular rates in deg/s. See model/extract-recorded-motion.py.
 */
"""
out.write_text(header + "(() => {\n  const samples = " + json.dumps(samples,separators=(",",":")) +
               ";\n  if(typeof module!=='undefined' && module.exports) module.exports=samples;\n"
               "  if(typeof window!=='undefined') window.RubberRecordedSamples=samples;\n})();\n")
print({k:(v['record'],len(v['gyro']),v['peakFrame']) for k,v in samples.items()})
