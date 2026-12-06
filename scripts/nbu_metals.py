"""Refresh the attributed NBU effective-date reference snapshot."""

import argparse
import hashlib
import json
import os
import re
import tempfile
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PATH = Path(__file__).resolve().parents[1] / "data/processed/nbu-metals.json"
CATALOG = "https://data.gov.ua/dataset/c0e4da17-2e98-4cfd-90c0-03f32a17189b"
ENDPOINT = "https://bank.gov.ua/NBU_Exchange/exchange_site"
START = date(2000, 9, 8)
SCALE = 100_000_000
OUNCE = Fraction("31.1034768")
MAX_BYTES = 4_000_000
UNITS = {"eur": {1, 100}, "xau": {1, 10}, "xag": {1, 10}}
ARCHIVE_GAPS = {("2000-09-08", "2000-09-27"), ("2000-09-27", "2000-09-29")}


def canonical(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def fmt(integer):
    return f"{integer // SCALE}.{integer % SCALE:08}"


def download(url):
    request = Request(url, headers={"User-Agent": "Missed-Zakat-Calculator data refresh"})
    with urlopen(request, timeout=30) as response:
        if not response.geturl().startswith(ENDPOINT + "?"):
            raise ValueError("Unexpected NBU response origin")
        return response.read(MAX_BYTES + 1)


def decode(raw, code, first, last):
    if len(raw) > MAX_BYTES:
        raise ValueError("NBU response too large")
    values = json.loads(raw, parse_float=Decimal)
    if not isinstance(values, list) or not values:
        raise ValueError(f"No {code} observations")
    output = {}
    for row in values:
        day = datetime.strptime(row["exchangedate"], "%d.%m.%Y").date()
        if row["cc"].lower() != code or day in output or not first <= day <= last:
            raise ValueError(f"Unexpected or duplicate {code} effective date {day}")
        units = row["units"]
        if type(units) is not int or units not in UNITS[code]:
            raise ValueError(f"Unexpected {code} unit {units}")
        rate = Fraction(row["rate"])
        per_unit = Fraction(row["rate_per_unit"])
        if rate / units != per_unit or not 0 < per_unit < 10**8:
            raise ValueError(f"Invalid {code} rate on {day}")
        output[day] = per_unit
    return output


def normalize(series):
    observations = []
    for day in sorted(series["eur"].keys() & series["xau"].keys() & series["xag"].keys()):
        raw = [series[code][day] * SCALE / (series["eur"][day] * OUNCE) for code in ("xau", "xag")]
        if not (1 < raw[0] / SCALE < 1000 and Fraction("0.02") < raw[1] / SCALE < 30):
            raise ValueError(f"Unexpected euro metal prices on {day}")
        observations.append(
            [day.isoformat(), *(fmt(value.numerator // value.denominator) for value in raw),
             *(fmt(-(-value.numerator // value.denominator)) for value in raw)]
        )
    return observations


def snapshot(end, retrieved, fetch=download):
    if end > retrieved or (retrieved - end).days > 10:
        raise ValueError("Request a snapshot ending within ten days of retrieval")
    series = {code: {} for code in UNITS}
    sources = []
    first = START
    while first <= end:
        last = min(end, date(min(first.year + 7, 2199), 12, 31))
        for code in UNITS:
            url = ENDPOINT + "?" + urlencode({
                "start": first.strftime("%Y%m%d"), "end": last.strftime("%Y%m%d"),
                "valcode": code, "sort": "exchangedate", "order": "asc", "json": "",
            })
            raw = fetch(url[:-1])
            series[code].update(decode(raw, code, first, last))
            sources.append({"url": url[:-1], "sha256": sha(raw)})
        first = last + timedelta(days=1)
    observations = normalize(series)
    if not observations or observations[0][0] != START.isoformat():
        raise ValueError("Unexpected NBU coverage start")
    value = {
        "source": "National Bank of Ukraine",
        "frequency": "daily",
        "unit": "eur-gram",
        "observations": observations,
    }
    return {
        **value,
        "version": sha(canonical(value)),
        "metadata": {
            "catalog": CATALOG,
            "license": "https://creativecommons.org/licenses/by/4.0/",
            "first": observations[0][0],
            "last": observations[-1][0],
            "count": len(observations),
            "retrieved": retrieved.isoformat(),
            "sources": sources,
        },
    }


def validate(value):
    data = {key: value[key] for key in ("source", "frequency", "unit", "observations")}
    if value["version"] != sha(canonical(data)):
        raise ValueError("NBU snapshot checksum mismatch")
    meta = value["metadata"]
    if (meta["catalog"] != CATALOG or meta["license"] != "https://creativecommons.org/licenses/by/4.0/"
            or not meta["sources"]
            or any(not item["url"].startswith(ENDPOINT + "?")
                   or not re.fullmatch(r"[a-f0-9]{64}", item["sha256"]) for item in meta["sources"])):
        raise ValueError("Invalid NBU source metadata")
    rows = data["observations"]
    days = [date.fromisoformat(row[0]) for row in rows]
    if (data["source"], data["frequency"], data["unit"]) != ("National Bank of Ukraine", "daily", "eur-gram"):
        raise ValueError("Unexpected NBU provenance or units")
    if (not rows or days[0] != START or len(rows) != meta["count"]
            or rows[0][0] != meta["first"] or rows[-1][0] != meta["last"]
            or not 0 <= (date.fromisoformat(meta["retrieved"]) - days[-1]).days <= 10
            or any((b - a).days != 1 and (a.isoformat(), b.isoformat()) not in ARCHIVE_GAPS
                   for a, b in zip(days, days[1:]))):
        raise ValueError("Missing or irregular effective-date coverage")
    for _, gold, silver, gold_high, silver_high in rows:
        for low, high in ((gold, gold_high), (silver, silver_high)):
            if not 0 <= (Fraction(high) - Fraction(low)) * SCALE <= 1 or Fraction(low) <= 0:
                raise ValueError("Invalid outward-rounded observation")


def compare_previous(previous, value):
    old = {day: tuple(map(Fraction, prices)) for day, *prices in previous["observations"]}
    new = {day: tuple(map(Fraction, prices)) for day, *prices in value["observations"]}
    missing = old.keys() - new.keys()
    revisions = [day for day in old.keys() & new.keys() if old[day] != new[day]]
    if missing or revisions:
        raise ValueError(f"NBU historical changes need review: missing {sorted(missing)[:5]}, "
                         f"revised {sorted(revisions)[:5]}")
    return bool(new.keys() - old.keys())


def refresh(path, end, retrieved, fetch=download):
    value = snapshot(end, retrieved, fetch)
    validate(value)
    if path.exists():
        previous = json.loads(path.read_bytes())
        validate(previous)
        if not compare_previous(previous, value):
            return previous
    handle, partial = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(canonical(value) + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(partial, path)
    finally:
        Path(partial).unlink(missing_ok=True)
    return value


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--end", type=date.fromisoformat, default=datetime.now(timezone.utc).date())
    args = parser.parse_args()
    if args.check:
        value = json.loads(PATH.read_bytes())
        validate(value)
    else:
        value = refresh(PATH, args.end, datetime.now(timezone.utc).date())
    meta = value["metadata"]
    print(f"NBU: {meta['count']} observations from {meta['first']} to {meta['last']}")
