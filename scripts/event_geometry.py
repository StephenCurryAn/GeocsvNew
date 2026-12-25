"""Stream analysis WKB and compact display geometry separately for the local LandScope pack."""
import gzip
import json
import sys
from pathlib import Path
import shapely
from shapely.geometry import shape

def villages(path):
    decoder = json.JSONDecoder()
    with gzip.open(path, 'rt', encoding='utf-8') as f:
        buf = f.read(262144).split('"features":[', 1)[1]
        while True:
            if buf.startswith(']}'):
                return
            try:
                feature, end = decoder.raw_decode(buf)
            except ValueError:
                chunk = f.read(262144)
                if not chunk:
                    raise
                buf += chunk
                continue
            yield feature['properties']['code'], feature['geometry']
            buf = buf[end:]
            if len(buf) < 1024:
                buf += f.read(262144)
            buf = buf.removeprefix(',')

def stream(root, scale):
    display = {x['properties']['code']: x['geometry'] for x in
               json.load(gzip.open(root/'seed/pivot'/f'{scale}.geojson.gz'))['features']}
    source = villages(root/'.raster/pivot/villages.geojson.gz') if scale == 'village' else (
        (r['code'], r['geom']) for r in json.load(gzip.open(root/'seed/regions.json.gz')) if r['level']=='town')
    for code, geom in source:
        polygon = shape(geom)
        if not polygon.is_valid or polygon.is_empty:
            raise ValueError(f'Invalid geometry {code}')
        print(json.dumps(dict(code=code, geom=shapely.to_wkb(polygon, hex=True),
                              anchor=list(polygon.representative_point().coords[0]),
                              display=display.pop(code)), separators=(',', ':')))
    if display:
        raise ValueError('Incomplete reference geometry')

if __name__ == '__main__':
    stream(Path(sys.argv[1]),sys.argv[2])
