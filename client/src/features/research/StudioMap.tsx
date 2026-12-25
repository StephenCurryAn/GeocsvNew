import { elevationModel } from './height';
import { loadBasemap } from '../map/basemaps';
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
import { Frame, Crosshair, Minus, Plus, Scan, Compass } from 'lucide-react';
import { scale, fieldInfo, signed, type DataField, type Pack, type View, type Unit } from './pivot';
import './label.css';
import { drawFrame } from './scenes/cartography';

import { lisaColors } from './regions/lisaColors';
import type { Topic } from './regions/MoranStudy';
type MapProps = {
  camera?: { center: [number, number]; zoom: number; pitch: number; bearing: number };
  presenting?: boolean;
  thumbnail?: boolean;
  topic?: Topic;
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
  sea: ['background-color', '#cfe0e8', '#0c1925'],
  land: ['fill-color', '#efece4', '#1d2b38'],
  water: ['fill-color', '#cfe0e8', '#142330'],
  river: ['line-color', '#91b2c1', '#315670'],
  county: ['line-color', '#c1b9ac', '#33465e'],
  city: ['line-color', '#b0aaa0', '#435f77'],
  road: ['line-color', '#d9d2c6', '#14394d'],
  route: ['line-color', '#c7bcad', '#22526a'],
  wf: ['line-color', '#6e756f', '#95a9b5'],
};
function basemap(dark: boolean, bounds?: number[]): StyleSpecification {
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
        paint: { 'fill-color': color, ...(id === 'water' ? { 'fill-outline-color': '#94b4c4' } : {}) },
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
  if (bounds) {
    const chi = bounds[0] < -87.3 && bounds[2] > -88.3 && bounds[1] < 42.2 && bounds[3] > 41.4;
    const wf = bounds[0] > 116 && bounds[2] < 122 && bounds[1] > 34 && bounds[3] < 38.5;
    if (!wf) {
      for (const layer of layers)
        if ('source' in layer && ['land', 'water'].includes(layer.id)) {
          layer.source = 'world';
          if (layer.id === 'land' && layer.type === 'fill') layer.filter = ['==', ['get', 'kind'], 'land'];
        }
      return {
        version: 8,
        sources: {
          world: { type: 'geojson', data: location.origin + '/atlas/world.geojson', maxzoom: 8 },
          context: {
            type: 'geojson',
            data: chi
              ? location.origin + '/atlas/chicago.geojson'
              : { type: 'FeatureCollection', features: [] },
            maxzoom: 13,
          },
        },
        layers: [
          ...layers,
          {
            id: 'lakes',
            type: 'fill',
            source: 'context',
            filter: ['==', ['get', 'kind'], 'water'],
            paint: { 'fill-color': dark ? '#142330' : '#cfe0e8' },
          },
        ],
      };
    }
  }
  return {
    version: 8,
    sources: {
      context: { type: 'geojson', data: location.origin + '/research/context.geojson', maxzoom: 10 },
    },
    layers,
  };
}
function openMap(dark: boolean): StyleSpecification {
  const line = dark ? '#394c59' : '#cdc6b8',
    water = dark ? '#0d1e2e' : '#cfe0e8';
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { planet: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      {
        id: 'park',
        source: 'planet',
        'source-layer': 'park',
        type: 'fill',
        paint: { 'fill-color': dark ? '#1e3538' : '#d3dfcd', 'fill-opacity': 0.62 },
      },
      {
        id: 'water',
        source: 'planet',
        'source-layer': 'water',
        type: 'fill',
        paint: { 'fill-color': water, 'fill-outline-color': dark ? '#385365' : '#94b4c4' },
      },
      {
        id: 'rivers',
        source: 'planet',
        'source-layer': 'waterway',
        type: 'line',
        paint: { 'line-color': water, 'line-width': 1.4 },
      },
      {
        id: 'streets',
        source: 'planet',
        'source-layer': 'transportation',
        type: 'line',
        paint: {
          'line-color': line,
          'line-opacity': 0.68,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.18, 11, 0.68, 16, 2.3],
        },
      },
      {
        id: 'roads',
        source: 'planet',
        'source-layer': 'transportation',
        type: 'line',
        filter: ['in', 'class', 'motorway', 'primary', 'trunk'],
        paint: {
          'line-color': dark ? '#4a6170' : '#c0b5a2',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.55, 11, 1.4, 16, 3],
        },
      },
      {
        id: 'boundary',
        source: 'planet',
        'source-layer': 'boundary',
        type: 'line',
        paint: { 'line-dasharray': [4, 3], 'line-color': line, 'line-width': 1.3 },
      },
      {
        id: 'city',
        source: 'planet',
        'source-layer': 'place',
        type: 'symbol',
        filter: ['in', 'class', 'city', 'town', 'village', 'suburb'],
        layout: {
          'text-field': ['coalesce', ['get', 'name:zh-Hans'], ['get', 'name:en'], ['get', 'name']],
          'text-size': 12,
          'text-font': ['Noto Sans Regular'],
          'text-padding': 16,
        },
        paint: {
          'text-color': dark ? '#a5bed0' : '#496883',
          'text-halo-width': 1,
          'text-halo-color': dark ? '#062036' : '#f6fafc',
        },
      },
    ],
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
      return { center: fit.center, zoom: fit.zoom, pitch: solid ? 48 : 0, bearing: solid ? -18 : 0 };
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
const outlines = new WeakMap<
  Pack,
  { zKey: string; lines: { ring: number[][]; z: number; code: string }[] }
