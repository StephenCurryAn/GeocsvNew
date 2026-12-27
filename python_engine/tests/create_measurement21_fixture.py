"""Only tiny synthetic inputs. All distances are known in EPSG:32650."""
from pathlib import Path
import json
import sys
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from create_research_fixture import generate


def create_fixture(folder):
    folder = Path(folder).resolve()
    generate(folder)
    inverse = Transformer.from_crs(32650, 4326, always_xy=True).transform
    roads = json.loads((folder / "roads.geojson").read_text(encoding="utf8"))
    # The main road crosses both units 40 m north of each center. Both
    # verticals share a vertex with it, so each unit has exactly one junction.
    for feature, coords in zip(roads["features"], [
        [(-20, 60), (50, 60), (150, 60), (220, 60)],
        [(50, 180), (50, 60), (50, 20)],
        [(150, 180), (150, 60), (150, 20)],
    ]):
        feature["geometry"]["coordinates"] = [inverse(420000+x, 4000000-y) for x, y in coords]
    (folder / "roads.geojson").write_text(json.dumps(roads), encoding="utf8")
    with rasterio.open(folder / "2020.tif") as src:
        profile = src.profile
        data = src.read(1)
    for name, changes in [
        ("gap2020", {"nodata": 255}),
        ("threshold2020", {"nodata": 255}),
        ("shift2020", {"transform": from_origin(420010, 4000000, 10, 10)}),
        ("degrees2020", {"crs": "EPSG:4326", "transform": from_origin(116, 36, .001, .001)}),
    ]:
        pixels = data.copy()
        if name == "gap2020":
            pixels[:2, :10] = 255  # 90% in A
        if name == "threshold2020":
            pixels[:1, :10] = 255  # exactly 95% in A
        with rasterio.open(folder / (name + ".tif"), "w", **(profile | changes)) as dst:
            dst.write(pixels, 1)


if __name__ == "__main__":
    create_fixture(sys.argv[1])
