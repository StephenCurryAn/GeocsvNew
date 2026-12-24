"""Execute ordered spatial measurement nodes against local, explicitly bound files."""

import json
import math
import sys
from pathlib import Path

import numpy as np
import rasterio
from rasterio.mask import mask
from rasterio.errors import WindowError
from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import shape, mapping
from shapely import transform


def project(a, b):
    f = Transformer.from_crs(a, b, always_xy=True).transform
    return lambda g: transform(g, f, interleaved=False)


def read(file, kinds):
    data = json.loads(Path(file).read_text(encoding="utf-8-sig"))
    features = data.get("features", [data])
    if not features or (
        "crs" in data and not str(data["crs"]["properties"]["name"]).endswith(("4326", "CRS84"))
    ):
        raise ValueError("请使用非空 WGS84 GeoJSON")
    for f in features:
        g = shape(f["geometry"])
        x, y, X, Y = g.bounds
        if (
            g.geom_type not in kinds
            or g.is_empty
            or not g.is_valid
            or not (-180 <= x <= X <= 180 and -90 <= y <= Y <= 90)
        ):
            raise ValueError("几何无效或与输入角色不符 · " + g.geom_type)
        yield g, f.get("properties") or {}


def share(src, area, category, ignore):
    try:
        data, _ = mask(src, [mapping(area)], crop=True, filled=False, indexes=1, all_touched=False)
    except (WindowError, ValueError):
        return None
    valid = data.compressed()
    valid = valid[np.isfinite(valid) & ~np.isin(valid, ignore)]
    return 100 * int(np.count_nonzero(valid == category)) / len(valid) if len(valid) else None


def run(files, c, steps):
    features = list(read(files["areas"], ["Polygon", "MultiPolygon"]))
    areas = [g for g, _ in features]
    mn = np.array([g.bounds for g in areas])
    x, y = mn[:, :2].min(axis=0)
    X, Y = mn[:, 2:].max(axis=0)
    if X - x > 10 or Y - y > 12 or y < -80 or Y > 84:
        raise ValueError("请选择城市或区域尺度数据，当前采用当地 UTM 投影")
    epsg = (32600 if y + Y >= 0 else 32700) + min(60, int(((x + X) / 2 + 180) // 6) + 1)
    convert = project(4326, epsg)
    units = [convert(g) for g in areas]
    rows = []
    seen = set()
    for (g, p), u in zip(features, units):
        key = p.get(c["code"])
        code = str(key).strip() if key is not None else ""
        if not code or code in seen or not math.isfinite(u.area) or u.area <= 0:
            raise ValueError("区域编码为空、重复或面积无效 · " + code)
        seen.add(code)
        rows.append(
            dict(
                code=code,
                name=str(p.get(c["name"]) or code),
                geometry=mapping(g),
                area=u.area / 1e6,
                anchor=list(g.representative_point().coords[0])[:2],
            )
        )
    if "lines" in files:
        lines = [convert(g) for g, _ in read(files["lines"], ["LineString", "MultiLineString"])]
        tree = STRtree(lines)
    for step in steps:
        if step == "clip":
            # A shared edge has length in both polygons. Length is per area, not a regional union.
            clips = [
                [u.intersection(lines[i]) for i in tree.query(u, predicate="intersects")] for u in units
            ]
            values = [sum(piece.length > 0 for piece in v) for v in clips]
        elif step == "length":
            values = [sum(piece.length for piece in parts) / 1000 for parts in clips]
            del clips
        elif step == "density":
            values = [r["length"] / r["area"] for r in rows]
        elif step == "nearest":
            targets = [
                convert(g)
                for g, _ in read(
                    files["targets"],
                    ["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"],
                )
            ]
            index = STRtree(targets)
            pts = [u.representative_point() for u in units]
            values = [p.distance(targets[index.nearest(p)]) / 1000 for p in pts]
        elif step in ("first", "last"):
            with rasterio.open(files[step + "Grid"], driver="GTiff") as src:
                if src.count != 1 or not src.crs or not src.crs.is_projected:
                    raise ValueError("需要有投影的单波段分类 GeoTIFF")
                if step == "last" and "first" in steps:
                    if src.crs != grid[0] or src.transform != grid[1] or src.shape != grid[2]:
                        raise ValueError("两期影像须采用相同的投影、分辨率、网格和范围")
                grid = src.crs, src.transform, src.shape
                on_grid = project(4326, src.crs)
                values = [share(src, on_grid(a), c["category"], c["ignore"]) for a in areas]
                if all(v is None for v in values):
                    raise ValueError("分区没有有效像元，请检查范围和排除类别")
        elif step == "change":
            values = [
                r["last"] - r["first"] if r["last"] is not None and r["first"] is not None else None
                for r in rows
            ]
        else:
            raise ValueError("未知算子")
        for r, v in zip(rows, values):
            r[step] = v
    return dict(epsg=epsg, rows=rows)


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        spec = json.load(sys.stdin)
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_CACHEMAX=64000000):
            print(json.dumps(run(**spec), allow_nan=False))
    except Exception as e:
        print(json.dumps(dict(error=str(e)[:180])))
