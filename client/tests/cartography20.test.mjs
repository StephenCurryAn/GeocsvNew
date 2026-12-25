import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coordinateLabel,
  hasGraticule,
  drawFrame,
  tickStep,
  edgeTicks,
  edgeAxis,
  distanceMeters,
  overlaps,
  selectLabels,
} from '../src/features/research/scenes/cartography.ts';

test('geographic labels carry hemisphere and fractional minutes', () => {
  assert.equal(coordinateLabel(118.5, true, 0.5), '118°30′E');
  assert.equal(coordinateLabel(-87.25, true, 0.25), '87°15′W');
  assert.equal(coordinateLabel(-36.5, false, 0.5), '36°30′S');
  assert.equal(coordinateLabel(37, false, 1), '37°N');
  assert.equal(tickStep(1, 4), 15 / 60);
});
test('screen edge crossings are located in projected coordinates', () => {
  const map = { unproject: ([x, y]) => ({ lng: 118 + x / 100, lat: 36 + y / 100 }) };
  const ticks = edgeTicks(map, [0, 0], [100, 0], true, 4);
  assert.ok(ticks.length >= 1 && ticks.length <= 4);
  for (const t of ticks) assert.ok(Math.abs(118 + t.pos - t.value) < 1e-5);
});
test('distance is metric and labels respect priority and margins', () => {
  assert.ok(Math.abs(distanceMeters({ lng: 0, lat: 0 }, { lng: 1, lat: 0 }) - 111195) < 10);
  const a = { x: 10, y: 10, w: 20, h: 10 },
    b = { x: 20, y: 10, w: 20, h: 10 },
    c = { x: 60, y: 10, w: 20, h: 10 };
  assert.ok(overlaps(a, b));
  assert.deepEqual(selectLabels([a, b, c, { x: -1, y: 0, w: 10, h: 10 }], { x: 0, y: 0, w: 100, h: 100 }), [
    a,
    c,
  ]);
  assert.deepEqual(selectLabels([a, b, c], { x: 0, y: 0, w: 100, h: 100 }, [a]), [c]);
});

test('rotated edges select the changing coordinate and longitude wraps at the date line', () => {
  const rotated = { unproject: ([x, y]) => ({ lng: 179 + y / 100, lat: 36 + x / 100 }) };
  assert.equal(edgeAxis(rotated, [0, 0], [100, 0]), false);
  assert.equal(edgeAxis(rotated, [0, 0], [0, 100]), true);
  assert.equal(coordinateLabel(181.5, true, 0.5), '178°30′W');
  const wrapped = { unproject: ([x]) => ({ lng: ((179 + x / 50 + 180) % 360) - 180, lat: 0 }) };
  const ticks = edgeTicks(wrapped, [0, 0], [100, 0], true, 4);
  assert.ok(ticks.some((t) => t.value > 180));
});

test('only a zero-pitch export draws geographic margins', () => {
  assert.equal(hasGraticule(0), true);
  assert.equal(hasGraticule(0.00001), false);
  assert.equal(hasGraticule(0.5), false);
  assert.equal(hasGraticule(47), false);
  assert.equal(hasGraticule(NaN), false);
  const draw = (pitch) => {
    const rects = [],
      labels = [];
    const ctx = new Proxy(
      {
        strokeRect: (...args) => rects.push(args),
        fillText: (...args) => labels.push(args[0]),
        measureText: (s) => ({ width: s.length * 6 }),
      },
      { get: (o, k) => (k in o ? o[k] : () => {}) },
    );
    const map = {
      getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
      getPitch: () => pitch,
      unproject: ([x, y]) => ({ lng: 118 + x / 400, lat: 36 + y / 400 }),
      project: ([lng, lat]) => ({ x: (lng - 118) * 400, y: (lat - 36) * 400 }),
    };
    drawFrame(ctx, map, false);
    return { rects, labels };
  };
  const flat = draw(0),
    tilted = draw(47);
  assert.ok(flat.labels.some((s) => s.includes('°')));
  assert.ok(tilted.labels.every((s) => !s.includes('°')));
  assert.ok(tilted.rects.some(([x, y, w, h]) => x === 0.5 && y === 0.5 && w === 799 && h === 599));
  assert.ok(tilted.labels.includes('N'));
});
