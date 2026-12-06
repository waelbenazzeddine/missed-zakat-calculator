"""Convert locally obtained Central Bank of Azerbaijan reference XML to price CSV."""

import argparse
import csv
import sys
import xml.etree.ElementTree as ET
from datetime import datetime
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR
from pathlib import Path

TROY_OUNCE = Decimal("31.1034768")
QUANTUM = Decimal("0.00000001")


def read_reference(raw):
    if len(raw) > 200_000 or b"<!DOCTYPE" in raw.upper():
        raise ValueError("Unexpected CBAR XML size or declaration")
    root = ET.fromstring(raw)
    if root.tag != "ValCurs":
        raise ValueError("Expected a CBAR ValCurs document")
    day = datetime.strptime(root.attrib["Date"], "%d.%m.%Y").date().isoformat()
    rates = {}
    for item in root.findall(".//Valute"):
        code = item.attrib["Code"]
        if code not in {"EUR", "XAU", "XAG"}:
            continue
        if code in rates:
            raise ValueError(f"Duplicate {code} on {day}")
        nominal = (item.findtext("Nominal") or "").strip()
        expected = "1" if code == "EUR" else "1 t.u."
        if nominal != expected:
            raise ValueError(f"Unexpected nominal unit for {code}: {nominal}")
        value = Decimal(item.findtext("Value") or "")
        if not value.is_finite() or value <= 0 or value >= 1_000_000_000:
            raise ValueError(f"Unexpected {code} reference rate on {day}")
        rates[code] = value
    if "EUR" not in rates or not {"XAU", "XAG"}.intersection(rates):
        raise ValueError(f"No usable EUR and metal reference values on {day}")
    rows = []
    for code, benchmark in [("XAU", "gold"), ("XAG", "silver")]:
        if code in rates:
            eur_per_gram = rates[code] / (rates["EUR"] * TROY_OUNCE)
            rows.append((day, benchmark, format(eur_per_gram.quantize(QUANTUM, rounding=ROUND_FLOOR), "f"),
                         format(eur_per_gram.quantize(QUANTUM, rounding=ROUND_CEILING), "f")))
    return rows


def convert(paths, output):
    quotes = {}
    for path in paths:
        for day, benchmark, low, high in read_reference(path.read_bytes()):
            key = (day, benchmark)
            if key in quotes and quotes[key] != (low, high):
                raise ValueError(f"Conflicting reference values for {benchmark} on {day}")
            quotes[key] = (low, high)
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["date", "benchmark", "value", "upper"])
    writer.writerows((*key, *quotes[key]) for key in sorted(quotes))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+", type=Path)
    convert(parser.parse_args().files, sys.stdout)
