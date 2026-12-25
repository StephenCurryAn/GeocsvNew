// Optional local agreement test, never a runtime dependency on previously linked results.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const path = require('node:path');
const { dualScale } = require('../src/modules/research/weifang');
const { csv } = require('../src/modules/research/catalog');
const root = process.env.LANDSCOPE_ROOT;
test(
  'all 11 annual batch cohorts: recompute the original names and check every parent/child assignment',
  { skip: !root },
  () => {
    const read = (p) => readFileSync(path.join(root, p));
    const json = (p) => JSON.parse(p.endsWith('.gz') ? gunzipSync(read(p)) : read(p));
    const towns = json('.raster/pivot/town-metrics.json'),
      villages = json('.raster/pivot/village-metrics.json');
    const rows = csv(read('../output/地图学期末/07土地时空观察/reproduce/work/wf.csv').toString()).rows;
    const projects = new Set(
      json('seed/projects.json.gz')
        .filter((p) => p.city === '潍坊市' && p.batch)
        .map((p) => p.key),
    );
    const expected = json('.raster/pivot/links.json.gz').filter((r) => projects.has(r[1]));
    let count = 0;
    for (let year = 2016; year <= 2026; year++) {
      const cohort = rows.filter((r) => +r.year === year && projects.has(r.key));
      const { report: r, hits } = dualScale(towns, villages, cohort);
      const actual = hits.map((h) => [h.id, h.parent ?? '', h.code ?? '']);
      const baseline = expected.filter((row) => row[0] === year).map((row) => row.slice(1, 4));
      assert.deepEqual(actual, baseline);
      count += actual.length;
      if (year === 2020) {
        assert.deepEqual(
          [r.total, r.matched, r.events, r.linked, r.partial, r.bias.highMissed, r.bias.highLinked],
          [748, 353, 223, 125, 55, 67, 49],
        );
        assert.deepEqual(
          r.compare.map((x) => [x.n, x.links, x.spearman.toFixed(3)]),
          [
            [122, 316, '0.402'],
            [122, 165, '0.074'],
            [9343, 353, '0.131'],
          ],
        );
        const g = r.group;
        assert.deepEqual(
          [g.n, g.links, g.distinct, ...[g.areaShare, g.linkShare, g.density].map((n) => n.toFixed(2))],
          [1808, 205, 90, '14.13', '58.07', '9.05'],
        );
      }
    }
    assert.equal(count, 5946);
  },
);
