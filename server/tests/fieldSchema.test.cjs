const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { schemaForColumns, validSchema, fieldValue } = require('../src/modules/research/fieldSchema');
const { validateGraph, executeGraph } = require('../src/modules/research/flowEngine');
const { dynamicIntent, validIntent } = require('../src/modules/research/copilotIntent');
const fields = schemaForColumns(
  ['征地面积', '批次', '用途'],
  [
    { 征地面积: '2', 批次: '第一批', 用途: '建设' },
    { 征地面积: '5', 批次: '第二批', 用途: '农业' },
  ],
);
const [area, batch, use] = fields;
const graph = {
  nodes: [
    { id: 'source', kind: 'source', x: 0, y: 0, params: {} },
    {
      id: 'filter',
      kind: 'filter',
      x: 1,
      y: 0,
      parent: 'source',
      params: { field: use.key, op: 'eq', value: '建设' },
    },
    {
      id: 'pivot',
      kind: 'pivot',
      x: 2,
      y: 0,
      parent: 'filter',
      params: { row: batch.key, col: use.key, metric: area.key, k: 3, stat: 'mean' },
    },
    { id: 'check', kind: 'diagnosis', x: 3, y: 0, parent: 'pivot', params: { min: 3 } },
  ],
};
test('schema identifies numeric and categorical columns with stable keys', () => {
  assert.deepEqual(
    fields.map((f) => f.type),
    ['number', 'category', 'category'],
  );
  assert.ok(validSchema(fields));
  assert.equal(validSchema([...fields, area]), false);
  assert.equal(fieldValue('', 'number'), null);
  assert.equal(fieldValue('-1', 'number'), -1);
});
test('dynamic fields are validated against the bound schema and computed', () => {
  const g = validateGraph(graph, fields);
  const rows = [
    { code: 'a', [area.key]: 2, [batch.key]: '第一批', [use.key]: '建设' },
    { code: 'b', [area.key]: 5, [batch.key]: '第二批', [use.key]: '农业' },
  ];
  const r = executeGraph(g, {}, rows, 'all', 'all');
  assert.deepEqual(r.outputs.filter.codes, ['a']);
  assert.equal(r.outputs.pivot.cells[0].value, 2);
  assert.throws(() => validateGraph(graph, []));
  assert.throws(() =>
    validateGraph(
      {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === 'pivot' ? { ...n, params: { ...n.params, metric: use.key } } : n,
        ),
      },
      fields,
    ),
  );
});
test('dynamic questions resolve only bound fields', () => {
  const intent = dynamicIntent('筛选征地面积高于 3', fields);
  assert.equal(intent.filter.field, area.key);
  assert.equal(intent.filter.value, 3);
  assert.ok(validIntent(intent, fields));
  assert.equal(validIntent(intent, []), false);
  assert.equal(dynamicIntent('用途等于建设', fields).filter.value, '建设');
});

test('builtin and extra fields coexist in a mixed schema', () => {
  const mixed = schemaForColumns(
    ['base', 'edge', 'road', 'junction', 'distance', 'shareChange', '用途'],
    [{ base: '0', edge: '1', road: '2', junction: '3', distance: '4', shareChange: '-1', 用途: '工业' }],
  );
  assert.ok(validSchema(mixed));
  assert.equal(mixed[0].key, 'base');
  assert.equal(mixed[6].type, 'category');
  const g = {
    nodes: [
      { id: 'src', kind: 'source', x: 0, y: 0, params: {} },
      {
        id: 'p',
        kind: 'pivot',
        parent: 'src',
        x: 1,
        y: 0,
        params: { row: 'base', col: 'edge', metric: 'shareChange', k: 3, stat: 'mean' },
      },
    ],
  };
  assert.ok(validateGraph(g, mixed));
  const r = executeGraph(
    g,
    {},
    [
      { code: 'a', base: 0, edge: 1, shareChange: -1 },
      { code: 'b', base: 2, edge: 3, shareChange: null },
    ],
    'all',
    'all',
  );
  assert.equal(r.outputs.p.cells.length, 1);
  assert.equal(r.outputs.p.cells[0].id, '0-1');
});
