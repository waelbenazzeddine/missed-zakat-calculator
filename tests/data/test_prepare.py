import tempfile
import unittest
from datetime import date
from decimal import Decimal
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import prepare_data as pipeline
from scripts.cbar_quotes import convert, read_reference


class DatasetPipelineTests(unittest.TestCase):
    def test_bundled_snapshot_has_official_observations_and_closures(self):
        value = pipeline.read(pipeline.PATH)
        dates = [entry[0] for entry in value["observations"]]
        self.assertEqual(value["metadata"]["unit"], "USD per EUR")
        self.assertEqual(value["metadata"]["imputation"], "none")
        self.assertEqual(value["metadata"]["frequency"], "daily business days")
        self.assertEqual(len(set(dates)), len(dates))
        self.assertEqual(dates[0], "1999-01-04")
        self.assertFalse(any(date.fromisoformat(day).weekday() > 4 for day in dates))
        self.assertIn("2000-12-25", value["closures"])

    def test_failed_download_and_invalid_schema_preserve_previous_bytes(self):
        for download in [lambda: b"<body>Access denied</body>", lambda: b"bad-date,NaN", lambda: b"x" * (pipeline.MAX_BYTES + 1)]:
            with self.subTest(download=download), tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "existing.json"
                original = pipeline.PATH.read_bytes()
                path.write_bytes(original)
                with self.assertRaises(ValueError):
                    pipeline.refresh(path, download=download)
                self.assertEqual(path.read_bytes(), original)
                self.assertEqual(list(path.parent.iterdir()), [path])

    def test_nonfinite_values_weekends_and_duplicate_dates_are_rejected(self):
        for rows in [[["2024-02-23", "Inf"]], [["2024-02-24", "1.2"]], [["2024-02-23", "1.2"], ["2024-02-23", "1.2"]]]:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                pipeline.validate_rows(rows, "2024-02-26")

    def test_fetch_uses_default_verified_tls_configuration(self):
        with patch("prepare_data.urlopen") as mock:
            mock.side_effect = OSError("network unavailable")
            with tempfile.TemporaryDirectory() as folder:
                with self.assertRaises(OSError):
                    pipeline.refresh(Path(folder) / "market.json")
            args, kwargs = mock.call_args
            self.assertEqual(args[0].full_url, pipeline.URL)
            self.assertNotIn("context", kwargs)

    def test_tampered_dataset_checksum_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "test.json"
            original = pipeline.PATH.read_bytes()
            target.write_bytes(original.replace(b'1.1789', b'1.1788', 1))
            with self.assertRaisesRegex(ValueError, "checksum"):
                pipeline.read(target)


class CbarConverterTests(unittest.TestCase):
    XML = b'''
    <ValCurs Date="04.12.2026"><ValType>
      <Valute Code="XAU"><Nominal>1 t.u.</Nominal><Value>6244.712</Value></Valute>
      <Valute Code="XAG"><Nominal>1 t.u.</Nominal><Value>75.1937</Value></Valute>
      <Valute Code="EUR"><Nominal>1</Nominal><Value>1.8383</Value></Valute>
    </ValType></ValCurs>
    '''

    def test_outward_rounding_and_original_effective_date(self):
        gold, silver = read_reference(self.XML)
        self.assertEqual(gold[:2], ("2026-12-04", "gold"))
        self.assertEqual(silver[:2], ("2026-12-04", "silver"))
        for row, original in [(gold, "6244.712"), (silver, "75.1937")]:
            denominator = Decimal("1.8383") * Decimal("31.1034768")
            self.assertLessEqual(Decimal(row[2]) * denominator, Decimal(original))
            self.assertGreaterEqual(Decimal(row[3]) * denominator, Decimal(original))

    def test_deduplicates_an_unchanged_weekend_reference(self):
        with tempfile.TemporaryDirectory() as folder:
            weekday = Path(folder) / "04.12.xml"
            weekend = Path(folder) / "05.12.xml"
            for path in [weekday, weekend]:
                path.write_bytes(self.XML)
            output = StringIO()
            convert([weekday, weekend], output)
            self.assertEqual(len(output.getvalue().splitlines()), 3)
