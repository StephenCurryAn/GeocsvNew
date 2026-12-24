const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const {
  validateGraph,
  executeGraph,
  changedNodes,
  invalidate,
} = require('../src/modules/research/flowEngine');
const source = { id: 'source', kind: 'source', x: 0, y: 0, params: {} };
const filter = {
  id: 'filter',
  kind: 'filter',
  x: 1,
  y: 0,
  parent: 'source',
  params: { field: 'road', op: 'gt', value: 1 },
};
const pivot = {
  id: 'pivot',
  kind: 'pivot',
  x: 2,
  y: 0,
  parent: 'filter',
  params: { row: 'base', col: 'edge', metric: 'shareChange', k: 3, stat: 'mean' },
};
const diagnosis = { id: 'diagnosis', kind: 'diagnosis', x: 3, y: 0, parent: 'pivot', params: { min: 2 } };
const graph = validateGraph({ nodes: [source, filter, pivot, diagnosis] });
const rows = [1, 2, 3].map((i) => ({
  code: String(i),
  base: i,
  edge: i,
  road: i,
  junction: i,
  distance: i,
  shareChange: i,
}));
test('strict graph validation rejects invalid ids, cycles and types', () => {
  for (const bad of [
    [{ ...source, id: 'constructor' }],
    [source, { ...filter, parent: 'filter' }],
    [source, { ...pivot, parent: 'source', params: { ...pivot.params, row: 'unknownField' } }],
    [source, { ...diagnosis, parent: 'source' }],
    [source, { ...filter, params: { ...filter.params, extra: true } }],
  ])
    assert.throws(() => validateGraph({ nodes: bad }));
});
test('execution reuse and invalidation follow dependencies', () => {
  const all = executeGraph(graph, {}, rows, 'all', 'all');
  assert.deepEqual(all.executed, ['source', 'filter', 'pivot', 'diagnosis']);
  assert.equal(all.outputs.filter.count, 2);
  assert.equal(all.outputs.pivot.count, 2);
  const next = validateGraph({
    nodes: [source, { ...filter, params: { ...filter.params, value: 2 } }, pivot, diagnosis],
  });
  const dirty = invalidate(next, all.outputs, changedNodes(graph, next));
  assert.deepEqual(Object.keys(dirty), ['source']);
  const step = executeGraph(next, dirty, rows, 'filter', 'step');
  assert.deepEqual(step.executed, ['filter']);
  assert.equal(step.outputs.filter.count, 1);
  assert.throws(() => executeGraph(next, dirty, rows, 'pivot', 'step'));
  const rest = executeGraph(next, step.outputs, rows, 'all', 'all');
  assert.deepEqual(rest.executed, ['pivot', 'diagnosis']);
  assert.equal(rest.outputs.diagnosis.flags.length, 1);
  assert.equal(rest.outputs.source.id, all.outputs.source.id);
});
test('layout changes preserve artifacts and step invalidates descendants', () => {
  const all = executeGraph(graph, {}, rows, 'all', 'all');
  const next = validateGraph({ nodes: graph.nodes.map((n) => ({ ...n, x: n.x + 20 })) });
  assert.deepEqual(changedNodes(graph, next), []);
  const step = executeGraph(next, all.outputs, rows, 'filter', 'step');
  assert.deepEqual(Object.keys(step.outputs).sort(), ['filter', 'source']);
  assert.notEqual(step.outputs.filter.id, all.outputs.filter.id);
});

test('single-dimension, manual thresholds and ungrouped aggregates use valid records only', () => {
  const input = [-3, 0, 1, 1, 6, null].map((shareChange, i) => ({ code: String(i), shareChange }));
  const calculate = (patch = {}) => {
    const p = {
      ...pivot,
      parent: 'source',
      params: {
        ...pivot.params,
        row: 'shareChange',
        col: '__all',
        rowBins: { method: 'manual', zero: true, cuts: [1] },
        k: 5,
        stat: 'sum',
        ...patch,
      },
    };
    return executeGraph(validateGraph({ nodes: [source, p] }), {}, input, 'all', 'all').outputs.pivot.cells;
  };
  const bins = calculate();
  assert.equal(bins.find((b) => b.id === '1-1').value, -1);
  assert.equal(bins.find((b) => b.id === '0-1').value, 0);
  for (const [stat, value] of Object.entries({ sum: 5, count: 5, min: -3, max: 6, mean: 1, median: 1 })) {
    const all = calculate({ row: '__all', stat });
    assert.equal(all[0].value, value);
    assert.equal(all[0].codes.length, 5);
  }
  for (const k of [1, 11, 3.1]) assert.throws(() => calculate({ k }));
  for (const cuts of [[], [2, 2], [3, 2], [Infinity]])
    assert.throws(() => calculate({ rowBins: { method: 'manual', cuts } }));
});
test('quantiles merge repeated thresholds, equal intervals retain empty bins and manual limits stay precise', () => {
  const { groupAxis } = require('../src/modules/research/shared/grouping');
  assert.deepEqual(groupAxis([7, 7, 7], 'extra_x', 10).cuts, []);
  const equal = groupAxis([0, 10], 'extra_x', 5, { method: 'equal' });
  assert.deepEqual(equal.cuts, [2, 4, 6, 8]);
  assert.equal(equal.idx(2), 1);
  assert.equal(equal.idx(2.001), 2);
  const precise = groupAxis([18.36113, 18.36485], 'base', 4, { method: 'manual', cuts: [18.36113] });
  assert.equal(precise.idx(18.36485), 2);
});
