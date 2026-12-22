"""Generate a small independent dataset for upload and binding acceptance."""
import json
import sys
from pathlib import Path
import numpy as np
import rasterio
from rasterio.transform import from_origin
from pyproj import Transformer
from shapely.geometry import box, LineString, mapping
import shapely as sh


def generate(directory):
    dest = Path(directory).resolve()
    dest.mkdir(parents=True, exist_ok=True)
    inverse = Transformer.from_crs(32650, 4326, always_xy=True).transform
    x, y = 420000, 4000000
    def geo(g):
        return mapping(sh.transform(g, inverse, interleaved=False))
    def collection(name, features):
        (dest / name).write_text(json.dumps(dict(type="FeatureCollection", features=features)), encoding="utf8")
    def feature(g, props):
        return dict(type="Feature", geometry=geo(g), properties=props)
    collection("boundary.geojson", [
        feature(box(x, y-200, x+100, y), dict(id="A", name="甲镇", county="示例县")),
        feature(box(x+100, y-200, x+200, y), dict(id="B", name="乙镇", county="示例县")),
    ])
    collection("roads.geojson", [
        feature(LineString([(x-20,y-100),(x+50,y-100),(x+150,y-100),(x+220,y-100)]),dict(major=1)),
        feature(LineString([(x+50,y-180),(x+50,y-100),(x+50,y-20)]),dict(major=0)),
        feature(LineString([(x+150,y-180),(x+150,y-100),(x+150,y-20)]),dict(major=0)),
    ])
    for i, year in enumerate((2018,2020,2023)):
        pixels = np.full((20,20), 2, dtype="uint8")
        pixels[:5+i*3, :10+i*2] = 7
        with rasterio.open(dest / f"{year}.tif", "w", driver="GTiff", width=20, height=20,
                           count=1, dtype="uint8", crs="EPSG:32650", transform=from_origin(x,y,10,10)) as ds:
            ds.write(pixels, 1)
    config = dict(boundary=dict(path=str(dest/"boundary.geojson"), code="id", name="name", county="county"),
                  roads=dict(path=str(dest/"roads.geojson"), major="major"),
                  rasters=[str(dest/f"{year}.tif") for year in (2018,2020,2023)], built=7, excluded=[0,10])
    (dest/"binding.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf8")
    return config


if __name__ == "__main__":
    generate(sys.argv[1])
