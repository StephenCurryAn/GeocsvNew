"""Create a small, reproducible Weifang upload sample from local LandScope sources.

No downloads. Original boundary geometries are retained. OSM lines are clipped
to their union. Raster crops share the same source grid and preserve class codes.
"""

import argparse
import gzip
import json
import math
import tempfile
from pathlib import Path

import geopandas as gpd
import rasterio
from rasterio.shutil import copy as raster_copy
from rasterio.windows import Window, from_bounds
from shapely.geometry import Point, mapping, shape
from shapely.ops import unary_union
from pyproj import Transformer


def collection(features):
    return {"type": "FeatureCollection", "features": features}


def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("D:/Land/LandCodex/landscope"))
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / ".tmp/wf")
    parser.add_argument("--count", type=int, default=4)
    args = parser.parse_args()
    if not 2 <= args.count <= 8:
        parser.error("--count must be between 2 and 8")
    root, out = args.root, args.out
    out.mkdir(parents=True, exist_ok=True)
    with gzip.open(root / "seed/pivot/town.geojson.gz", "rt", encoding="utf-8") as src:
        raw = json.load(src)["features"]
    with gzip.open(root / "seed/pivot/town.json.gz", "rt", encoding="utf-8") as src:
        names = {r["code"]: r["name"] for r in json.load(src)}
    candidates = [(f["properties"]["code"], shape(f["geometry"])) for f in raw]
    candidates = [(c, g) for c, g in candidates if g.is_valid and not g.is_empty and c in names]
    center = Point(119.16, 36.70)
    candidates.sort(key=lambda item: (item[1].centroid.distance(center), item[0]))
    chosen = [candidates.pop(0)]
    while len(chosen) < args.count:
        union = unary_union([g for _, g in chosen])
        touching = [
            (i, c, g)
            for i, (c, g) in enumerate(candidates)
            if g.distance(union) < 1e-8 and g.boundary.intersection(union.boundary).length > 1e-8
        ]
        if not touching:
            raise RuntimeError("No adjacent valid boundary remains")
        i, _, _ = min(touching, key=lambda v: (v[2].centroid.distance(center), v[1]))
        chosen.append(candidates.pop(i))
    union = unary_union([g for _, g in chosen])
    areas = [
        {"type": "Feature", "properties": {"code": c, "name": names[c]}, "geometry": mapping(g)}
        for c, g in chosen
    ]
    save(out / "areas.geojson", collection(areas))

    def lines(g):
        if g.geom_type in ("LineString", "MultiLineString"):
            return [g] if not g.is_empty else []
        if hasattr(g, "geoms"):
            return [part for sub in g.geoms for part in lines(sub)]
        return []

    source = root / ".raster/pivot/gis_osm_roads_free_1.shp"
    # The OSM shapefile lacks a .prj. Its extent is WGS84 longitude/latitude.
    roads = gpd.read_file(source, bbox=union.bounds, columns=["osm_id", "fclass"])
    if roads.crs is None:
        roads = roads.set_crs(4326)
    else:
        roads = roads.to_crs(4326)
    road_features = []
    for _, row in roads.iterrows():
        if row.geometry is None or row.geometry.is_empty:
            continue
        for part in lines(row.geometry.intersection(union)):
            if part.length:
                road_features.append(
                    {
                        "type": "Feature",
                        "properties": {"osm_id": str(row.osm_id), "fclass": str(row.fclass)},
                        "geometry": mapping(part),
                    }
                )
    save(out / "roads.geojson", collection(road_features))

    paths = [root / ".raster" / ("50S_" + str(year) + ".tif") for year in (2018, 2023)]
    with rasterio.open(paths[0]) as first, rasterio.open(paths[1]) as last:
        if first.crs != last.crs or first.transform != last.transform or first.shape != last.shape:
            raise ValueError("Source grids differ")
        tx = Transformer.from_crs(4326, first.crs, always_xy=True)
        xmin, ymin, xmax, ymax = tx.transform_bounds(*union.bounds, densify_pts=21)
        raw_window = from_bounds(xmin, ymin, xmax, ymax, first.transform)
        col, row = math.floor(raw_window.col_off), math.floor(raw_window.row_off)
        window = Window(
            col,
            row,
            math.ceil(raw_window.col_off + raw_window.width) - col,
            math.ceil(raw_window.row_off + raw_window.height) - row,
        )
        with tempfile.TemporaryDirectory() as temp:
            for year, src in zip((2018, 2023), (first, last)):
                tmp = Path(temp) / ("crop-" + str(year) + ".tif")
                profile = src.profile.copy()
                profile.update(
                    width=int(window.width),
                    height=int(window.height),
                    transform=src.window_transform(window),
                    driver="GTiff",
                    compress="deflate",
                )
                with rasterio.open(tmp, "w", **profile) as dst:
                    for _, block in dst.block_windows(1):
                        src_window = Window(
                            window.col_off + block.col_off,
                            window.row_off + block.row_off,
                            block.width,
                            block.height,
                        )
                        dst.write(src.read(1, window=src_window), 1, window=block)
                raster_copy(
                    tmp,
                    out / (str(year) + ".tif"),
                    driver="COG",
                    compress="DEFLATE",
                    blocksize=256,
                    overview_resampling="nearest",
                )
    manifest = {
        "areas": [{"code": c, "name": names[c]} for c, _ in chosen],
        "roads": len(road_features),
        "category": 7,
        "ignore": [0, 10],
        "files": ["areas.geojson", "roads.geojson", "2018.tif", "2023.tif"],
        "sources": [
            "LandScope seed/pivot/town.geojson.gz and town.json.gz",
            "OpenStreetMap contributors, local gis_osm_roads_free_1.shp (ODbL)",
            "Esri 10m Annual Land Use Land Cover, 50S 2018 and 2023",
        ],
        "notes": "Rasters are aligned rectangular crops; original classes retained. Class 7 is built area, 0 and 10 excluded.",
    }
    save(out / "manifest.json", manifest)
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
