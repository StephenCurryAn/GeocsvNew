import type { Map as GLMap } from 'maplibre-gl';

export type Rect = { x: number; y: number; w: number; h: number };
export function overlaps(a: Rect, b: Rect, gap = 3) {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}
export function selectLabels<T extends Rect>(items: T[], bounds: Rect, occupied: Rect[] = []) {
  const used = [...occupied],
    result: T[] = [];
  for (const item of items) {
    if (
      item.x < bounds.x ||
      item.y < bounds.y ||
      item.x + item.w > bounds.x + bounds.w ||
      item.y + item.h > bounds.y + bounds.h ||
      used.some((b) => overlaps(item, b))
    )
      continue;
    used.push(item);
    result.push(item);
  }
  return result;
}
export function distanceMeters(a: { lng: number; lat: number }, b: { lng: number; lat: number }) {
  const rad = Math.PI / 180,
    dlat = (b.lat - a.lat) * rad,
    dlng = (b.lng - a.lng) * rad;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dlng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}
export function coordinateLabel(value: number, longitude: boolean, step: number) {
  if (longitude) value = ((((value + 180) % 360) + 360) % 360) - 180;
  const v = Math.abs(value),
    degrees = Math.floor(v + 1e-8);
  const minutes = Math.round((v - degrees) * 60 * 100) / 100;
  const hemi = longitude ? (value < 0 ? 'W' : 'E') : value < 0 ? 'S' : 'N';
  if (step >= 1) return degrees + '°' + hemi;
  if (minutes >= 60) return degrees + 1 + '°' + hemi;
  return (
    degrees +
    '°' +
    (step >= 1 / 60 ? Math.round(minutes).toString().padStart(2, '0') : minutes.toFixed(2).padStart(5, '0')) +
    '′' +
    hemi
  );
}
const steps = [
  1 / 3600,
  2 / 3600,
  5 / 3600,
  10 / 3600,
  15 / 3600,
  30 / 3600,
  1 / 60,
  2 / 60,
  5 / 60,
  10 / 60,
  15 / 60,
  30 / 60,
  1,
  2,
  5,
  10,
  15,
  30,
  45,
  90,
];
export function tickStep(span: number, count: number) {
  return steps.find((s) => s >= Math.abs(span) / Math.max(1, count)) ?? 90;
}
type Point = [number, number];
type Tick = { pos: number; value: number; label: string };
// Locate actual meridian / parallel crossings on the projected edge. Sampling
// and bisection also work with a rotated or pitched camera.
export function edgeTicks(
  map: GLMap,
  start: Point,
  end: Point,
  longitude: boolean,
  count: number,
  scale = 1,
): Tick[] {
  const origin = map.unproject([start[0] * scale, start[1] * scale]).lng;
  const at = (t: number) => {
    const p = map.unproject([
      (start[0] + (end[0] - start[0]) * t) * scale,
      (start[1] + (end[1] - start[1]) * t) * scale,
    ]);
    return longitude ? p.lng + 360 * Math.round((origin - p.lng) / 360) : p.lat;
  };
  const samples = Array.from({ length: 33 }, (_, i) => at(i / 32));
  const finite = samples.filter(Number.isFinite);
  if (finite.length < 2) return [];
  const min = Math.min(...finite),
    max = Math.max(...finite),
    step = tickStep(max - min, count);
  if (!Number.isFinite(step) || max === min) return [];
  const out: Tick[] = [];
  for (let v = Math.ceil((min + 1e-10) / step) * step; v < max && out.length < 16; v += step) {
    for (let i = 0; i < 32; i++) {
      if (
        !Number.isFinite(samples[i]) ||
        !Number.isFinite(samples[i + 1]) ||
        (samples[i] - v) * (samples[i + 1] - v) > 0
      )
        continue;
      let lo = i / 32,
        hi = (i + 1) / 32,
        a = samples[i];
      for (let k = 0; k < 18; k++) {
        const mid = (lo + hi) / 2,
          b = at(mid);
        if (!Number.isFinite(b)) break;
        if ((a - v) * (b - v) <= 0) hi = mid;
        else {
          lo = mid;
          a = b;
        }
      }
      out.push({ pos: (lo + hi) / 2, value: v, label: coordinateLabel(v, longitude, step) });
      break;
    }
  }
  return out.sort((a, b) => a.pos - b.pos);
}
// Select the coordinate that changes most along an edge. This keeps the
// marginal labels useful when the map is rotated through 90 degrees.
export function edgeAxis(map: GLMap, start: Point, end: Point, scale = 1) {
  const a = map.unproject([start[0] * scale, start[1] * scale]);
  const b = map.unproject([end[0] * scale, end[1] * scale]);
  const lon = Math.abs(((b.lng - a.lng + 540) % 360) - 180) * Math.cos(((a.lat + b.lat) * Math.PI) / 360);
  return lon >= Math.abs(b.lat - a.lat);
}
export function frameFont(el: Element, key: string, fallback: string) {
  return typeof getComputedStyle === 'function'
    ? getComputedStyle(el).getPropertyValue(key).trim() || fallback
    : fallback;
}
function niceLength(max: number) {
  if (!(max > 0) || !Number.isFinite(max)) return 0;
  const power = 10 ** Math.floor(Math.log10(max));
  return ([5, 2, 1, 0.5].find((n) => n * power <= max) ?? 0.5) * power;
}
export function hasGraticule(pitch: number) {
  return Number.isFinite(pitch) && pitch === 0;
}