>();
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
    ? Math.max(0.0001, Math.min(1000, Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]) * 245))
    : 215;
  const height = (f: Shape) => {
    const u = units.get(f.properties.code);
    return u ? elevation(u) : 0;
  };
  const getFillColor = (f: Shape): Color => {
    const unit = units.get(f.properties.code)!;
    if (p.topic) {
      const k = p.topic.clusters[unit.code] ?? '缺测';
      const fill = k === '不显著' && dark ? '#546676' : (lisaColors[k] ?? '#635d59');
      return rgb(fill, selected.size && !selected.has(unit.code) ? 66 : k === '不显著' ? 157 : 244);
    }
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
            getRadius: (_d, { data }) =>
              (data as unknown[]).length > 2000 ? 0.82 : pack.rows.length > 200 ? 2.3 : 3.5,
            radiusUnits: 'pixels',
            stroked: false,
            getLineWidth: 1.2,
            lineWidthUnits: 'pixels',
            getFillColor: (_d, { data }) =>
              (data as unknown[]).length > 2000 ? [255, 203, 83, 86] : [255, 207, 81, 215],
            getLineColor: [11, 47, 63, 220],
            updateTriggers: { getPosition: [v.units, v.height, v.solid, v.lift, pack.rows] },
          }),
        ]
      : [];
  if (!v.units) return [...network, ...dots];
  const geo = new GeoJsonLayer<Shape['properties']>({
    id: v.solid ? 'form3D' : 'form',
    data: pack.features,
    pickable: true,
    extruded: v.solid,
    filled: true,
    stroked: false,
    getElevation: (f) => height(f as Shape),
    getFillColor: (f) => getFillColor(f as Shape),
    material: { ambient: 0.88, diffuse: 0.52, shininess: 12, specularColor: [12, 18, 24] },
    transitions:
      pack.bounds || pack.rows.length > 2000 ? undefined : { getElevation: 320, getFillColor: 180 },
    updateTriggers: {
      getElevation: [v.period, v.height, v.lift, v.solid, pack.rows],
      getFillColor: [v.color, v.palette, v.grading, p.topic, dark, selected, pack.rows],
    },
  });
  const dense = pack.rows.length > 2000;
  // Keep the full outline buffer stable during selection and assistant edits.
  const cached = outlines.get(pack);
  const zKey = [v.solid, v.height, v.period, v.lift].join(':');
  const lines =
    cached?.zKey === zKey
      ? cached.lines
      : pack.features.flatMap((f) => {
          const rings =
            f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat();
          return rings.map((ring) => ({ ring, z: height(f) + lift * 0.25, code: f.properties.code }));
        });
  if (dense && cached?.lines !== lines) outlines.set(pack, { zKey, lines });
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
    outline(
      'edges',
      false,
      dense ? 0.45 : 0.9,
      dense ? [189, 222, 239, 106] : dark ? [188, 205, 210, 165] : [255, 253, 244, 225],
    ),
    ...(dense && p.group?.size && p.group.size > 12
      ? [outline('peers', true, 0.8, [246, 191, 95, 185], p.group)]
      : p.group?.size
        ? [
            outline('peers-shadow', true, 4.2, [23, 37, 68, 225], p.group),
            outline('peers', true, 2.3, [255, 255, 255, 255], p.group),
          ]
        : []),
    ...(p.thumbnail ? [] : [outline('halo', true, 4.5, [28, 55, 98, 145])]),
    ...network,
    ...dots,
    ...(p.thumbnail ? [] : [outline('focus', true, 2.3, [255, 217, 101, 255])]),
  ];
}

