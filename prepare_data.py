"""Fetch, validate and atomically publish ECB reference series against EUR."""

import argparse
import csv
import hashlib
import io
import json
import os
import re
import tempfile
from datetime import date
from decimal import Decimal
from pathlib import Path
from urllib.request import Request, urlopen

URL = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata"
RIGHTS = "https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html"
PATH = Path(__file__).parent / "data" / "processed" / "ecb-usd.json"
FIRST = "1999-01-04"
MAX_BYTES = 5_000_000
CURRENCIES = ("USD", "GBP", "CAD", "CHF")


def series(currency):
    return f"EXR.D.{currency}.EUR.SP00.A"


def source_url(currency):
    return URL.replace(".USD.", f".{currency}.")


def checksum(value):
    return hashlib.sha256(value).hexdigest()


def encode(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def validate_rows(rows, retrieved, currency="USD"):
    previous = None
    worst_gap = 0
    unusual_moves = []
    for day, rate in rows:
        day_number = date.fromisoformat(day)
        if day_number.isoformat() != day or day > retrieved or day_number.weekday() > 4:
            raise ValueError(f"Invalid observation date: {day}")
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,8})?", rate):
            raise ValueError(f"Invalid observation value: {rate}")
        value = Decimal(rate)
        if not Decimal("0.4") <= value <= Decimal("2.5"):
            raise ValueError(f"Suspicious {currency}/EUR value: {rate}")
        if previous:
            gap = (day_number - previous[0]).days
            if gap < 1:
                raise ValueError(f"Duplicate or unsorted observation: {day}")
            worst_gap = max(worst_gap, gap)
            # The SNB discontinued its minimum exchange rate on this date.
            verified_chf_move = (currency == "CHF" and day == "2015-01-15"
                                 and previous[1] == Decimal("1.201") and value == Decimal("1.028"))
            if not verified_chf_move and not Decimal("0.9") <= value / previous[1] <= Decimal("1.1"):
                unusual_moves.append(day)
        previous = day_number, value
    if len(rows) < 6500 or rows[0][0] != FIRST or worst_gap > 7 or unusual_moves:
        raise ValueError(f"Unexpected coverage or rate jumps (maximum gap {worst_gap}, jumps {unusual_moves})")
    return worst_gap


def metadata(rows, closures, raw_sha, retrieved, currency="USD"):
    return {
        "source": "European Central Bank",
        "url": source_url(currency),
        "reuse": RIGHTS,
        "series": series(currency),
        "frequency": "daily business days",
        "quality": "normal official reference observation",
        "unit": f"{currency} per EUR",
        "imputation": "none",
        "retrieved": retrieved,
        "first": rows[0][0],
        "last": rows[-1][0],
        "count": len(rows),
        "knownClosures": len(closures),
        "maxGapDays": validate_rows(rows, retrieved, currency),
        "rawSha256": raw_sha,
        "version": f"ecb-{currency.lower()}-" + checksum(encode([rows, closures])),
    }


def parse(raw, retrieved, currency="USD"):
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    expected = {
        "KEY": series(currency), "FREQ": "D", "CURRENCY": currency,
        "CURRENCY_DENOM": "EUR", "EXR_TYPE": "SP00", "EXR_SUFFIX": "A",
        "UNIT": currency, "UNIT_MULT": "0",
    }
    if not set(expected).union({"TIME_PERIOD", "OBS_VALUE", "OBS_STATUS"}).issubset(reader.fieldnames or []):
        raise ValueError("Unexpected ECB CSV schema")
    rows = []
    closures = []
    for row in reader:
        if None in row or any(row[key] != value for key, value in expected.items()):
            raise ValueError("Unexpected observation series, status, or units")
        if row["OBS_STATUS"] == "H" and row["OBS_VALUE"] == "":
            closures.append(row["TIME_PERIOD"])
        elif row["OBS_STATUS"] == "A":
            rows.append([row["TIME_PERIOD"], row["OBS_VALUE"]])
        else:
            raise ValueError("Unexpected ECB observation status")
    rows.sort()
    closures.sort()
    validate_closures(rows, closures, retrieved)
    result = {"metadata": metadata(rows, closures, checksum(raw), retrieved, currency),
              "observations": rows, "closures": closures}
    if (date.fromisoformat(retrieved) - date.fromisoformat(rows[-1][0])).days > 10:
        raise ValueError("Downloaded series is stale")
    return result


def validate_closures(rows, closures, retrieved):
    observed_dates = {row[0] for row in rows}
    if sorted(set(closures)) != closures:
        raise ValueError("Duplicate or unsorted ECB closures")
    for day in closures:
        if date.fromisoformat(day).isoformat() != day or not FIRST <= day <= retrieved or day in observed_dates:
            raise ValueError("Invalid ECB closure")


def read(path, currency="USD"):
    result = json.loads(path.read_bytes())
    meta, rows = result["metadata"], result["observations"]
    if not re.fullmatch(r"[a-f0-9]{64}", meta["rawSha256"]):
        raise ValueError("Invalid source checksum")
    validate_closures(rows, result["closures"], meta["retrieved"])
    if meta != metadata(rows, result["closures"], meta["rawSha256"], meta["retrieved"], currency):
        raise ValueError("Metadata or observation checksum mismatch")
    return result


def compare_previous(previous, result):
    old = {day: Decimal(value) for day, value in previous["observations"]}
    new = {day: Decimal(value) for day, value in result["observations"]}
    missing = old.keys() - new.keys()
    revisions = [day for day in old.keys() & new.keys() if old[day] != new[day]]
    removed_closures = set(previous["closures"]) - set(result["closures"])
    if missing or revisions or removed_closures:
        raise ValueError(f"ECB historical changes need review: missing {sorted(missing)[:5]}, "
                         f"revised {sorted(revisions)[:5]}, closure changes {sorted(removed_closures)[:5]}")
    return bool(new.keys() - old.keys() or set(result["closures"]) - set(previous["closures"]))


def refresh(path=PATH, download=None, today=None, currency="USD"):
    if download is None:
        def download():
            request = Request(source_url(currency), headers={"Accept": "text/csv", "User-Agent": "Taharri/3.0"})
            with urlopen(request, timeout=30) as reply:
                if not reply.geturl().startswith("https://data-api.ecb.europa.eu/"):
                    raise ValueError("Unexpected dataset origin")
                return reply.read(MAX_BYTES + 1)
    raw = download()
    if len(raw) > MAX_BYTES:
        raise ValueError("Download exceeds size limit")
    result = parse(raw, (today or date.today()).isoformat(), currency)
    if path.exists():
        previous = read(path, currency)
        if not compare_previous(previous, result):
            return previous
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            with handle:
                handle.write(encode(result) + b"\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate the bundled snapshot without downloading")
    parser.add_argument("--currency", choices=CURRENCIES, help="Select a single series to check or refresh")
    args = parser.parse_args()
    chosen = (args.currency,) if args.currency else CURRENCIES if args.check else ("USD",)
    for currency in chosen:
        path = PATH.with_name(f"ecb-{currency.lower()}.json")
        result = read(path, currency) if args.check else refresh(path, currency=currency)
        meta = result["metadata"]
        age = (date.today() - date.fromisoformat(meta["last"])).days
        print(f'{currency}: {meta["count"]} business-day observations, {meta["first"]} through {meta["last"]}; '
              f'retrieved {meta["retrieved"]}; maximum gap {meta["maxGapDays"]} days; snapshot age {age} days')
        if age > 10:
            print("Current coverage is stale; historical observations remain available.")


if __name__ == "__main__":
    main()
