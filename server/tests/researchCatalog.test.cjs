const test = require('node:test');
const assert = require('node:assert/strict');
const { joinIndicators, csv, vector, bind, matchReport } = require('../src/modules/research/catalog');
test('preview counts unique matches, blank IDs and missing, extra or repeated codes separately', () => {
  const report = matchReport(['A', '02', 'C', 'D', 'D'], ['A', '2', 'C', 'C', '']);
  assert.equal(report.matched, 1);
  assert.equal(report.blank, 1);
  assert.deepEqual(report.missing.examples, ['02', 'D']);
  assert.deepEqual(report.extra.examples, ['2']);
  assert.deepEqual(report.repeated.examples, ['D', 'C']);
  assert.equal(report.ok, false);
  assert.equal(matchReport(['01', '02'], ['02', '01']).ok, true);
  assert.equal(matchReport(['A'], ['A', 'B']).ok, false);
});
const mapping = {
  key: 'key',
  base: 'base',
  edge: 'edge',
  junction: 'junction',
  road: 'road',
  distance: 'distance',
  shareChange: 'shareChange',
};
const names = { code: 'id', name: 'name' };
const feature = (id) => ({
  type: 'Feature',
  properties: { id, name: '示例单位' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [120, 36],
        [120, 37],
        [121, 37],
        [121, 36],
        [120, 36],
      ],
    ],
  },
});
const item = (key) => ({
  key,
  base: '0',
  edge: '1',
  junction: '2',
  road: '3',
  distance: '4',
  shareChange: '-1.25',
});
const join = (rows) => joinIndicators([feature('001')], rows, mapping, names);
test('CSV handles BOM, quotes and leading zeroes, rejects inconsistent rows', () => {
  const r = csv('\uFEFFid,name\r\n001,"甲,乙"\r\n');
  assert.deepEqual(r.rows, [{ id: '001', name: '甲,乙' }]);
  assert.throws(() => csv('a,b\n1,2,3'));
  assert.throws(() => csv('a,b\n'));
});
test('inspect GeoJSON type, fields and coordinate bounds', () => {
  const read = (features) => vector(JSON.stringify({ type: 'FeatureCollection', features }));
  assert.deepEqual(read([feature('1')]).bounds, [120, 36, 121, 37]);
  assert.equal(read([feature('1')]).kind, 'boundary');
  const line = {
    type: 'Feature',
    properties: { major: 1 },
    geometry: {
      type: 'LineString',
      coordinates: [
        [119, 36],
        [121, 37],
      ],
    },
  };
  assert.equal(read([line]).kind, 'roads');
  assert.throws(() => read([line, feature('1')]));
  line.geometry.coordinates[0][0] = 800;
  assert.throws(() => read([line]));
  assert.throws(() => read([]));
});
test('indicator join requires unique exact codes and checks missing values', () => {
  assert.equal(join([item('001')])[0].shareChange, -1.25);
  assert.equal(join([item('001')])[0].base, 0);
  assert.throws(() => join([item('1')]));
  assert.throws(() => join([item('001'), item('001')]));
  assert.throws(() => join([item('001'), item('other')]));
  for (const patch of [
    { base: '' },
    { junction: '-1' },
    { base: '120' },
    { road: 'NaN' },
    { edge: 'Infinity' },
  ])
    assert.throws(() => join([{ ...item('001'), ...patch }]));
});
test('invalid time roles are rejected before reading assets', async () => {
  await assert.rejects(bind(null, { mode: 'compute', title: '样例', years: [2023, 2020, 2024] }), /年份/);
});
