const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchEvents, summarize, audit } = require('../src/modules/research/events');
const { groupValue } = require('../src/modules/research/shared/grouping');
const { computeNode } = require('../src/modules/research/flowEngine');
const areas = [
  { code: '001', name: '双河村委会', area: 1, town: '东镇' },
  { code: '002', name: '双河村', area: 3, town: '西镇' },
  { code: '003', name: '双河社区', area: 6, town: '西镇' },
];
test('original codes including zeroes; null keys and mismatches stay unresolved', () => {
  const hits = matchEvents(
    areas,
    [
      ['a', '001'],
      ['', '002'],
      ['b', '1'],
      ['c', ''],
    ].map(([id, code]) => ({ id, code })),
    { event: 'id', code: 'code' },
  );
  assert.deepEqual(
    hits.map((h) => h.status),
    ['精确', '缺少事件键', '未命中', '缺少位置'],
  );
  assert.equal(audit(hits).events, 3);
  assert.throws(() => matchEvents(areas, [{ id: 1 }], { event: 'id', code: 'missing' }));
});
test('hierarchy resolves aliases conservatively, no guess on duplicate names', () => {
  const rows = ['双河村', '双河村委会', '双河村民委员会', '双河社区居委会'].map((v, i) => ({
    v,
    id: String(i),
    town: i === 0 ? '东镇' : '西镇',
  }));
  const levels = [
    { column: 'town', field: 'town' },
    { column: 'v', field: 'name' },
  ];
  assert.deepEqual(
    matchEvents(areas, rows, { event: 'id', levels }).map((h) => h.code),
    ['001', '002', '002', '003'],
  );
  assert.equal(matchEvents(areas, rows, { event: 'id', levels: levels.slice(1) })[2].status, '歧义');
  assert.equal(matchEvents(areas, rows, { event: 'id', levels: levels.slice(1) })[0].code, '002');
});
test('audit uses every parent of partially matched events and counts a high exposure once', () => {
  const hits = [
    ['a', '001', 'A'],
    ['a', '', 'C'],
    ['b', '', 'C'],
    ['b', '', 'C'],
    ['c', '', 'B'],
  ].map(([id, code, parent]) => ({ id, code, parent }));
  const r = audit(
    hits,
    new Map([
      ['A', 1],
      ['B', 2],
      ['C', 3],
    ]),
  );
  assert.deepEqual(r.rollup, [{ code: 'A', records: 1, events: 1 }]);
  assert.deepEqual([r.events, r.linked, r.partial, r.bias.highLinked, r.bias.highMissed], [3, 1, 1, 1, 1]);
});
test('one event in two units: count rows, unique incidences and group-level distinct events separately', () => {
  const hits = [
    ['a', '001'],
    ['a', '001'],
    ['a', '002'],
    ['b', '002'],
    ['b', '003'],
  ].map(([id, code]) => ({ id, code }));
  const v = summarize(areas, hits);
  const rows = v.map(({ keys, links }, i) => ({ ...areas[i], links, ids_links: keys }));
  assert.equal(v[0].records, 2);
  for (const [stat, expected] of Object.entries({
    sum: 3,
    distinctEvents: 2,
    weightedDensity: 75,
    areaShare: 40,
    linkShare: 75,
  })) {
    assert.equal(groupValue(rows.slice(0, 2), rows, 'links', stat), expected);
    const out = computeNode(
      { kind: 'pivot', params: { row: '__all', col: '__all', metric: 'links', k: 3, stat } },
      rows,
      { codes: ['001', '002'] },
    );
    assert.equal(out.cells[0].value, stat.endsWith('Share') ? 100 : expected);
  }
  assert.ok(Number.isNaN(groupValue([{ ids_links: [], links: 0, area: 0 }], [], 'links', 'weightedDensity')));
});
