"""Build small vector basemaps and true-to-data previews. Run from repository root."""

from pathlib import Path
import json
import os
from urllib.request import urlretrieve

import geopandas as gp
from shapely.geometry import box, shape, mapping
from shapely import set_precision, line_merge
from shapely.ops import unary_union

cache = Path(".tmp")
cache.mkdir(exist_ok=True)
out = Path("client/public/atlas")
out.mkdir(exist_ok=True)


def source(key):
    codes = dict(il=17, wi=55, **{"in": 18})
    if key in codes:
        path = cache / (key + ".zip")
        url = (
            f"https://www2.census.gov/geo/tiger/TIGER2024/PRISECROADS/tl_2024_{codes[key]}_prisecroads.zip"
        )
    else:
        path = cache / (key + ".geojson")
        url = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/" + path.name
    if not path.exists():
        urlretrieve(url, path)
    return gp.read_file(path)


def save(file, data):
    (out / file).write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")


def layer(name, geom, grid=0.0001):
    return {"type": "Feature", "properties": {"kind": name}, "geometry": mapping(set_precision(geom, grid))}


def fc(items):
    return {"type": "FeatureCollection", "features": items}


chicago = box(-89.4, 40.9, -85.8, 42.9)
world = [layer("land", g.simplify(0.04), 0.01) for g in source("ne_50m_land").geometry if g.area > 0.018]
lakes = source("ne_10m_lakes")
world += [layer("water", g.simplify(0.018), 0.005) for g in lakes.geometry if g.area > 0.035]
save("world.geojson", fc(world))
save(
    "places.json",
    [
        [p.name, round(p.geometry.x, 3), round(p.geometry.y, 3), p.scalerank]
        for p in source("ne_10m_populated_places_simple").itertuples()
        if p.scalerank < 8
    ],
)
roads = []
for state in ["il", "in", "wi"]:
    frame = source(state).to_crs(4326)
    frame = frame[frame.intersects(chicago)]
    for typ, group in frame.groupby("MTFCC"):
        g = line_merge(unary_union(group.geometry.simplify(0.0006)).intersection(chicago)).simplify(0.0008)
        roads.append(layer("route" if typ == "S1100" else "road", g))
coast = unary_union(lakes[lakes.intersects(chicago)].geometry).intersection(chicago)
save("chicago.geojson", fc(roads + [layer("water", coast.simplify(0.00025))]))


def read(p):
    return json.loads(Path(p).read_text(encoding="utf8"))


def preview(city, features, values, context, clip):
    # The previews retain real polygon shapes and relative ordering of values.
    domain = sorted(values)
    minx, miny, maxx, maxy = clip.bounds

    def path(g):
        if g.is_empty or (g.geom_type == "LineString" and g.length < (maxx - minx) * 0.006):
            return ""
        if hasattr(g, "geoms"):
            return "".join(path(p) for p in g.geoms)
        if g.geom_type == "Polygon":
            return path(g.exterior) + "Z" + "".join(path(p) + "Z" for p in g.interiors)
        if g.geom_type not in ("LinearRing", "LineString"):
            return ""
        return "M" + " ".join(
            f"{(x - minx) * 500 / (maxx - minx):.1f},{(maxy - y) * 262 / (maxy - miny):.1f}"
            for x, y, *_ in g.coords
        )

    svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 262" fill="none">']
    for f in context:
        kind = f["properties"]["kind"]
        if city == "weifang" and kind == "road":
            continue
        g = shape(f["geometry"]).intersection(clip).simplify((maxx - minx) * 0.0012)
        if kind in ("road", "route", "city", "county", "water"):
            paint = (
                'fill="#245269"'
                if kind == "water" and "Polygon" in g.geom_type
                else f'stroke="#658496" stroke-width="{0.65 if kind in ("route", "city") else 0.33}" opacity=".54"'
            )
            svg.append(f'<path d="{path(g)}" {paint}/>')
    colors = (
        ["#2d516f", "#386e8f", "#449aaf", "#5ec9be", "#abede3"]
        if city == "chicago"
        else ["#356590", "#4b98bb", "#70c4cc", "#f2c37f", "#ea815b"]
    )
    for f, v in zip(features, values):
        p = path(shape(f["geometry"]).simplify((maxx - minx) * 0.00052))
        svg.append(
            f'<path d="{p}" fill="{colors[domain.index(v) * 5 // len(values)]}" stroke="#0d2b40" stroke-width=".74" fill-rule="evenodd"/>'
        )
    (out / (city + ".svg")).write_text("".join(svg) + "</svg>", encoding="utf8")


wf = read("client/public/research/units.json")
byid = {r["code"]: r["shareChange"] for r in wf["rows"]}
preview(
    "weifang",
    wf["features"],
    [byid[f["properties"]["code"]] for f in wf["features"]],
    read("client/public/research/context.geojson")["features"],
    box(116.68, 35.37, 121.67, 37.59),
)
data_root = Path(os.environ.get("GEOCSV_DATA_ROOT", Path.cwd().parent / "GeoCSV-Data"))
chicago = Path(os.environ.get("CHICAGO_311_DIR", data_root / "samples/chicago311"))
chi = read(chicago / "Chicago-311-community-counts.geojson")["features"]
preview(
    "chicago",
    chi,
    [f["properties"]["total_requests"] for f in chi],
    read(out / "chicago.geojson")["features"],
    box(-88.197, 41.592, -87.042, 42.075),
)
