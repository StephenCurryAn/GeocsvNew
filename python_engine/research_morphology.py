"""Recompute Weifang morphology from source boundaries, road segments and COGs.

The roads.gz and nodes.json.gz assets are the versioned, selected OSM
analysis inputs produced by LandScope pivot/roads.py. No result columns used.
"""
import gzip
import json
import os
import sys
from pathlib import Path

import numpy as np
import rasterio
import shapely as sh
from pyproj import Transformer
from rasterio.features import geometry_mask, geometry_window
from shapely.geometry import shape


def read_gzip(path):
    with gzip.open(path, "rt", encoding="utf8") as f:
        return json.load(f)


def progress(percent):
    print(json.dumps({"progress": percent}), flush=True)


def main():
    root = Path(os.environ["LANDSCOPE_ROOT"])
    source = root / ".raster"
    progress(2)
    units = sorted((r for r in read_gzip(root / "seed/regions.json.gz")
                    if r["level"] == "town"), key=lambda r: r["code"])
    if len(units) != 122:
        raise ValueError("Expected 122 reference towns")
    files = [rasterio.open(source / f"50S_{year}.tif") for year in (2018, 2020, 2023)]
    try:
        ds = files[0]
        if ds.crs.to_epsg() != 32650 or ds.res != (10, 10) or any(
            f.crs != ds.crs or f.transform != ds.transform for f in files
        ):
            raise ValueError("Raster grids must match EPSG:32650 at 10 m")
        transform = Transformer.from_crs(4326, ds.crs, always_xy=True).transform

        def project(g):
            return sh.transform(g, transform, interleaved=False)

        roads, major = [], []
        with gzip.open(source / "pivot/roads.gz", "rt", encoding="utf8") as f:
            for line in f:
                is_major, near, xy = json.loads(line)
                g = project(sh.LineString(xy))
                if near:
                    roads.append(g)
                if is_major:
                    major.append(g)
        roads, major = np.array(roads), np.array(major)
        streets = sh.STRtree(roads)
        highways = sh.STRtree(major)
        nodes = sh.STRtree(project(sh.points(read_gzip(source / "pivot/nodes.json.gz"))))
        progress(20)
        result = []
        with rasterio.Env(GDAL_CACHEMAX=64000000):
            for i, unit in enumerate(units):
                g = project(shape(unit["geom"]))
                if not g.is_valid:
                    g = sh.make_valid(g)
                area = g.area / 1e6
                if area <= 0:
                    raise ValueError("Invalid unit area")
                length = float(sh.length(sh.intersection(roads[streets.query(g)], g)).sum()) / 1000
                junction = len(nodes.query(g, predicate="contains"))
                pt = g.centroid
                if not g.contains(pt):
                    pt = g.representative_point()
                distance = pt.distance(major[highways.nearest(pt)]) / 1000
                win = geometry_window(ds, [g])
                inside = geometry_mask([g], (int(win.height), int(win.width)),
                                       ds.window_transform(win), invert=True)
                pixels = [f.read(1, window=win) for f in files]
                good = inside.copy()
                for ar in pixels:
                    good &= (ar != 0) & (ar != 10)
                valid = int(good.sum())
                coverage = valid / max(1, int(inside.sum()))
                built = [int(((ar == 7) & good).sum()) for ar in pixels]
                b = pixels[0] == 7
                edges = int(((b[1:] != b[:-1]) & good[1:] & good[:-1]).sum()
                            + ((b[:, 1:] != b[:, :-1]) & good[:, 1:] & good[:, :-1]).sum())
                row = {k: unit[k] for k in ("code", "name", "county")}
                row["geometry"] = unit["geom"]
                row.update(area=round(area, 6), road=round(length / area, 5),
                           has_osm_road=bool(length), junction=round(junction / area, 5),
                           distance=round(distance, 5), valid=round(coverage, 5),
                           built=[v / 10000 for v in built], base=None, edge=None,
                           shareChange=None, change=None)
                if coverage >= .95 and valid:
                    row.update(series=[round(v * 100 / valid, 5) for v in built],
                               base=round(built[0] * 100 / valid, 5),
                               edge=round(edges * 10 / (valid / 100), 5),
                               shareChange=round((built[2] - built[0]) * 100 / valid, 5),
                               change=(built[2] - built[0]) / 10000)
                result.append(row)
                if i % 5 == 0:
                    progress(20 + int(75 * (i + 1) / len(units)))
        print(json.dumps({"rows": result}, ensure_ascii=False), flush=True)
    finally:
        for f in files:
            f.close()


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--inspect":
            from research_bound import inspect
            print(json.dumps(inspect(sys.argv[2]), ensure_ascii=False))
        elif 3 <= len(sys.argv) <= 5 and sys.argv[1] == "--inspect-grids":
            from research_bound import inspect
            print(json.dumps([inspect(file) for file in sys.argv[2:]], ensure_ascii=False))
        elif sys.argv[1:] == ["--bound"]:
            from research_bound import run
            progress(2)
            rows = run(json.load(sys.stdin))
            print(json.dumps({"rows": rows}, ensure_ascii=False), flush=True)
        elif not sys.argv[1:]:
            main()
        else:
            raise ValueError("参数无效")
    except Exception as exc:
        print("形态计算失败：" + str(exc), file=sys.stderr)
        sys.exit(1)
