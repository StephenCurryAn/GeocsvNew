const test = require('node:test');
const assert = require('node:assert/strict');
const { groupAxis, validBins } = require('../src/modules/research/shared/grouping.ts');

function sse(xs, cuts) {
  const groups = Array.from({ length: cuts.length + 1 }, () => []);
  for (const x of xs) groups[cuts.filter((c) => x > c).length].push(x);
  return groups.reduce((sum, g) => {
    if (!g.length) return sum;
    const mean = g.reduce((a, b) => a + b, 0) / g.length;
    return sum + g.reduce((a, b) => a + (b - mean) ** 2, 0);
  }, 0);
}
function best(xs, k) {
  const unique = [...new Set(xs)].sort((a, b) => a - b);
  let min = Infinity;
  function visit(start, cuts) {
    if (cuts.length === Math.min(k, unique.length) - 1) {
      min = Math.min(min, sse(xs, cuts));
      return;
    }
    for (let i = start; i < unique.length - 1; i++) visit(i + 1, [...cuts, unique[i]]);
  }
  visit(0, []);
  return min;
}
test('Fisher–Jenks minimizes weighted within-class variance on small samples', () => {
  let seed = 91;
  for (let i = 0; i < 120; i++) {
    const xs = Array.from({ length: 12 }, () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed % 27) - 13;
    });
    const k = 2 + (i % 4);
    const { cuts } = groupAxis(xs, 'value', k, { method: 'jenks', zero: false });
    assert.ok(Math.abs(sse(xs, cuts) - best(xs, k)) < 1e-7, JSON.stringify({ xs, k, cuts }));
  }
});
test('advanced methods validate and keep tied or missing values together', () => {
  for (const method of ['jenks', 'stddev', 'headtail']) {
    assert.ok(validBins({ method, zero: true }));
    const axis = groupAxis([0, 0, 1, 1, 2, 5, 30, 100, null, NaN], 'value', 5, { method, zero: true });
    assert.equal(axis.idx(0), 0);
    assert.equal(axis.counts.get(-1), 2);
    assert.equal(axis.idx(1), axis.idx(1));
    assert.ok(axis.cuts.every((v, i) => Number.isFinite(v) && (!i || v > axis.cuts[i - 1])));
    assert.ok(axis.cuts.length <= 4);
    assert.deepEqual(groupAxis([2, 2, 2], 'value', 5, { method }).cuts, []);
    assert.deepEqual(groupAxis([], 'value', 5, { method }).cuts, []);
  }
  assert.equal(validBins({ method: 'constructor' }), false);
  assert.equal(validBins({ method: 'manual', cuts: [1, 1] }), false);
  assert.equal(validBins({ method: 'jenks', cuts: [1] }), false);
});
test('head/tail stops when the head is no longer a minority', () => {
  const axis = groupAxis([1, 1, 1, 1, 2, 5, 20, 100], 'value', 5, { method: 'headtail' });
  assert.ok(axis.cuts.length >= 2);
  assert.equal(axis.idx(axis.cuts[0]), 1);
});
test('legacy default, equal and manual cut boundaries are preserved', () => {
  const xs = [0, 1, 2, 3, 4];
  assert.deepEqual(groupAxis(xs, 'value', 2, { zero: false }).cuts, [2]);
  assert.deepEqual(groupAxis(xs, 'value', 2, { method: 'equal', zero: false }).cuts, [2]);
  const manual = groupAxis(xs, 'value', 2, { method: 'manual', cuts: [1, 3] });
  assert.equal(manual.idx(1), 1);
  assert.equal(manual.idx(3), 2);
  assert.equal(manual.idx(4), 3);
});