// Exported sheets use geographic ticks only for a plan view.
export function drawFrame(ctx: CanvasRenderingContext2D, map: GLMap, dark: boolean, scale = 1): void {
  const el = map.getContainer(),
    w = el.clientWidth / scale,
    h = el.clientHeight / scale;
  if (w < 100 || h < 100) return;
  const paper = dark ? '#121a24' : '#f6f4ee',
    ink = dark ? '#eae6df' : '#283442',
    rule = dark ? '#718293' : '#847e72';
  ctx.save();
  ctx.scale(scale, scale);
  ctx.strokeStyle = rule;
  ctx.lineWidth = 0.8;
  if (!hasGraticule(map.getPitch())) {
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    drawFurniture(ctx, map, dark, scale, 0);
    ctx.restore();
    return;
  }
  const margin = 24;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, margin);
  ctx.fillRect(0, h - margin, w, margin);
  ctx.fillRect(0, margin, margin, h - 2 * margin);
  ctx.fillRect(w - margin, margin, margin, h - 2 * margin);
  ctx.strokeRect(margin - 0.5, margin - 0.5, w - 2 * margin + 1, h - 2 * margin + 1);
  ctx.fillStyle = ink;
  ctx.font = '10px ' + frameFont(el, '--font-carto-mono', 'Consolas, monospace');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const n = Math.max(1, Math.floor((w - 2 * margin) / 88));
  const m = Math.max(1, Math.floor((h - 2 * margin) / 85));
  for (const side of [0, 1]) {
    const y = side ? h - margin : margin;
    const start: Point = [margin, y],
      end: Point = [w - margin, y];
    const ticks = edgeTicks(map, start, end, edgeAxis(map, start, end, scale), n, scale);
    let last = -Infinity;
    for (const t of ticks) {
      const x = margin + (w - 2 * margin) * t.pos,
        tw = ctx.measureText(t.label).width;
      if (x - tw / 2 < margin || x + tw / 2 > w - margin || x - tw / 2 < last + 5) continue;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + (side ? 4 : -4));
      ctx.stroke();
      ctx.fillText(t.label, x, side ? h - 10 : 10);
      last = x + tw / 2;
    }
  }
  for (const side of [0, 1]) {
    const x = side ? w - margin : margin;
    const start: Point = [x, margin],
      end: Point = [x, h - margin];
    const ticks = edgeTicks(map, start, end, edgeAxis(map, start, end, scale), m, scale);
    let last = -Infinity;
    for (const t of ticks) {
      const y = margin + (h - 2 * margin) * t.pos,
        tw = ctx.measureText(t.label).width;
      if (y - tw / 2 < margin || y + tw / 2 > h - margin || y - tw / 2 < last + 5) continue;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (side ? 4 : -4), y);
      ctx.stroke();
      ctx.save();
      ctx.translate(side ? w - 10 : 10, y);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(t.label, 0, 0);
      ctx.restore();
      last = y + tw / 2;
    }
  }
  drawFurniture(ctx, map, dark, scale, margin);
  ctx.restore();
}

export function drawFurniture(
  ctx: CanvasRenderingContext2D,
  map: GLMap,
  dark: boolean,
  scale = 1,
  margin = 0,
  bottomInset = 0,
) {
  const el = map.getContainer(),
    w = el.clientWidth / scale,
    h = el.clientHeight / scale;
  const paper = dark ? '#121a24' : '#f6f4ee',
    ink = dark ? '#eae6df' : '#283442';
  ctx.save();
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.8;
  ctx.font = '10px ' + frameFont(el, '--font-carto-mono', 'Consolas, monospace');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = (text: string, x: number, y: number) => {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = paper;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
    ctx.restore();
  };
  // Scale measured at the lower edge of the current view, including pitch.
  if (w > 240 && h > 150) {
    const x = w - margin - 115,
      y = h - margin - 17 - bottomInset;
    const start = map.unproject([x * scale, y * scale]),
      end = map.unproject([(x + 70) * scale, y * scale]);
    const meters = niceLength(distanceMeters(start, end));
    if (meters > 0) {
      let lo = 0,
        hi = 75;
      for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2;
        if (distanceMeters(start, map.unproject([(x + mid) * scale, y * scale])) < meters) lo = mid;
        else hi = mid;
      }
      const len = (lo + hi) / 2;
      ctx.fillStyle = paper;
      ctx.fillRect(x - 1, y - 1, len + 2, 7);
      for (let k = 0; k < 4; k++) {
        ctx.fillStyle = k % 2 ? paper : ink;
        ctx.fillRect(x + (k * len) / 4, y, len / 4, 5);
      }
      ctx.strokeRect(x, y, len, 5);
      label(meters >= 1000 ? meters / 1000 + ' km' : meters + ' m', x + len / 2, y - 8);
    }
    const cx = w - margin - 16,
      cy = h - margin - 23 - bottomInset;
    const center = map.unproject([cx * scale, cy * scale]);
    const north = map.project([center.lng, Math.min(85, center.lat + 0.002)]);
    const angle = Math.atan2(north.x / scale - cx, cy - north.y / scale);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.strokeStyle = paper;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(4, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-4, 7);
    ctx.closePath();
    ctx.stroke();
    ctx.lineWidth = 0.8;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(4, 7);
    ctx.lineTo(0, 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = paper;
    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(-4, 7);
    ctx.lineTo(0, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    label('N', cx, cy - 17);
  }
  ctx.restore();
}