export function StudioMap(props: MapProps) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef(props);
  const active = useRef<{ map: GLMap; overlay: MapLibreOverlay }>();
  const updateLabelsRef = useRef<() => void>(() => {});
  const refreshLabelsRef = useRef<() => void>(() => {});
  const [live, setLive] = useState(false);
  const [credit, setCredit] = useState('');
  const [error, setError] = useState('');
  const [brush, setBrush] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; u: Unit }>();
  const [ornaments, toggleFrame] = useState(false);
  const framed = !!props.presenting || ornaments;
  const frame = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const m = active.current?.map,
      el = frame.current;
    if (!live || !m || !el) return;
    let pending = 0;
    const paint = () => {
      pending = 0;
      const width = el.clientWidth,
        height = el.clientHeight,
        ratio = window.devicePixelRatio || 1;
      if (!width || !height) return;
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      const ctx = el.getContext('2d');
      if (!ctx) return;
      ctx.scale(ratio, ratio);
      drawFrame(ctx, m, props.dark);
    };
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(paint);
    };
    m.on('moveend', schedule);
    m.on('resize', schedule);
    m.on('idle', schedule);
    document.fonts.addEventListener('loadingdone', schedule);
    updateLabelsRef.current();
    schedule();
    return () => {
      cancelAnimationFrame(pending);
      m.off('moveend', schedule).off('resize', schedule).off('idle', schedule);
      document.fonts.removeEventListener('loadingdone', schedule);
    };
  }, [live, props.dark, framed]);
  const [box, setBox] = useState<{ x: number; y: number; a: number; b: number }>();
  useEffect(() => {
    const prev = state.current;
    state.current = props;
    const ctx = active.current;
    if (!ctx) return;
    const { map, overlay } = ctx;
    if (prev.pack !== props.pack || prev.view.solid !== props.view.solid) {
      refreshLabelsRef.current();
      delete host.current!.dataset.settled;
      host.current!.dataset.featureCount = String(props.pack.features.length);
    }

    updateLabelsRef.current();
    if (map.getLayer('lakes') && (prev.dark !== props.dark || prev.view.baseMap !== props.view.baseMap)) {
      map.setPaintProperty('lakes', 'fill-color', props.dark ? '#142330' : '#cfe0e8');
      map.setLayoutProperty('lakes', 'visibility', props.view.baseMap ? 'visible' : 'none');
    }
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
      prev.topic !== props.topic ||
      prev.selected !== props.selected
    )
      overlay.setProps({ layers: createLayers(props) });
  }, [props]);
  useEffect(() => {
    const m = active.current?.map,
      target = props.camera;
    if (!m || !target || !live || [...props.maps][0] !== m) return;
    // Wait for both panes to resize before starting a synchronized flight.
    const timer = setTimeout(() => {
      const here = m.getCenter();
      if (
        Math.abs(here.lng - target.center[0]) + Math.abs(here.lat - target.center[1]) < 0.000001 &&
        Math.abs(m.getZoom() - target.zoom) < 0.001 &&
        Math.abs(m.getPitch() - target.pitch) < 0.01 &&
        Math.abs(m.getBearing() - target.bearing) < 0.01
      )
        return;
      m.flyTo({ ...target, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 790 });
    }, 100);
    return () => clearTimeout(timer);
  }, [props.camera, props.maps, live]);
  const provider = props.view.provider ?? (props.pack.bounds ? 'ofm' : 'local');
  const b = props.pack.bounds;
  const localCredit =
    !b || (b[0] > 116 && b[2] < 122 && b[1] > 34 && b[3] < 38.5)
      ? '© OpenStreetMap · DataV.GeoAtlas'
      : b[0] < -87.3 && b[2] > -88.3 && b[1] < 42.2 && b[3] > 41.4
        ? 'Natural Earth · US Census'
        : 'Natural Earth';
  useEffect(() => {
    const map = active.current?.map;
    if (!map || !live || !props.view.baseMap || provider === 'local') return;
    const ctrl = new AbortController();
    const installed: string[] = [],
      sources: string[] = [];
    let failed = false;
    const remove = () => {
      for (const l of installed) if (map.getLayer(l)) map.removeLayer(l);
      for (const k of sources) if (map.getSource(k)) map.removeSource(k);
    };
    const fallback = () => {
      if (ctrl.signal.aborted || failed) return;
      failed = true;
      setCredit('离线 · ' + localCredit);
      queueMicrotask(() => {
        if (!ctrl.signal.aborted) remove();
      });
    };
    const onError = (e: { sourceId?: string }) => {
      if (e.sourceId && sources.includes(e.sourceId)) fallback();
    };
    map.on('error', onError);
    async function attach() {
      if (!map) return;
      const style: StyleSpecification =
        provider === 'ofm'
          ? openMap(props.dark)
          : await loadBasemap(
              provider === 'protomaps' ? 'protomaps-' + (props.dark ? 'dark' : 'light') : provider,
              { apiBase: '/api', protomapsKey: import.meta.env.VITE_PROTOMAPS_API_KEY || '' },
              ctrl.signal,
            );
      if (ctrl.signal.aborted) return;
      if (style.glyphs) map.setGlyphs(style.glyphs);
      if (typeof style.sprite === 'string') map.setSprite(style.sprite);
      for (const [key, src] of Object.entries(style.sources)) {
        sources.push(key);
        map.addSource(key, src);
      }
      for (const layer of style.layers) {
        // Atlas names and their collision boxes are drawn by a single label system.
        if (layer.type === 'symbol' && (!props.view.labels || props.presenting)) continue;
        if (layer.type === 'symbol')
          layer.layout = { ...layer.layout, 'text-padding': 16, 'symbol-avoid-edges': true };
        map.addLayer({ ...layer, id: 'global-' + layer.id });
        installed.unshift('global-' + layer.id);
      }
      setCredit(
        provider === 'ofm'
          ? 'OpenFreeMap · OpenMapTiles · © OpenStreetMap'
          : provider === 'protomaps'
            ? '© OpenStreetMap · Protomaps'
            : '© 天地图',
      );
    }
    void attach().catch(fallback);
    return () => {
      ctrl.abort();
      map.off('error', onError);
      if (active.current) remove();
    };
  }, [provider, live, props.dark, props.view.baseMap, props.view.labels, props.presenting, localCredit]);
  useEffect(() => {
    const c = active.current;
    if (props.presenting) return;
    // Only one synchronized map should drive the camera animation.
    if (c && c.map === [...state.current.maps][0])
      c.map.easeTo({ pitch: props.view.solid ? 47 : 0, bearing: props.view.solid ? -13 : 0, duration: 350 });
  }, [props.view.solid, props.presenting]);
  useEffect(() => {
    const el = host.current!,
      p = state.current;
    let map: GLMap;
    try {
      map = new GLMap({
        container: el,
        style: basemap(p.dark, p.pack.bounds),
        attributionControl: false,
        center: [119.1, 36.51],
        zoom: 7,
        minZoom: p.pack.bounds ? 1 : 6.2,
        maxZoom: 20,
        maxPitch: 65,
        canvasContextAttributes: { antialias: true, preserveDrawingBuffer: !!p.presenting },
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
        : (p.camera ?? camera(map, p.view.solid, p.pack.bounds)),
    );
    p.maps.add(map);
    if (!p.presenting) map.addControl(new ScaleControl({ maxWidth: 93, unit: 'metric' }), 'bottom-right');
    const lighting = new LightingEffect({
      ambient: new AmbientLight({ intensity: 0.64 }),
      primary: new DirectionalLight({ intensity: 0.86, direction: [-1, -2, -3] }),
      secondary: new DirectionalLight({ intensity: 0.34, direction: [2, 1, -1] }),
    });
    const overlay = new MapLibreOverlay({
      interleaved: true,
      layers: [],
      effects: [lighting],
      onError: (e) => setError(e.message),
    });
    let localLabels: [string, number, number, string][] = [];
    let markers: Marker[] = [];
    let places: typeof labels = [];
    const ac = new AbortController();
    const refreshLabels = () => {
      markers.forEach((m) => m.remove());
      if (p.thumbnail) return;
      const pack = state.current.pack;
      localLabels = pack.bounds
        ? pack.rows.slice(0, 500).map((u) => [u.name, u.anchor[0], u.anchor[1], ''])
        : [];
      const lake: typeof labels =
        pack.bounds &&
        pack.bounds[0] < -87.3 &&
        pack.bounds[2] > -88.3 &&
        pack.bounds[1] < 42.2 &&
        pack.bounds[3] > 41.4
          ? [['Lake Michigan', state.current.view.solid ? -87.51 : -87.589, 41.96, 'sea']]
          : [];
      markers = [...localLabels, ...lake, ...(pack.bounds ? places : labels)].map(([name, lon, lat, cls]) => {
        const element = document.createElement('div');
        const text = document.createElement('span');
        text.textContent =
          name === name.toUpperCase() ? name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : name;
        element.appendChild(text);
        element.className = 'geo-label ' + cls;
        return new Marker({ element }).setLngLat([lon, lat]).addTo(map);
      });
    };
    refreshLabels();
    refreshLabelsRef.current = refreshLabels;
    let labelModel = elevationModel(p),
      labelView = p.view,
      labelPack = p.pack;
    const updateLabels = () => {
      const latest = state.current;
      if (labelView !== latest.view || labelPack !== latest.pack) {
        labelView = latest.view;
        labelPack = latest.pack;
        labelModel = elevationModel(latest);
      }
      const elevation = labelModel;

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
      const sparse = latest.pack.bounds && latest.pack.rows.length > 25 && map.getZoom() < 10.8;
      const focusIndex = latest.pack.rows.findIndex((r) => r.code === latest.focus.code);
      const order = markers.map((_, i) => i);
      if (latest.topic && localLabels.length)
        order.sort((i, j) => {
          const rank = (k: number) => {
            if (k >= localLabels.length) return markers[k].getElement().matches('.sea') ? 0 : 2;
            const cluster = latest.topic!.clusters[latest.pack.rows[k].code];
            return cluster === 'HH' ? 0 : /^(HL|LL|LH)$/.test(cluster) ? 1 : 3;
          };
          return rank(i) - rank(j);
        });
      if (focusIndex >= 0 && focusIndex < localLabels.length)
        order.unshift(...order.splice(order.indexOf(focusIndex), 1));
      for (const i of order) {
        const marker = markers[i],
          element = marker.getElement();
        const point = map.project(marker.getLngLat());
        const local = i < localLabels.length ? latest.pack.rows[i] : undefined;
        const anchor = marker.getLngLat();
        let altitude = local ? elevation(local) : 0;
        if (
          !local &&
          !latest.pack.bounds &&
          latest.pack.rows.length < 2000 &&
          !element.matches('.city,.sea')
        ) {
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
        const radius = Math.max(32, ((element.firstElementChild as HTMLElement)?.offsetWidth || 0) / 2 + 10);
        const visible =
          !(
            x + radius > el.clientWidth - (latest.presenting ? 72 : 50) &&
            Math.abs(y - el.clientHeight / 2) < 94
          ) &&
          (!frame.current ||
            (x > radius + 25 &&
              x < el.clientWidth - radius - 25 &&
              y > 44 &&
              y < el.clientHeight - 46 &&
              !(y > el.clientHeight - 156 && x < 415) &&
              !(y > el.clientHeight - 88 && x > el.clientWidth - 175) &&
              !(y < 94 && x < 200))) &&
          x > radius &&
          x < el.clientWidth - radius &&
          y > 14 &&
          y < el.clientHeight - (x > el.clientWidth - 140 ? 65 : 33) &&
          (!sparse ||
            !local ||
            local.code === latest.focus.code ||
            (latest.topic && /^(HH|LL|HL|LH)$/.test(latest.topic.clusters[local.code])) ||
            (!latest.topic && i % 10 === 0)) &&
          (i < localLabels.length ||
            (latest.view.baseMap &&
              (!latest.pack.bounds ||
                latest.presenting ||
                element.matches('.sea') ||
                latest.view.provider === 'local'))) &&
          !occupied.some(([a, b, w]) => Math.abs(a - x) < radius + w && Math.abs(b - y) < 31);
        const cluster = local && latest.topic?.clusters[local.code];
        element.classList.toggle('atlas-hot', cluster === 'HH' || cluster === 'LL');
        element.style.visibility = visible ? 'visible' : 'hidden';
        const text = element.firstElementChild as HTMLElement | null;
        if (text) text.style.transform = 'translate(' + dx + 'px,' + (dy - 2) + 'px)';
        if (visible) occupied.push([x, y, radius]);
      }
    };
    document.fonts.addEventListener('loadingdone', updateLabels, { signal: ac.signal });
    updateLabelsRef.current = updateLabels;
    if (!p.thumbnail && p.pack.bounds)
      void fetch('/atlas/places.json', { signal: ac.signal })
        .then((r) => r.json())
        .then((all: [string, number, number, number][]) => {
          const [x, y, X, Y] = p.pack.bounds!;
          if (ac.signal.aborted) return;
          places = all
            .filter(
              ([, lng, lat]) =>
                lng >= x - (X - x) &&
                lng <= X + (X - x) &&
                lat >= y - (Y - y) &&
                lat <= Y + (Y - y) &&
                !(lng > x && lng < X && lat > y && lat < Y),
            )
            .sort((a, b) => a[3] - b[3])
            .slice(0, 24)
            .map(([name, lng, lat]) => [name, lng, lat, 'city']);
          refreshLabels();
          updateLabels();
        })
        .catch(() => {});

    map.on('move', (e) => {
      updateLabels();
      if ('synced' in e || 'resizing' in e) return;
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
      map.on('idle', () => {
        el.dataset.settled = state.current.pack.version;
        el.dataset.rendered = 'true';
        el.dataset.featureCount = String(state.current.pack.features.length);
      });
      active.current = { map, overlay };
      setLive(true);
      const latest = state.current;
      if (!latest.camera && latest.view.solid !== p.view.solid)
        map.jumpTo(camera(map, latest.view.solid, latest.pack.bounds));
      for (const [key, [field, light, dark]] of Object.entries(shades)) {
        if (!map.getLayer(key)) continue;
        map.setPaintProperty(key, field, latest.dark ? dark : light);
        if (key !== 'land' && key !== 'sea')
          map.setLayoutProperty(key, 'visibility', latest.view.baseMap ? 'visible' : 'none');
      }
      overlay.setProps({ layers: createLayers(latest) });
      updateLabels();
      const pick = (x: number, y: number) => {
        const f = overlay.pickObject({ x, y, layerIds: ['form', 'form3D'], radius: 2 })?.object;
        return state.current.pack.rows.find((u) => u.code === f?.properties?.code);
      };
      if (state.current.presenting && state.current.camera && state.current.maps.size === 1)
        map.jumpTo(state.current.camera);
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
      map.on('movestart', () => {
        delete el.dataset.settled;
        setTip(undefined);
      });
    });
    const resize = new ResizeObserver(() => {
      map.resize({ resizing: true });
      updateLabels();
      if (!state.current.camera) map.jumpTo(camera(map, state.current.view.solid, state.current.pack.bounds));
    });
    resize.observe(el);
    return () => {
      ac.abort();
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
    <div className={'rs-map' + (framed ? ' atlas-bordered' : '') + (props.view.labels ? '' : ' no-labels')}>
      <div ref={host} className="rs-gl" />
      {framed && !props.thumbnail && <canvas className="atlas-frame" ref={frame} aria-hidden="true" />}
      {props.view.baseMap && (
        <div className="rs-credit">{provider === 'local' ? localCredit : credit || localCredit}</div>
      )}
      {props.label && <div className="rs-map-label">{props.label}</div>}
      {error && <div role="alert">{error}</div>}
      {tip && !brush && (
        <div className="rs-tooltip" style={{ left: tip.x, top: tip.y }}>
          {[tip.u.county, tip.u.name].filter(Boolean).join(' · ')}
          <br />
          {props.topic && <b>LISA · {props.topic.clusters[tip.u.code] ?? '缺测'} </b>}
          {fieldInfo(props.view.color, props.schema)[0]}{' '}
          <b>{signed(tip.u[props.view.color], props.view.color, props.schema)}</b>{' '}
          {Number.isFinite(tip.u[props.view.color]) ? fieldInfo(props.view.color, props.schema)[1] : ''}
        </div>
      )}
      <div className="rs-tools">
        {!props.presenting && (
          <button title="图廓与经纬刻度" aria-pressed={ornaments} onClick={() => toggleFrame(!ornaments)}>
            <Frame />
          </button>
        )}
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
        <button
          hidden={props.presenting}
          title="框选单元代表点"
          className={brush ? 'on' : ''}
          onClick={() => setBrush(!brush)}
        >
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
