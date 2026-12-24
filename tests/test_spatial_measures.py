"""Small, reproducible checks for the spatial measurement worker."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import box, LineString, Point, mapping
from shapely import transform
from pyproj import Transformer

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import spatial_measures as worker


class SpatialMeasuresTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.to_geo = Transformer.from_crs(32650, 4326, always_xy=True).transform
        self.to_utm = Transformer.from_crs(4326, 32650, always_xy=True).transform
        self.x, self.y = 500000, 4000000
        self.config = {"code": "id", "name": "name", "category": 1, "ignore": [9]}

    def tearDown(self):
        self.temp.cleanup()

    def geojson(self, name, items):
        path = self.root / (name + ".geojson")
        data = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": mapping(transform(geom, self.to_geo, interleaved=False)),
                    "properties": props,
                }
                for geom, props in items
            ],
        }
        path.write_text(json.dumps(data), encoding="utf-8")
        return str(path)

    def areas(self):
        x, y = self.x, self.y
        return self.geojson(
            "areas",
            [
                (box(x, y, x + 200, y + 200), {"id": "A", "name": "甲"}),
                (box(x + 200, y, x + 400, y + 200), {"id": "B", "name": "乙"}),
            ],
        )

    def raster(self, name, values, offset=0):
        path = self.root / (name + ".tif")
        with rasterio.open(
            path,
            "w",
            driver="GTiff",
            width=4,
            height=2,
            count=1,
            dtype="uint8",
            crs="EPSG:32650",
            nodata=255,
            transform=from_origin(self.x + offset, self.y + 200, 100, 100),
        ) as dst:
            dst.write(np.array(values, dtype="uint8"), 1)
        return str(path)

    def test_line_clip_length_density_and_nearest(self):
        x, y = self.x, self.y
        line = self.geojson("lines", [(LineString([(x - 100, y + 100), (x + 500, y + 100)]), {})])
        target = self.geojson("target", [(Point(x + 100, y + 100), {})])
        result = worker.run(
            {"areas": self.areas(), "lines": line, "targets": target},
            self.config,
            ["clip", "length", "density", "nearest"],
        )
        a, b = result["rows"]
        self.assertEqual(result["epsg"], 32650)
        self.assertEqual([a["clip"], b["clip"]], [1, 1])
        self.assertAlmostEqual(a["length"], 0.2, places=5)
        self.assertAlmostEqual(b["length"], 0.2, places=5)
        self.assertAlmostEqual(a["density"], 5, places=3)
        self.assertAlmostEqual(b["density"], 5, places=3)
        # Representative point of each polygon is 200 m apart.
        self.assertAlmostEqual(a["nearest"], 0, places=5)
        self.assertAlmostEqual(b["nearest"], 0.2, places=5)

    def test_two_period_class_share_and_change(self):
        first = self.raster("first", [[1, 0, 1, 9], [1, 255, 0, 0]])
        last = self.raster("last", [[1, 1, 1, 1], [1, 0, 1, 0]])
        result = worker.run(
            {"areas": self.areas(), "firstGrid": first, "lastGrid": last},
            self.config,
            ["first", "last", "change"],
        )
        a, b = result["rows"]
        self.assertAlmostEqual(a["first"], 200 / 3)
        self.assertAlmostEqual(a["last"], 75)
        self.assertAlmostEqual(a["change"], 75 - 200 / 3)
        self.assertAlmostEqual(b["first"], 100 / 3)
        self.assertAlmostEqual(b["last"], 75)
        self.assertAlmostEqual(b["change"], 75 - 100 / 3)

    def test_misaligned_rasters_rejected(self):
        first = self.raster("first", [[1] * 4] * 2)
        last = self.raster("shifted", [[1] * 4] * 2, offset=1)
        with self.assertRaisesRegex(ValueError, "相同"):
            worker.run(
                {"areas": self.areas(), "firstGrid": first, "lastGrid": last},
                self.config,
                ["first", "last", "change"],
            )

    def test_no_valid_pixels_and_duplicate_ids(self):
        empty = self.raster("empty", [[255] * 4] * 2)
        with self.assertRaisesRegex(ValueError, "有效像元"):
            worker.run({"areas": self.areas(), "firstGrid": empty}, self.config, ["first"])
        x, y = self.x, self.y
        duplicate = self.geojson(
            "duplicate",
            [
                (box(x, y, x + 100, y + 100), {"id": "A"}),
                (box(x + 100, y, x + 200, y + 100), {"id": "A"}),
            ],
        )
        with self.assertRaisesRegex(ValueError, "重复"):
            worker.run({"areas": duplicate}, self.config, [])

    def test_wrong_geometry_rejected(self):
        p = self.geojson("point", [(Point(self.x, self.y), {"id": "A"})])
        with self.assertRaisesRegex(ValueError, "几何无效"):
            worker.run({"areas": p}, self.config, [])

    def test_empty_and_missing_categories_remain_null(self):
        first = self.raster("first", [[255, 255, 1, 1], [255, 255, 0, 0]])
        last = self.raster("last", [[1, 1, 1, 1], [1, 1, 0, 0]])
        result = worker.run(
            {"areas": self.areas(), "firstGrid": first, "lastGrid": last},
            self.config,
            ["first", "last", "change"],
        )
        a, b = result["rows"]
        self.assertIsNone(a["first"])
        self.assertIsNone(a["change"])
        self.assertEqual(b["change"], 0)


if __name__ == "__main__":
    unittest.main()
