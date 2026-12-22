"""Build an offline display pack. No measurement geometries are altered."""
import gzip
import json
import os
from pathlib import Path

from shapely.geometry import mapping, shape, box
from shapely import set_precision

seed = Path(os.environ['LANDSCOPE_ROOT']) / 'seed'
dest = Path(__file__).resolve().parents[1] / 'client/public/research'
dest.mkdir(parents=True, exist_ok=True)


def read(name):
    with gzip.open(seed / name) as stream:
        return json.load(stream)


def save(name, data):
    (dest/name).write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf8')


keys = ('code', 'county', 'name', 'base', 'edge', 'shareChange', 'road', 'distance', 'area', 'junction', 'anchor')
rows = [{k: row[k] for k in keys} for row in read('pivot/town.json.gz')]
units = read('pivot/town.geojson.gz')
assert len(rows) == 122 and {x['properties']['code'] for x in units['features']} == {r['code'] for r in rows}
save('units.json', dict(rows=rows, features=units['features'], version=read('pivot/ledger.json.gz')['version']))
features = []
bounds = box(115.5, 33.9, 122.9, 38.7)


def add(geom, kind, tolerance):
    if not geom.intersects(bounds):
        return
    g = set_precision(geom.simplify(tolerance), .0001)
    if not g.is_empty:
        features.append(dict(type='Feature', properties={'kind':kind}, geometry=mapping(g)))


for row in read('regions.json.gz'):
    if row['level'] in ('county', 'city'):
        kind = 'wf' if row['code'].startswith('3707') and row['level']=='county' else row['level']
        add(shape(row['geom']), kind, .0006 if kind=='wf' else .0012)
with gzip.open(seed/'features.ndjson.gz') as stream:
    for item in map(json.loads, stream):
        if item['minzoom'] > 7:
            continue
        if item['layer'] == 'roads':
            add(shape(item['geom']), 'route' if item['cl']=='motorway' else 'road', .00065)
        elif item['layer']=='water':
            add(shape(item['geom']), 'water', .0004)
save('context.geojson', dict(type='FeatureCollection', features=features))
print(len(rows), 'units;', len(features), 'reference features')

