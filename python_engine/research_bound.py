"""Bound morphology calculations for uploaded WGS84 features and aligned metric rasters."""
import json
import gzip
import os
import math
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import rasterio
import shapely as sh
from pyproj import CRS, Transformer
from rasterio.features import geometry_mask, geometry_window
from rasterio.warp import transform_bounds
from shapely.geometry import shape


def local_file(path, suffixes):
    p = Path(path)
    if str(p).startswith(("\\\\", "//")) or not p.is_absolute() or not p.is_file() or p.suffix.lower() not in suffixes:
        raise ValueError("请输入存在的本地绝对路径及支持的文件格式")
    if p.suffix.lower() in {".tif", ".tiff"}:
        with p.open("rb") as f:
            magic = f.read(4)
        if magic not in tuple(bytes.fromhex(x) for x in ("49492a00", "4d4d002a", "49492b00", "4d4d002b")):
            raise ValueError("仅支持真实 GeoTIFF 栅格")
    return p


def inspect(path):
    p = local_file(path, {".tif", ".tiff"})
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_PAM_ENABLED="NO", GDAL_VRT_ENABLE_PYTHON="NO"):
        with rasterio.open(p, driver="GTiff") as ds:
            if ds.driver != "GTiff":
                raise ValueError("仅支持真实 GeoTIFF 栅格")
            if not ds.crs:
                raise ValueError("栅格缺少坐标系")
            bounds = transform_bounds(ds.crs, "EPSG:4326", *ds.bounds, densify_pts=21)
            crs = CRS.from_user_input(ds.crs)
            metric = (crs.is_projected and all(abs(a.unit_conversion_factor - 1) <= 1e-8 for a in crs.axis_info[:2])
                      and not ds.transform.b and not ds.transform.d and ds.res[0] == ds.res[1])
            return dict(crs=ds.crs.to_string(), width=ds.width, height=ds.height,
                        metricGrid=metric, grid=list(ds.transform)[:6],
                        resolution=float(abs(ds.res[0])), bounds=list(bounds),
                        bands=ds.count, dtype=ds.dtypes[0], nodata=ds.nodata
                        if ds.nodata is not None and math.isfinite(ds.nodata) else None)


def features(path, types):
    p = local_file(path, {".geojson", ".json"})
    with p.open(encoding="utf-8-sig") as f:
        obj = json.load(f)
    if obj.get("crs") and not str(obj["crs"].get("properties", {}).get("name", "")).upper().endswith(("4326", "CRS84")):
        raise ValueError("矢量坐标系须为 WGS84 经纬度，请先重投影")
    if obj.get("type") != "FeatureCollection" or not isinstance(obj.get("features"), list):
        raise ValueError("矢量须为 WGS84 GeoJSON 要素集合")
    out = []
    for feature in obj["features"]:
        g = shape(feature["geometry"])
        if g.geom_type not in types or g.is_empty or not g.is_valid:
            raise ValueError("矢量包含无效或不支持的几何")
        west, south, east, north = g.bounds
        if west < -180 or east > 180 or south < -90 or north > 90:
            raise ValueError("矢量坐标须为 WGS84 经纬度")
        out.append((g, feature.get("properties") or {}))
    if not out:
        raise ValueError("矢量数据为空")
    return out


