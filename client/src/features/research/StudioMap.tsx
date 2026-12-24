import { useEffect, useRef, useState } from 'react';
import { Map as GLMap, Marker, ScaleControl, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapLibreOverlay } from '@deck.gl/maplibre';
import {
  AmbientLight,
  DirectionalLight,
  LightingEffect,
  WebMercatorViewport,
  type Color,
} from '@deck.gl/core';
import { GeoJsonLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { Crosshair, Minus, Plus, Scan, Compass } from 'lucide-react';
import { scale, fieldInfo, signed, type DataField, type Pack, type View, type Unit } from './pivot';
import './label.css';

type MapProps = {
  pack: Pack;
  schema?: DataField[];
  view: View;
  dark: boolean;
  maps: Set<GLMap>;
  focus: Unit;
  selected: Set<string>;
  group?: Set<string>;
  label?: string;
  onPick: (row: Unit) => void;
  onBrush: (ids: string[]) => void;
};
const labels: [string, number, number, string][] = [
  ['莱 州 湾', 119.25, 37.42, 'sea'],
  ['淄博市', 118.04, 36.82, 'city'],
  ['东营市', 118.67, 37.43, 'city'],
  ['青岛市', 120.38, 36.08, 'city'],
  ['日照市', 119.52, 35.41, 'city'],
  ['潍坊市', 119.12, 36.72, 'main'],
  ['青州', 118.48, 36.68, ''],
  ['临朐', 118.54, 36.34, ''],
  ['安丘', 119.19, 36.35, ''],
  ['昌邑', 119.49, 36.9, ''],
  ['高密', 119.75, 36.39, ''],
  ['寿光', 118.75, 36.95, ''],
  ['诸城', 119.4, 36.0, ''],
  ['莱州', 119.94, 37.18, 'city'],
  ['平度', 119.99, 36.78, 'city'],
  ['胶州', 120.04, 36.27, 'city'],
  ['沂水', 118.63, 35.79, 'city'],
  ['博山', 117.86, 36.49, 'city'],
  ['广饶', 118.4, 37.05, 'city'],
];
type Paint = [string, string, string];
const shades: Record<string, Paint> = {
  sea: ['background-color', '#c5e4ef', '#03111f'],
  land: ['fill-color', '#f4f7fa', '#092134'],
  water: ['fill-color', '#c4dff2', '#14405c'],
  river: ['line-color', '#93c6e7', '#166588'],
  county: ['line-color', '#c0cbd6', '#33465e'],
  city: ['line-color', '#93a9bd', '#435f77'],
  road: ['line-color', '#d4dce4', '#14394d'],
  route: ['line-color', '#c4ccd6', '#22526a'],
  wf: ['line-color', '#527d9c', '#91b6df'],
};
function basemap(dark: boolean): StyleSpecification {
  const layers: StyleSpecification['layers'] = [];
  for (const [id, [prop, day, night]] of Object.entries(shades)) {
    const color = dark ? night : day;
    if (id === 'sea') {
      layers.push({ id, type: 'background', paint: { 'background-color': color } });
      continue;
    }
    const kind = id === 'river' ? 'water' : id === 'land' ? 'city' : id;
    const filter: ['==', ['get', string], string] = ['==', ['get', 'kind'], kind];
    if (prop === 'fill-color')
      layers.push({
        id,
        source: 'context',
        type: 'fill',
        filter: ['all', filter, ['==', ['geometry-type'], 'Polygon']],
        paint: { 'fill-color': color },
      });
    else
      layers.push({
        id,
        source: 'context',
        type: 'line',
        filter,
        paint: {
          'line-color': color,
          'line-width': id === 'wf' ? 1.15 : id === 'city' || id === 'route' ? 1 : 0.68,
          'line-opacity': id === 'river' ? 0.65 : 0.85,
          ...(id === 'county' ? { 'line-dasharray': [4, 2] } : {}),
        },
      });
  }
  return {
    version: 8,
    sources: {
      context: { type: 'geojson', data: location.origin + '/research/context.geojson', maxzoom: 10 },
    },
    layers,
  };
}
function camera(map: GLMap, solid: boolean, bounds?: number[]) {
  if (bounds) {
    const [x, y, X, Y] = bounds;
    const fit = map.cameraForBounds(
      [
        [x, y],
        [X, Y],
      ],
      {
        padding: Math.min(76, map.getContainer().clientWidth * 0.12, map.getContainer().clientHeight * 0.16),
        maxZoom: 18,
      },
    );
    if (fit?.center && fit.zoom !== undefined)
      return { center: fit.center, zoom: fit.zoom, pitch: solid ? 40 : 0, bearing: solid ? -10 : 0 };
  }
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  return {
    center: [119.13, solid ? 36.3 : 36.51] as [number, number],
    pitch: solid ? 47 : 0,
    bearing: solid ? -13 : 0,
    zoom: Math.log2(
      (Math.max(1, Math.min((w * (solid ? 0.92 : 0.78)) / 2.15, (h * (solid ? 0.97 : 0.78)) / 2.05)) * 360) /
        512,
    ),
  };
}
type Shape = Pack['features'][number];
function rgb(hex: string, alpha: number): Color {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255, alpha];
}
function elevationModel(p: MapProps) {
  const { view: v, pack } = p;
  const values = pack.rows
    .map((u) => u[v.height])
    .filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
  const max = v.period !== undefined ? 100 : Math.max(0.0001, ...values);
  const bounds = pack.bounds;
  const lift = bounds
    ? Math.max(0.0001, Math.min(1000, Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]) * 104))
    : 215;
  return (u: Unit) =>
    v.solid && Number.isFinite(u[v.height]) ? (Math.max(0, u[v.height]) / max) * v.lift * lift : 0;
}
function createLayers(p: MapProps) {
  const network =
    p.pack.roads && p.view.network
      ? [
          new GeoJsonLayer({
            id: 'source-roads',
            data: '/api/research/assets/' + p.pack.roads + '/roads',
            pickable: false,
            getLineColor: p.dark ? [255, 203, 92, 236] : [196, 69, 22, 235],
            lineWidthUnits: 'pixels',
            getLineWidth: 2,
            parameters: { depthCompare: 'always', depthWriteEnabled: false },
          }),
        ]
      : [];

  const { view: v, focus, selected, pack, dark } = p;
  const units = new Map(pack.rows.map((u) => [u.code, u]));
  const surface = scale(pack.rows, v);
  const elevation = elevationModel(p);
  const bounds = pack.bounds;
  const lift = bounds
    ? Math.max(0.0001, Math.min(1000, Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]) * 104))
    : 215;
  const height = (f: Shape) => {
    const u = units.get(f.properties.code);
    return u ? elevation(u) : 0;
  };
  const getFillColor = (f: Shape): Color => {
    const unit = units.get(f.properties.code)!;
    return selected.size && !selected.has(unit.code)
      ? dark
        ? [83, 121, 163, 56]
        : [149, 179, 205, 56]
      : rgb(surface.hex(unit), 252);
  };
  const dots =
    pack.regionId && v.points
      ? [
          new ScatterplotLayer<{ x: number; y: number; unit_code: string }>({
            id: 'events',
            data: '/api/research/regions/' + pack.regionId + '/points',
            getPosition: (d) => [
              d.x,
              d.y,
              v.units && units.has(d.unit_code) ? elevation(units.get(d.unit_code)!) + lift : 0,
            ],
            getRadius: pack.rows.length > 200 ? 2.3 : 3.5,
            radiusUnits: 'pixels',
            stroked: true,
            getLineWidth: 1.2,
            lineWidthUnits: 'pixels',
            getFillColor: [255, 239, 163, 249],
            getLineColor: [11, 47, 63, 220],
            updateTriggers: { getPosition: [v.units, v.height, v.solid, v.lift, pack.rows] },
          }),
        ]
      : [];
  if (!v.units) return [...network, ...dots];
  const geo = new GeoJsonLayer<Shape['properties']>({
    id: 'form',
    data: pack.features,
    pickable: true,
    extruded: v.solid,
    filled: true,
    stroked: false,
    getElevation: (f) => height(f as Shape),
    getFillColor: (f) => getFillColor(f as Shape),
    material: { ambient: 0.78, diffuse: 0.68, shininess: 12, specularColor: [12, 18, 24] },
    transitions: { getElevation: 320, getFillColor: 180 },
    updateTriggers: {
      getElevation: [v.period, v.height, v.lift, v.solid, pack.rows],
      getFillColor: [v.color, v.palette, v.grading, dark, selected, pack.rows],
    },
  });
  const lines = pack.features.flatMap((f) => {
    const rings = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat();
    return rings.map((ring) => ({ ring, z: height(f) + lift * 0.25, code: f.properties.code }));
  });
  const outline = (id: string, emphasis: boolean, width: number, color: Color, group?: Set<string>) =>
    new PathLayer<(typeof lines)[number]>({
      id,
      data: group
        ? lines.filter((d) => group.has(d.code))
        : emphasis
          ? lines.filter((d) => d.code === focus.code)
          : lines,
      getPath: (d) => d.ring.map((t) => [t[0], t[1], d.z] as [number, number, number]),
      widthUnits: 'pixels',
      getWidth: width,
      getColor: color,
      parameters: emphasis ? { depthCompare: 'always', depthWriteEnabled: false } : {},
      pickable: false,
    });
  return [
    geo,
    outline('edges', false, 0.9, dark ? [175, 224, 255, 186] : [255, 255, 255, 227]),
    ...(p.group?.size
      ? [
          outline('peers-shadow', true, 4.2, [23, 37, 68, 225], p.group),
          outline('peers', true, 2.3, [255, 255, 255, 255], p.group),
        ]
      : []),
    outline('halo', true, 4.5, [28, 55, 98, 145]),
    ...network,
    ...dots,
    outline('focus', true, 2.3, [255, 217, 101, 255]),
  ];
}

