"""Independent integration tests for bound inputs and raster metadata."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from create_research_fixture import generate

SCRIPT = Path(__file__).resolve().parents[1] / "research_morphology.py"


class BoundResearchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.config = generate(self.root)

    def invoke(self, args, config=None):
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        env.pop("LANDSCOPE_ROOT", None)
        return subprocess.run([sys.executable, "-B", str(SCRIPT), *args],
                              input=json.dumps(config, ensure_ascii=False) if config is not None else None,
                              encoding="utf8", capture_output=True, env=env, timeout=30)

    def test_bound(self):
        p = self.invoke(["--bound"], self.config)
        self.assertEqual(p.returncode, 0, p.stderr)
        messages = [json.loads(line) for line in p.stdout.splitlines()]
        rows = messages[-1]["rows"]
        self.assertEqual([r["code"] for r in rows], ["A", "B"])
        self.assertEqual(rows[0]["base"], 25)
        self.assertEqual(rows[0]["shareChange"], 30)
        self.assertEqual(rows[0]["junction"], 50)
        self.assertEqual(rows[0]["geometry"]["type"], "Polygon")
        self.assertEqual(rows[1]["base"], 0)
        self.assertEqual(rows[1]["shareChange"], 22)
        self.assertEqual(sorted(m["progress"] for m in messages[:-1]), [m["progress"] for m in messages[:-1]])

    def test_inspect(self):
        p = self.invoke(["--inspect", str(self.root/"2018.tif")])
        self.assertEqual(p.returncode, 0, p.stderr)
        meta = json.loads(p.stdout)
        self.assertEqual(meta["crs"], "EPSG:32650")
        self.assertEqual((meta["width"], meta["height"], meta["resolution"]), (20, 20, 10))
        self.assertEqual(len(meta["bounds"]), 4)

    def test_duplicate_code_and_bad_path(self):
        path = self.root/"boundary.geojson"
        data = json.loads(path.read_text(encoding="utf8"))
        data["features"][1]["properties"]["id"] = "A"
        path.write_text(json.dumps(data), encoding="utf8")
        p = self.invoke(["--bound"], self.config)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("重复", p.stderr)
        p = self.invoke(["--inspect", "https://example.com/file.tif"])
        self.assertNotEqual(p.returncode, 0)

    def test_disguised_vrt(self):
        fake = self.root/"fake.tif"
        fake.write_text('<VRTDataset rasterXSize="1" rasterYSize="1"><SRS>EPSG:4326</SRS>'
                        '<VRTRasterBand dataType="Byte" band="1"/></VRTDataset>', encoding="utf8")
        p = self.invoke(["--inspect", str(fake)])
        self.assertNotEqual(p.returncode, 0)

    def test_zero_road_unit_is_allowed(self):
        path = self.root/"roads.geojson"
        data = json.loads(path.read_text(encoding="utf8"))
        data["features"] = data["features"][:1]
        coords = data["features"][0]["geometry"]["coordinates"]
        data["features"][0]["geometry"]["coordinates"] = coords[:2]
        path.write_text(json.dumps(data), encoding="utf8")
        p = self.invoke(["--bound"], self.config)
        self.assertEqual(p.returncode, 0, p.stderr)
        rows = json.loads(p.stdout.splitlines()[-1])["rows"]
        self.assertEqual(rows[1]["road"], 0)
    def test_misaligned_rasters(self):
        import numpy as np
        import rasterio
        from rasterio.transform import from_origin
        with rasterio.open(self.root/"2020.tif", "w", driver="GTiff", width=20, height=20,
                           count=1, dtype="uint8", crs="EPSG:32650",
                           transform=from_origin(420010,4000000,10,10)) as ds:
            ds.write(np.full((20,20), 7, dtype="uint8"), 1)
        p = self.invoke(["--bound"], self.config)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("相同范围", p.stderr)


if __name__ == "__main__":
    unittest.main()
