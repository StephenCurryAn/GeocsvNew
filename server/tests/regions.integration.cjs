const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { createResearchRouter } = require('../src/modules/research/router');
const url = process.env.TEST_DATABASE_URL;
const polygon = (code, name, x0, x1) => ({
  type: 'Feature',
  properties: { code, name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x0, 0],
        [x1, 0],
        [x1, 1],
        [x0, 1],
        [x0, 0],
      ],
    ],
  },
});
const point = (id, kind, x, y) => ({
  type: 'Feature',
  properties: { id, kind },
  geometry: { type: 'Point', coordinates: [x, y] },
});
const fc = (features) => JSON.stringify({ type: 'FeatureCollection', features });
test(
  'regional counts, deduplication, boundary ambiguity, trace, recompute, and reusable named tool',
  { skip: !url, timeout: 60000 },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const ns = 'regions_' + randomUUID().replaceAll('-', '');
    const pool = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
    await pool.query('CREATE SCHEMA ' + ns);
    t.after(async () => {
      await pool.query('DROP SCHEMA ' + ns + ' CASCADE');
      await pool.end();
    });
    await pool.query(
      `CREATE EXTENSION IF NOT EXISTS postgis; CREATE TABLE geocsv_research_runs(id uuid PRIMARY KEY,status text NOT NULL,progress integer NOT NULL DEFAULT 0,error text,created_at timestamptz DEFAULT now(),completed_at timestamptz,binding jsonb); CREATE TABLE geocsv_research_units(run_id uuid,unit_code text,metrics jsonb,geom geometry(MultiPolygon,4326),PRIMARY KEY(run_id,unit_code));`,
    );
    const app = express();
    app.use('/api', express.json(), createResearchRouter(pool));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => server.close());
    const fetch = await require('./researchSession.cjs')(server);
    const base = 'http://127.0.0.1:' + server.address().port + '/api/research/regions';
    const submit = async ({ areas, points, pop, cfg }) => {
      const f = new FormData();
      f.set('boundaries', new Blob([fc(areas)]), 'areas.geojson');
      f.set('points', new Blob([fc(points)]), 'points.geojson');
      if (pop) f.set('population', new Blob([pop]), 'population.csv');
      f.set('config', JSON.stringify(cfg));
      return fetch(base, { method: 'POST', body: f });
    };
    const areas = [polygon('a', 'Alpha', 0, 1), polygon('b', 'Beta', 1, 2)];
    const points = [
      point('p1', 'clinic', 0.5, 0.5),
      point('p2', 'clinic', 0.5, 0.6),
      point('p2', 'clinic', 0.5, 0.6),
      point('edge', 'clinic', 1, 0.5),
      point('outside', 'school', 3, 0.5),
      point('p3', 'school', 1.5, 0.5),
    ];
    const config = {
      title: '设施按区统计',
      boundary: { code: 'code', name: 'name' },
      point: { id: 'id', category: 'kind' },
      includeBoundary: true,
      per: 10000,
    };
    const first = await submit({ areas, points, cfg: config });
    assert.equal(first.status, 201, await first.clone().text());
    const created = await first.json();
    assert.ok(created.runId);
    const attach = async (preview) => {
      const form = new FormData();
      form.set('csv', new Blob(['id,code\nA,a\nA,b\nA,b\nB,c\nC,b']), 'events.csv');
      form.set('config', JSON.stringify({ kind: 'events', mapping: { event: 'id', code: 'code' }, preview }));
      const res = await fetch(base + '/projects/' + created.runId, { method: 'POST', body: form });
      assert.equal(res.ok, true, await res.clone().text());
      return res.json();
    };
    const audit = await attach(true);
    assert.deepEqual([audit.total, audit.matched, audit.events, audit.linked], [5, 4, 3, 2]);
    const attached = await attach(false);
    const field = attached.fields.find((x) => x.origin?.prop === 'links');
    const stored = await (await fetch(base + '/projects/' + attached.runId + '/audit/' + field.key)).json();
    assert.deepEqual(stored, audit);
    const snapshot = await pool.query(
      'select metrics from geocsv_research_units where run_id=$1 order by unit_code',
      [attached.runId],
    );
    assert.deepEqual(
      snapshot.rows.map((x) => x.metrics[field.key]),
      [1, 2],
    );
    assert.equal(new Set(snapshot.rows.flatMap((x) => x.metrics['ids_' + field.key])).size, 2);

    const run = await (await fetch(base + '?')).json();
    assert.ok(run.some((x) => x.id === created.runId));
    const read = await (await fetch(base + '/' + created.runId + '/records?limit=50')).json();
    assert.equal(read.total, 6);
    assert.deepEqual(
      read.items.map(({ pointId, matchStatus, unitCode }) => [pointId, matchStatus, unitCode]),
      [
        ['p1', 'matched', 'a'],
        ['p2', 'matched', 'a'],
        ['p2', 'duplicate', 'a'],
        ['edge', 'ambiguous', null],
        ['outside', 'outside', null],
        ['p3', 'matched', 'b'],
      ],
    );
    assert.ok(read.items.every((x) => Number.isFinite(x.x) && Number.isFinite(x.y)));
    const byCode = await (await fetch(base + '/' + created.runId + '/records?code=a')).json();
    assert.ok(byCode.items.length > 0);
    assert.ok(byCode.items.every((x) => x.unitCode === 'a'));
    const runRow = (await pool.query('SELECT binding FROM geocsv_research_runs WHERE id=$1', [created.runId]))
      .rows[0].binding;
    assert.equal(runRow.summary.total, 6);
    assert.ok(runRow.summary.duplicate >= 1);
    assert.ok(runRow.summary.ambiguous >= 1);
    const pop = 'area,population\na,10000\nb,0\n';
    const rate = await submit({
      areas,
      points,
      pop,
      cfg: { ...config, population: { code: 'area', value: 'population' } },
    });
    assert.equal(rate.status, 201);
    const rateBody = await rate.json();
    const binding = (
      await pool.query('SELECT binding FROM geocsv_research_runs WHERE id=$1', [rateBody.runId])
    ).rows[0].binding;
    assert.equal(binding.summary.missingPopulation, 1);
    assert.equal(binding.config.population.value, 'population');
    const tool = await fetch(base + '/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '设施率模板', runId: rateBody.runId, mode: 'rate' }),
    });
    assert.equal(tool.status, 201);
    const listed = await (await fetch(base + '/tools')).json();
    assert.ok(listed.some((x) => x.name === '设施率模板'));
    const changedAreas = [polygon('district-x', 'X', 0, 1), polygon('district-y', 'Y', 1, 2)];
    const changedPoints = [
      {
        type: 'Feature',
        properties: { facility: 'f1', group: 'clinic' },
        geometry: { type: 'Point', coordinates: [0.4, 0.4] },
      },
      {
        type: 'Feature',
        properties: { facility: 'f2', group: 'school' },
        geometry: { type: 'Point', coordinates: [1.4, 0.4] },
      },
    ];
    const reused = await submit({
      areas: changedAreas,
      points: changedPoints,
      pop: 'district,pop\ndistrict-x,5000\ndistrict-y,10000\n',
      cfg: {
        title: '迁移模板',
        boundary: { code: 'code', name: 'name' },
        point: { id: 'facility', category: 'group' },
        population: { code: 'district', value: 'pop' },
        includeBoundary: false,
        per: 10000,
        toolId: listed.find((x) => x.name === '设施率模板').id,
      },
    });
    assert.equal(reused.status, 201);
    const body = await reused.json();
    assert.equal(body.binding?.config?.toolId, listed.find((x) => x.name === '设施率模板').id);
    const recomputed = await fetch(base + '/' + body.runId + '/recompute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { per: 1000 } }),
    });
    assert.equal(recomputed.status, 201);
    const another = await recomputed.json();
    const readUnits = async (id) =>
      (
        await pool.query('SELECT metrics FROM geocsv_research_units WHERE run_id=$1 ORDER BY unit_code', [id])
      ).rows.map((x) => x.metrics);
    const rateKey = another.binding.fields[2].key;
    assert.deepEqual(
      (await readUnits(another.runId)).map((x) => x[rateKey]),
      [0.2, 0.1],
    );
    assert.deepEqual(
      (await readUnits(rateBody.runId)).map((x) => x[binding.fields[2].key]),
      [2, null],
    );
    const invalid = await submit({
      areas,
      points,
      pop: 'area,population\na,5000\na,6000',
      cfg: { ...config, population: { code: 'area', value: 'population' } },
    });
    assert.equal(invalid.status, 400);
    const strict = await (
      await fetch(base + '/' + created.runId + '/recompute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: { includeBoundary: false } }),
      })
    ).json();
    assert.equal(strict.binding.summary.outside, 1);
    assert.equal(strict.binding.summary.boundary, 1);
    const categoryKey = strict.binding.fields.find((f) => f.label === '点位 · clinic').key;
    assert.deepEqual(
      (await readUnits(strict.runId)).map((x) => x[categoryKey]),
      [2, 0],
    );
    assert.equal(strict.binding.summary.matched, 3);
    await t.test(
      'project categories conserve matched events and two sibling versions get unique numbers',
      async () => {
        const categorize = async (category) => {
          const r = await fetch(base + '/projects/' + strict.runId, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'categories', categories: [category] }),
          });
          const result = await r.json();
          assert.equal(r.status, 201, result.error);
          const appended = result.fields.at(-1);
          return {
            version: appended.origin.version,
            values: (await readUnits(result.runId)).map((row) => row[appended.key]),
          };
        };
        const versions = await Promise.all(['clinic', 'school'].map(categorize));
        assert.deepEqual(versions.map((v) => v.version).sort(), [2, 3]);
        assert.deepEqual(
          versions.map((v) => v.values),
          [
            [2, 0],
            [0, 1],
          ],
        );
      },
    );
  },
);