export function StudioMap(props: MapProps) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef(props);
  const active = useRef<{ map: GLMap; overlay: MapLibreOverlay }>();
  const updateLabelsRef = useRef<() => void>(() => {});
  const refreshLabelsRef = useRef<() => void>(() => {});
  const [error, setError] = useState('');
  const [brush, setBrush] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; u: Unit }>();
  const [box, setBox] = useState<{ x: number; y: number; a: number; b: number }>();
  useEffect(() => {
    const prev = state.current;
    state.current = props;
    const ctx = active.current;
    if (!ctx) return;
    const { map, overlay } = ctx;
    if (prev.pack !== props.pack) refreshLabelsRef.current();
    updateLabelsRef.current();
    if (prev.dark !== props.dark && map.getLayer('plain'))
      map.setPaintProperty('plain', 'background-color', props.dark ? '#071726' : '#eff3f6');
    if ((prev.dark !== props.dark || prev.view.baseMap !== props.view.baseMap) && map.getLayer('land')) {
      for (const [key, [field, light, dark]] of Object.entries(shades)) {
        map.setPaintProperty(key, field, props.dark ? dark : light);
        if (key !== 'land' && key !== 'sea')
          map.setLayoutProperty(key, 'visibility', props.view.baseMap ? 'visible' : 'none');
      }
    }
    if (
      prev.view !== props.view ||
      prev.dark !== props.dark ||
      prev.pack !== props.pack ||
      prev.focus !== props.focus ||
      prev.group !== props.group ||
      prev.selected !== props.selected
    )
      overlay.setProps({ layers: createLayers(props) });
  }, [props]);
  useEffect(() => {
    const c = active.current;
    // Only one synchronized map should drive the camera animation.
    if (c && c.map === [...state.current.maps][0])
      c.map.easeTo({ pitch: props.view.solid ? 47 : 0, bearing: props.view.solid ? -13 : 0, duration: 350 });
  }, [props.view.solid]);
  useEffect(() => {
    const el = host.current!,
      p = state.current;
    let map: GLMap;
    try {
      map = new GLMap({
        container: el,
        style: p.pack.regionId
          ? {
              version: 8,
              sources: {},
              layers: [
                {
                  id: 'plain',
                  type: 'background',
                  paint: { 'background-color': p.dark ? '#071726' : '#eff3f6' },
                },
              ],
            }
          : basemap(p.dark),
        attributionControl: false,
        center: [119.1, 36.51],
        zoom: 7,
        minZoom: p.pack.bounds ? 1 : 6.2,
        maxZoom: 20,
        maxPitch: 65,
        canvasContextAttributes: { antialias: true },
        renderWorldCopies: false,
      });
    } catch {
      queueMicrotask(() => setError('请启用 WebGL2 后重新加载地图'));
      return;
    }
    const other = [...p.maps][0];
    map.jumpTo(
      other
        ? {
            center: other.getCenter(),
            bearing: other.getBearing(),
            zoom: other.getZoom(),
            pitch: other.getPitch(),
          }
        : camera(map, p.view.solid, p.pack.bounds),
    );
    p.maps.add(map);
    map.addControl(new ScaleControl({ maxWidth: 93, unit: 'metric' }), 'bottom-right');
    const lighting = new LightingEffect({
      ambient: new AmbientLight({ intensity: 0.43 }),
      primary: new DirectionalLight({ intensity: 1.02, direction: [-1, -2, -3] }),
      secondary: new DirectionalLight({ intensity: 0.45, direction: [2, 1, -1] }),
    });
    const overlay = new MapLibreOverlay({
      interleaved: true,
      layers: [],
      effects: [lighting],
      onError: (e) => setError(e.message),
    });
    let localLabels: [string, number, number, string][] = [];
    let markers: Marker[] = [];
    const refreshLabels = () => {
      markers.forEach((m) => m.remove());
      const pack = state.current.pack;
      localLabels = pack.bounds
        ? pack.rows.slice(0, 80).map((u) => [u.name, u.anchor[0], u.anchor[1], ''])
        : [];
      markers = [...localLabels, ...(pack.regionId ? [] : labels)].map(([name, lon, lat, cls]) => {
        const element = document.createElement('div');
        const text = document.createElement('span');
        text.textContent = name;
        element.appendChild(text);
        element.className = 'geo-label ' + cls;
        return new Marker({ element }).setLngLat([lon, lat]).addTo(map);
      });
    };
    refreshLabels();
    refreshLabelsRef.current = refreshLabels;
    const updateLabels = () => {
      const latest = state.current;
      const elevation = elevationModel(latest);
      const byName = new Map(latest.pack.rows.map((u) => [u.name, u]));
      const center = map.getCenter();
      const viewport = new WebMercatorViewport({
        width: el.clientWidth,
        height: el.clientHeight,
        longitude: center.lng,
        latitude: center.lat,
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });
      const occupied: number[][] = [];
      for (let i = 0; i < markers.length; i++) {
        const marker = markers[i],
          element = marker.getElement();
        const point = map.project(marker.getLngLat());
        const local = i < localLabels.length ? byName.get(localLabels[i][0]) : undefined;
        const anchor = marker.getLngLat();
        let altitude = local ? elevation(local) : 0;
        if (!local && !latest.pack.bounds && !element.matches('.city,.sea')) {
          let nearest = 0.11 ** 2;
          for (const u of latest.pack.rows) {
            const distance = ((u.anchor[0] - anchor.lng) * 0.8) ** 2 + (u.anchor[1] - anchor.lat) ** 2;
            if (distance < nearest) {
              nearest = distance;
              altitude = elevation(u);
            }
          }
        }
        const lngLat = marker.getLngLat();
        // Project the ground and top with the same perspective as the 3D layer.
        // Apply their difference to the MapLibre marker's ground position.
        const ground = viewport.project([lngLat.lng, lngLat.lat, 0]);
        const top = viewport.project([lngLat.lng, lngLat.lat, altitude]);
        const dx = top[0] - ground[0],
          dy = top[1] - ground[1];
        const x = point.x + dx,
          y = point.y + dy;
        const visible = !occupied.some(([a, b]) => Math.abs(a - x) < 65 && Math.abs(b - y) < 24);
        element.style.visibility = visible ? 'visible' : 'hidden';
        const text = element.firstElementChild as HTMLElement | null;
        if (text) text.style.transform = 'translate(' + dx + 'px,' + (dy - 2) + 'px)';
        if (visible) occupied.push([x, y]);
      }
    };
    updateLabelsRef.current = updateLabels;
    map.on('move', (e) => {
      updateLabels();
      if ('synced' in e) return;
      for (const peer of p.maps)
        if (peer !== map)
          peer.jumpTo(
            {
              center: map.getCenter(),
              bearing: map.getBearing(),
              pitch: map.getPitch(),
              zoom: map.getZoom(),
            },
            { synced: true },
          );
    });
    map.once('load', () => {
      map.addControl(overlay);
      map.once('idle', () => {
        el.dataset.rendered = 'true';
      });
      active.current = { map, overlay };
      const latest = state.current;
      if (latest.view.solid !== p.view.solid) map.jumpTo(camera(map, latest.view.solid, latest.pack.bounds));
      for (const [key, [field, light, dark]] of Object.entries(shades)) {
        if (!map.getLayer(key)) continue;
        map.setPaintProperty(key, field, latest.dark ? dark : light);
        if (key !== 'land' && key !== 'sea')
          map.setLayoutProperty(key, 'visibility', latest.view.baseMap ? 'visible' : 'none');
      }
      overlay.setProps({ layers: createLayers(latest) });
      updateLabels();
      const pick = (x: number, y: number) => {
        const f = overlay.pickObject({ x, y, layerIds: ['form'], radius: 2 })?.object;
        return state.current.pack.rows.find((u) => u.code === f?.properties?.code);
      };
      map.on('click', (e) => {
        const u = pick(e.point.x, e.point.y);
        if (u) state.current.onPick(u);
      });
      map.on('mousemove', (e) => {
        if (map.isMoving()) return;
        const { x, y } = e.point,
          u = pick(x, y);
        map.getCanvas().style.cursor = u ? 'pointer' : '';
        setTip(
          u
            ? { x: Math.max(0, Math.min(el.clientWidth - 164, x + 12)), y: Math.max(0, y - 68), u }
            : undefined,
        );
      });
      map.on('mouseout', () => setTip(undefined));
      map.on('movestart', () => setTip(undefined));
    });
    const resize = new ResizeObserver(() => {
      map.resize();
      updateLabels();
      map.jumpTo(camera(map, state.current.view.solid, state.current.pack.bounds));
    });
    resize.observe(el);
    return () => {
      resize.disconnect();
      p.maps.delete(map);
      active.current = undefined;
      updateLabelsRef.current = () => {};
      refreshLabelsRef.current = () => {};
      markers.forEach((m) => m.remove());
      if (map.hasControl(overlay)) map.removeControl(overlay);
      delete el.dataset.rendered;
      map.remove();
    };
  }, []);
  function reset() {
    const c = active.current;
    if (c) c.map.easeTo({ ...camera(c.map, props.view.solid, props.pack.bounds), duration: 360 });
  }
  return (
    <div className={'rs-map' + (props.view.labels ? '' : ' no-labels')}>
      <div ref={host} className="rs-gl" />
      {props.label && <div className="rs-map-label">{props.label}</div>}
      {error && <div role="alert">{error}</div>}
      {tip && !brush && (
        <div className="rs-tooltip" style={{ left: tip.x, top: tip.y }}>
          {[tip.u.county, tip.u.name].filter(Boolean).join(' · ')}
          <br />
          {fieldInfo(props.view.color, props.schema)[0]}{' '}
          <b>{signed(tip.u[props.view.color], props.view.color)}</b>{' '}
          {Number.isFinite(tip.u[props.view.color]) ? fieldInfo(props.view.color, props.schema)[1] : ''}
        </div>
      )}
      <div className="rs-tools">
        <button title="指北" onClick={() => active.current?.map.resetNorth()}>
          <Compass />
        </button>
        <button title="放大" onClick={() => active.current?.map.zoomIn()}>
          <Plus />
        </button>
        <button title="缩小" onClick={() => active.current?.map.zoomOut()}>
          <Minus />
        </button>
        <button title="回到全市" onClick={reset}>
          <Crosshair />
        </button>
        <button title="框选街镇代表点" className={brush ? 'on' : ''} onClick={() => setBrush(!brush)}>
          <Scan />
        </button>
      </div>
      {brush && (
        <div
          className="rs-brush"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect(),
              x = e.clientX - r.left,
              y = e.clientY - r.top;
            setBox({ x, y, a: x, b: y });
          }}
          onPointerMove={(e) => {
            if (!box) return;
            const r = e.currentTarget.getBoundingClientRect();
            setBox({ ...box, a: e.clientX - r.left, b: e.clientY - r.top });
          }}
          onPointerUp={() => {
            const ctx = active.current;
            if (box && ctx)
              props.onBrush(
                props.pack.rows
                  .filter((u) => {
                    const { x, y } = ctx.map.project(u.anchor);
                    return (x - box.a) * (x - box.x) <= 0 && (y - box.b) * (y - box.y) <= 0;
                  })
                  .map((u) => u.code),
              );
            setBox(undefined);
            setBrush(false);
          }}
        >
          {box && (
            <i
              style={{
                left: Math.min(box.x, box.a),
                top: Math.min(box.y, box.b),
                width: Math.abs(box.x - box.a),
                height: Math.abs(box.y - box.b),
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
