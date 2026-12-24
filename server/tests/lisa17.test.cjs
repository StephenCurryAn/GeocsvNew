const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('../src/modules/research/lisa');
const { validateGraph, executeGraph } = require('../src/modules/research/flowEngine');
const row = (p, i) => ({ id: String(i), p, quadrant: 'HH', neighbor_count: 3 });
test('BH excludes islands, adjusts ranks monotonically, includes ties, keeps original order', () => {
  const rows = [0.04, 0.001, 0.04, 0.8].map(row).concat([{ ...row(null, 4), neighbor_count: 0 }]);
  const result = classify(rows, 0.05, 'bh');
  assert.deepEqual(
    result.map((x) => x.cluster),
    ['不显著', 'HH', '不显著', '不显著', '孤岛'],
  );
  assert.equal(result[1].bh, 0.004);
  assert.equal(result[2].bh, (0.04 * 4) / 3);
  assert.equal(result[0].bh, result[2].bh);
  assert.equal(result[4].bh, null);
  assert.equal(classify(rows, 0.05, 'raw')[0].cluster, 'HH');
  assert.throws(() => classify(rows, 0.3, 'bh'));
});
test('199 permutations can pass BH if enough ranks tie, resolution is not a hard veto', () => {
  const local = Array.from({ length: 77 }, (_, i) => row(i < 8 ? 0.005 : 0.8, i));
  assert.equal(classify(local, 0.05, 'bh').filter((x) => x.cluster === 'HH').length, 8);
  local[7].p = 0.8;
  assert.equal(classify(local, 0.05, 'bh').filter((x) => x.cluster === 'HH').length, 0);
});
test('selection filter validates identifiers and intersects upstream', () => {
  const graph = {
    nodes: [
      { id: 's', kind: 'source', params: {}, x: 0, y: 0 },
      {
        id: 'f',
        parent: 's',
        kind: 'filter',
        x: 0,
        y: 0,
        params: { codes: ['a', 'z'], field: '__selection', op: 'eq', value: 2 },
      },
    ],
  };
  const x = validateGraph(graph);
  const result = executeGraph(x, {}, [{ code: 'a' }, { code: 'b' }], 'all', 'all');
  assert.deepEqual(result.outputs.f.codes, ['a']);
  graph.nodes[1].params.codes = ['a', 'a'];
  assert.throws(() => validateGraph(graph));
});
