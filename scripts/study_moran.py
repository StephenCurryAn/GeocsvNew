"""Run the existing Moran/LISA operator on a research snapshot supplied via stdin."""

import json
import base64
from shapely import from_wkb
import sys
from pathlib import Path

import geopandas as gpd
from shapely.geometry import shape

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from python_engine.operators.spatial_autocorrelation import compute_moran_lisa


def run(spec):
    rows = spec["rows"]
    field = spec["field"]
    # Use a fixed column name so a source field cannot replace id or geometry.
    layer = gpd.GeoDataFrame(
        [{"id": r["id"], "value": r.get("value"), "geometry": from_wkb(base64.b64decode(r["geometry"])) if isinstance(r["geometry"], str) else shape(r["geometry"])} for r in rows],
        geometry="geometry",
        crs="EPSG:4326",
    )
    result = compute_moran_lisa(
        layer, "value", contiguity=spec["contiguity"], permutations=spec["permutations"], seed=spec["seed"]
    )
    result["value_column"] = field
    return result


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        print(json.dumps(run(json.load(sys.stdin)), ensure_ascii=False, allow_nan=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)[:300]}, ensure_ascii=False))
