import json
import tempfile
import unittest
from datetime import date
from fractions import Fraction
from pathlib import Path

from scripts import nbu_metals as nbu


class NbuSnapshotTests(unittest.TestCase):
    def test_bundled_snapshot_source_coverage_and_original_quotes(self):
        snapshot = json.loads(nbu.PATH.read_bytes())
        nbu.validate(snapshot)
        meta = snapshot["metadata"]
        rows = {day: values for day, *values in snapshot["observations"]}
        self.assertEqual(meta["catalog"], nbu.CATALOG)
        self.assertEqual(meta["first"], "2000-09-08")
        self.assertNotIn("2000-09-09", rows)
        self.assertGreater(meta["count"], 9500)
        # NBU 2015 annual report also prints these 2014 rates per unit.
        original_gold = Fraction("18827.656") / Fraction("19.232908") / nbu.OUNCE
        low, _, high, _ = rows["2014-12-31"]
        self.assertLessEqual(Fraction(low), original_gold)
        self.assertGreaterEqual(Fraction(high), original_gold)

    def test_legacy_units_and_same_effective_day_are_used(self):
        day = date(2014, 12, 31)
        sample = dict(exchangedate="31.12.2014", calcdate="30.12.2014")
        rows = {
            "eur": {**sample, "cc": "EUR", "rate": 1923.2908, "units": 100, "rate_per_unit": 19.232908},
            "xag": {**sample, "cc": "XAG", "rate": 2522.97, "units": 10, "rate_per_unit": 252.297},
            "xau": {**sample, "cc": "XAU", "rate": 188276.56, "units": 10, "rate_per_unit": 18827.656},
        }
        source = {code: nbu.decode(nbu.canonical([row]), code, day, day) for code, row in rows.items()}
        normalized = nbu.normalize(source)
        self.assertEqual(normalized[0][0], day.isoformat())
        self.assertEqual(normalized, nbu.normalize(dict(reversed(list(source.items())))))
        self.assertEqual(nbu.normalize({**source, "eur": {}}), [])
        incorrect = {**rows["xau"], "units": 1}
        with self.assertRaises(ValueError):
            nbu.decode(nbu.canonical([incorrect]), "xau", day, day)

    def test_failed_or_stale_refresh_preserves_previous_snapshot(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "metals.json"
            original = nbu.PATH.read_bytes()
            path.write_bytes(original)
            for end in (date(2026, 12, 1), date(2026, 11, 1)):
                with self.assertRaises(ValueError):
                    nbu.refresh(path, end, date(2026, 12, 6), fetch=lambda _: b"[]")
                self.assertEqual(original, path.read_bytes())

    def test_detects_tampering(self):
        snapshot = json.loads(nbu.PATH.read_bytes())
        snapshot["observations"][0][1] = "30.0"
        with self.assertRaisesRegex(ValueError, "checksum"):
            nbu.validate(snapshot)