def run(config):
    if not isinstance(config, dict):
        raise ValueError("角色绑定须为 JSON 对象")
    boundary = config.get("boundary")
    paths = config.get("rasters")
    roads = config.get("roads")
    root = Path(os.environ["LANDSCOPE_ROOT"]) if not boundary or not roads or not paths or not all(paths) else None

    def read_gzip(path):
        with gzip.open(path, "rt", encoding="utf8") as f:
            return json.load(f)

    if not boundary:
        boundary = dict(code="code", name="name", county="county")
        units = [(shape(r["geom"]), r) for r in read_gzip(root / "seed/regions.json.gz")
                 if r["level"] == "town"]
    else:
        units = features(boundary["path"], {"Polygon", "MultiPolygon"})
    print(json.dumps({"progress": 5}), flush=True)
    default_roads = not roads
    if default_roads:
        roads = dict(major="major")
        road_features = []
        with gzip.open(root / ".raster/pivot/roads.gz", "rt", encoding="utf8") as f:
            for line in f:
                major, near, xy = json.loads(line)
                if near or major:
                    road_features.append((sh.LineString(xy), {"major": major, "near": near}))
    else:
        road_features = features(roads["path"], {"LineString", "MultiLineString"})
    print(json.dumps({"progress": 10}), flush=True)
    if not paths:
        paths = [None, None, None]
    if len(paths) != 3:
        raise ValueError("请绑定三期栅格")
    paths = [p or str(root / ".raster" / f"50S_{year}.tif")
             for p, year in zip(paths, (2018, 2020, 2023))]
    code_key, name_key = boundary["code"], boundary["name"]
    county_key = boundary.get("county")
    codes = [p.get(code_key) for _, p in units]
    if any(c is None or str(c).strip() == "" for c in codes) or len(set(map(str, codes))) != len(codes):
        raise ValueError("边界代码为空或重复")
    if any(p.get(name_key) is None or str(p[name_key]).strip() == "" for _, p in units):
        raise ValueError("边界名称字段为空")
    major_key = roads["major"]
    if any(major_key not in p for _, p in road_features):
        raise ValueError("道路缺少国省道标识字段")
    if not default_roads and any(p[major_key] not in (True, False, 0, 1, "0", "1") for _, p in road_features):
        raise ValueError("道路国省道标识含缺失或无效值，请使用 1/0 或 true/false")
    major_features = [g for g, p in road_features if p[major_key] in (True, 1, "1")]
    if not major_features:
        raise ValueError("道路缺少标记为国省道的线段")
    built = config.get("built", 7)
    excluded = config.get("excluded", [0, 10])
    if not isinstance(built, (int, float)) or not isinstance(excluded, list) or built in excluded:
        raise ValueError("建成类别与排除类别配置无效")
    with ExitStack() as stack:
        stack.enter_context(rasterio.Env(GDAL_CACHEMAX=64000000, GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_PAM_ENABLED="NO", GDAL_VRT_ENABLE_PYTHON="NO"))
        files = [stack.enter_context(rasterio.open(local_file(p, {".tif", ".tiff"}), driver="GTiff")) for p in paths]
        ds = files[0]
        crs = CRS.from_user_input(ds.crs)
        if not crs.is_projected or any(abs(a.unit_conversion_factor - 1) > 1e-8 for a in crs.axis_info[:2]):
            raise ValueError("栅格须使用以米为单位的投影坐标系")
        if any(f.crs != ds.crs or f.transform != ds.transform or f.width != ds.width
               or f.height != ds.height or f.count != 1 for f in files):
            raise ValueError("三期栅格须为相同范围、分辨率和坐标系的单波段网格")
        if ds.transform.b or ds.transform.d or ds.res[0] != ds.res[1]:
            raise ValueError("栅格须为无旋转的正方形像元")
        transform = Transformer.from_crs(4326, ds.crs, always_xy=True).transform

        def project(g):
            return sh.transform(g, transform, interleaved=False)

        print(json.dumps({"progress": 15}), flush=True)
        road_geoms = np.array([project(g) for g, p in road_features if not default_roads or p["near"]], dtype=object)
        major = np.array([project(g) for g in major_features], dtype=object)
        streets, highways = sh.STRtree(road_geoms), sh.STRtree(major)
        # Count distinct neighboring coordinates at shared vertices.
        neighbors = {}
        if not default_roads:
            for line in road_geoms:
                parts = list(line.geoms) if line.geom_type == "MultiLineString" else [line]
                for part in parts:
                    coords = list(part.coords)
                    for a, b in zip(coords, coords[1:]):
                        a, b = tuple(a[:2]), tuple(b[:2])
                        if a != b:
                            neighbors.setdefault(a, set()).add(b)
                            neighbors.setdefault(b, set()).add(a)

        if default_roads:
            nodes = sh.STRtree(project(sh.points(read_gzip(root / ".raster/pivot/nodes.json.gz"))))
        else:
            nodes = sh.STRtree([sh.Point(k) for k, v in neighbors.items() if len(v) >= 3])
        print(json.dumps({"progress": 20}), flush=True)
        matched_length = 0.0
        result = []
        for i, (original, props) in enumerate(units):
            g = project(original)
            if not g.is_valid:
                g = sh.make_valid(g)
            if g.area <= 0:
                raise ValueError("边界投影后无效")
            area = g.area / 1e6
            length = float(sh.length(sh.intersection(road_geoms[streets.query(g)], g)).sum()) / 1000
            node_count = len(nodes.query(g, predicate="contains"))
            pt = g.centroid if g.contains(g.centroid) else g.representative_point()
            distance = pt.distance(major[highways.nearest(pt)]) / 1000
            matched_length += length
            try:
                win = geometry_window(ds, [g])
            except Exception as exc:
                raise ValueError(f"单元 {props[code_key]} 不在栅格覆盖范围内，请核对边界与栅格的范围和坐标系") from exc
            inside = geometry_mask([g], (int(win.height), int(win.width)), ds.window_transform(win), invert=True)
            pixels = [f.read(1, window=win, masked=True) for f in files]
            good = inside.copy()
            for ar in pixels:
                good &= ~np.ma.getmaskarray(ar) & np.isfinite(ar.data) & ~np.isin(ar.data, excluded)
            valid = int(good.sum())
            # Full polygon area also catches partial raster overlap.
            pixel_area = abs(ds.res[0] * ds.res[1])
            coverage = min(1, valid * pixel_area / g.area)
            if coverage < .95 - 1e-9 or not valid:
                raise ValueError("单元 " + str(props[code_key]) + f" 三期共同有效栅格覆盖不足 95%（{coverage:.2%}），请核对范围、NoData 与排除类别")
            b = pixels[0].data == built
            edges = int(((b[1:] != b[:-1]) & good[1:] & good[:-1]).sum()
                        + ((b[:, 1:] != b[:, :-1]) & good[:, 1:] & good[:, :-1]).sum())
            counts = [int(((ar.data == built) & good).sum()) for ar in pixels]
            anchor = original.centroid if original.contains(original.centroid) else original.representative_point()
            result.append(dict(code=str(props[code_key]), name=str(props[name_key]),
                               county=str(props.get(county_key) or "研究区") if county_key else "研究区",
                               series=[round(n * 100 / valid, 5) for n in counts],
                               geometry=sh.geometry.mapping(original), anchor=[anchor.x, anchor.y],
                               area=round(area, 6), road=round(length / area, 5),
                               junction=round(node_count / area, 5), distance=round(distance, 5),
                               base=round(counts[0] * 100 / valid, 5),
                               edge=round(edges * ds.res[0] / (valid * pixel_area / 10000), 5),
                               shareChange=round((counts[2] - counts[0]) * 100 / valid, 5),
                               valid=round(coverage, 5)))
            if i % 5 == 0 or i + 1 == len(units):
                print(json.dumps({"progress": 20 + int(75 * (i + 1) / len(units))}), flush=True)
        if not matched_length:
            raise ValueError("研究区与道路没有匹配，请检查道路数据范围")
        return result
