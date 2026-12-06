import copy
import csv
import io
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import prepare_data as ecb
from scripts import nbu_metals as nbu
from scripts.refresh_market import stage

TODAY = date(2026, 12, 7)
FIXTURE_END = "2026-12-06"


class CombinedMarketRefreshTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ecb = ecb.read(ecb.PATH)
        cls.nbu = json.loads(nbu.PATH.read_bytes())
        cls.ecb["observations"] = [row for row in cls.ecb["observations"] if row[0] <= FIXTURE_END]
        cls.ecb["closures"] = [day for day in cls.ecb["closures"] if day <= FIXTURE_END]
        cls.ecb["metadata"] = ecb.metadata(cls.ecb["observations"], cls.ecb["closures"], "a" * 64, FIXTURE_END)
        cls.nbu["observations"] = [row for row in cls.nbu["observations"] if row[0] <= FIXTURE_END]
        cls.nbu["metadata"].update(last=FIXTURE_END, retrieved=FIXTURE_END, count=len(cls.nbu["observations"]))
        cls.nbu["version"] = nbu.sha(nbu.canonical({key: cls.nbu[key] for key in ("source", "frequency", "unit", "observations")}))

    def setUp(self):
        source = self.enterContext(tempfile.TemporaryDirectory())
        self.source = Path(source)
        (self.source / ecb.PATH.name).write_bytes(ecb.encode(self.ecb))
        (self.source / nbu.PATH.name).write_bytes(nbu.canonical(self.nbu))

    def fx_response(self, append=False, revise=False):
        headers = ["KEY", "FREQ", "CURRENCY", "CURRENCY_DENOM", "EXR_TYPE", "EXR_SUFFIX",
                   "OBS_STATUS", "UNIT", "UNIT_MULT", "TIME_PERIOD", "OBS_VALUE"]
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(headers)
        fields = ["EXR.D.USD.EUR.SP00.A", "D", "USD", "EUR", "SP00", "A"]
        for index, (day, rate) in enumerate(self.ecb["observations"]):
            writer.writerow(fields + ["A", "USD", "0", day, "1.1788" if revise and index == 0 else rate])
        for day in self.ecb["closures"]:
            writer.writerow(fields + ["H", "USD", "0", day, ""])
        if append:
            writer.writerow(fields + ["A", "USD", "0", TODAY.isoformat(), "1.0801"])
        return buffer.getvalue().encode()

    def metal_candidate(self, append=False, revised=False):
        value = copy.deepcopy(self.nbu)
        if append:
            value["observations"].append([TODAY.isoformat(), *value["observations"][-1][1:]])
        if revised:
            value["observations"][0][1] = "30.00000000"
            value["observations"][0][3] = "30.00000000"
        meta = value["metadata"]
        meta.update(last=value["observations"][-1][0], retrieved=TODAY.isoformat(), count=len(value["observations"]))
        value["version"] = nbu.sha(nbu.canonical({key: value[key] for key in ("source", "frequency", "unit", "observations")}))
        return value

    def test_identical_observations_preserve_original_bytes(self):
        with tempfile.TemporaryDirectory() as folder, patch("scripts.nbu_metals.snapshot", return_value=self.metal_candidate()):
            destination = Path(folder) / "candidate"
            changed, summary = stage(self.source, destination, TODAY, lambda: self.fx_response())
            self.assertFalse(changed)
            self.assertIn("no meaningful changes", summary)
            for original in (ecb.PATH, nbu.PATH):
                self.assertEqual((self.source / original.name).read_bytes(), (destination / original.name).read_bytes())

    def test_joint_update_exposes_validated_snapshots_for_the_release(self):
        with tempfile.TemporaryDirectory() as folder, patch("scripts.nbu_metals.snapshot", return_value=self.metal_candidate(append=True)):
            destination = Path(folder) / "candidate"
            changed, summary = stage(self.source, destination, TODAY, lambda: self.fx_response(append=True))
            self.assertTrue(changed)
            self.assertEqual(summary.count("+1 observations"), 2)
            self.assertEqual(ecb.read(destination / ecb.PATH.name)["metadata"]["last"], TODAY.isoformat())
            nbu.validate(json.loads((destination / nbu.PATH.name).read_bytes()))
            self.assertEqual(ecb.read(self.source / ecb.PATH.name), self.ecb)

    def test_a_revision_or_failed_second_download_leaves_no_candidate(self):
        cases = [
            (lambda: self.fx_response(revise=True), self.metal_candidate()),
            (lambda: self.fx_response(append=True), self.metal_candidate(revised=True)),
            (lambda: self.fx_response(append=True), OSError("provider unavailable")),
        ]
        for fetch, metal in cases:
            with self.subTest(metal=type(metal)), tempfile.TemporaryDirectory() as folder:
                destination = Path(folder) / "candidate"
                replacements = {"side_effect": metal} if isinstance(metal, OSError) else {"return_value": metal}
                with patch("scripts.nbu_metals.snapshot", **replacements), self.assertRaises((ValueError, OSError)):
                    stage(self.source, destination, TODAY, fetch)
                self.assertEqual(list(Path(folder).iterdir()), [])
                self.assertEqual(ecb.read(self.source / ecb.PATH.name), self.ecb)
                self.assertEqual(json.loads((self.source / nbu.PATH.name).read_bytes()), self.nbu)

    def test_detects_removed_historical_rows_and_closures(self):
        candidate = {**self.ecb, "observations": self.ecb["observations"][1:]}
        with self.assertRaisesRegex(ValueError, "missing"):
            ecb.compare_previous(self.ecb, candidate)
        with self.assertRaisesRegex(ValueError, "closure changes"):
            ecb.compare_previous(self.ecb, {**self.ecb, "closures": self.ecb["closures"][1:]})
        candidate = {**self.nbu, "observations": self.nbu["observations"][1:]}
        with self.assertRaisesRegex(ValueError, "missing"):
            nbu.compare_previous(self.nbu, candidate)
