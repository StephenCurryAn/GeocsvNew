"""Opt-in regression against the LandScope snapshot with actual source inputs."""
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest


@unittest.skipUnless(os.environ.get("LANDSCOPE_ROOT"), "requires local LandScope assets")
class ResearchMorphologyTest(unittest.TestCase):
    def test_source_recomputation(self):
        script = Path(__file__).resolve().parents[1] / "research_morphology.py"
        output = subprocess.check_output([sys.executable, "-B", str(script)], encoding="utf8",
                                         env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        messages = [json.loads(line) for line in output.splitlines()]
        progress = [m["progress"] for m in messages if "progress" in m]
        self.assertEqual(progress, sorted(progress))
        rows = messages[-1]["rows"]
        root = Path(os.environ["LANDSCOPE_ROOT"])
        with gzip.open(root / "seed/pivot/town.json.gz", "rt", encoding="utf8") as f:
            expected = {r["code"]: r for r in json.load(f)}
        self.assertEqual(len(rows), 122)
        self.assertEqual({r["code"] for r in rows}, set(expected))
        for row in rows:
            self.assertEqual(row["geometry"]["type"] in ("Polygon", "MultiPolygon"), True)
            for field in ("road", "junction", "distance", "base", "edge", "shareChange"):
                self.assertEqual(row[field], expected[row["code"]][field], (row["code"], field))


if __name__ == "__main__":
    unittest.main()
