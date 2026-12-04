#!/usr/bin/env python3
"""Build small, offline APK assets from the public-domain OurAirports dataset."""
import argparse
from collections import defaultdict
import csv
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import tempfile
from urllib.request import Request, urlopen

REVISION = "a61474221b74d1acec6871f8fd18303127723c98"
BASE = f"https://raw.githubusercontent.com/davidmegginson/ourairports-data/{REVISION}"
HASHES = {
    "airports.csv": "6daf3cc78c5406332644d1240664c9dc61102306640e2fcffbe553b66f892407",
    "runways.csv": "9ec61321da5d22087b026dcc0ac4fb9f77109d27a436893eabe609fa7f46c56d",
}
OUTPUT = Path(__file__).resolve().parents[1] / "web/public/airport-index"
CODE = re.compile(r"[A-Z0-9]{3,4}")


def csv_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def coordinates(lat, lon):
    try:
        y, x = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if -90 <= y <= 90 and -180 <= x <= 180:
        return [round(y, 6), round(x, 6)]
    return None


def width(value):
    try:
        size = float(value)
        return round(size, 1) if math.isfinite(size) and size > 0 else 100
    except (TypeError, ValueError):
        return 100


def bucket(code):
    hash_value = 0
    for char in code:
        hash_value = (31 * hash_value + ord(char)) & 255
    return f"{hash_value:02x}"


def build(directory, output):
    runways = defaultdict(list)
    for row in csv_rows(directory / "runways.csv"):
        if row["closed"] == "1":
            continue
        low = coordinates(row["le_latitude_deg"], row["le_longitude_deg"])
        high = coordinates(row["he_latitude_deg"], row["he_longitude_deg"])
        if low is None or high is None or low == high:
            continue
        runways[row["airport_ident"]].append({
            "leIdent": row["le_ident"] or "?", "heIdent": row["he_ident"] or "?",
            "le": low, "he": high, "widthFt": width(row["width_ft"]),
        })

    # Prioritize the canonical ident over aliases, consistently with upstream.
    lookup = {}
    for row in csv_rows(directory / "airports.csv"):
        ident, iata, icao = (row[key].strip().upper() for key in ("ident", "iata_code", "icao_code"))
        point = coordinates(row["latitude_deg"], row["longitude_deg"])
        if not point or row["type"] == "closed" or not any(CODE.fullmatch(c) for c in (ident, iata, icao)):
            continue
        item = {
            "icao": ident, "name": iata or ident, "fullName": row["name"], "lat": point[0], "lon": point[1],
            "runways": runways.get(ident, []), "city": row["municipality"] or None,
        }
        for priority, code in ((0, iata), (1, icao), (2, ident)):
            if CODE.fullmatch(code) and (code not in lookup or lookup[code][0] < priority):
                lookup[code] = priority, item
    shards = {f"{i:02x}": {} for i in range(256)}
    for code, (_, item) in sorted(lookup.items()):
        shards[bucket(code)][code] = item
    output.mkdir(parents=True, exist_ok=True)
    for name, data in shards.items():
        (output / f"{name}.json").write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8",
        )
    print(f"Indexed {len(lookup)} airport codes in {len(shards)} APK assets from OurAirports {REVISION[:12]}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv-dir", type=Path, help="use previously downloaded pinned CSVs")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        directory = args.csv_dir or Path(tmp)
        for name, expected in HASHES.items():
            dest = directory / name
            if not args.csv_dir:
                request = Request(f"{BASE}/{name}", headers={"User-Agent": "Skylight-Android-build"})
                with urlopen(request, timeout=45) as source, dest.open("wb") as target:
                    shutil.copyfileobj(source, target)
            if hashlib.sha256(dest.read_bytes()).hexdigest() != expected:
                parser.exit(1, f"Unexpected checksum for {name}; expected OurAirports snapshot {REVISION}.\n")
        build(directory, args.output)


if __name__ == "__main__":
    main()
