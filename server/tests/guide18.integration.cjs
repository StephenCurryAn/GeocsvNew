const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
const { createResearchRouter } = require('../src/modules/research/router');
const url = process.env.TEST_DATABASE_URL;
test(
  'guide: PostGIS base, events and parent full / matched snapshots',
  { skip: !url, timeout: 60000 },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const ns = 'guide18_' + randomUUID().replaceAll('-', '');
    const pool = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
    await pool.query('CREATE SCHEMA ' + ns);
    t.after(async () => {
      await pool.query('DROP SCHEMA ' + ns + ' CASCADE');
      await pool.end();
    });
    await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
    const app = express();
    app.use('/api', express.json(), createResearchRouter(pool));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => server.close());
    const fetch = await require('./researchSession.cjs')(server);
    const root = 'http://127.0.0.1:' + server.address().port + '/api/research/regions';
    async function post(path, body) {
      const r = await fetch(root + path, {
        method: 'POST',
        ...(body instanceof FormData
          ? { body }
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const j = await r.json();
      assert.ok(r.ok, JSON.stringify(j));
      return j;
    }
    const polygon = (code, x, width) => ({
      type: 'Feature',
      properties: { code, name: code, road_density: 2 },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, 0],
            [x + width, 0],
            [x + width, 1],
            [x, 1],
            [x, 0],
          ],
        ],
      },
    });
    async function base(features) {
      const f = new FormData();
      f.set('areas', new Blob([JSON.stringify({ type: 'FeatureCollection', features })]), 'areas.geojson');
      f.set('config', JSON.stringify({ code: 'code', name: 'name', title: '测试研究' }));
      return post('/guide/base', f);
    }
    async function events(id, csv, code) {
      const f = new FormData();
      f.set('csv', new Blob([csv]), 'events.csv');
      f.set('config', JSON.stringify({ kind: 'events', mapping: { event: 'id', code } }));
      return post('/projects/' + id, f);
    }
    const child = await base([polygon('a', 0, 1), polygon('b', 1, 1)]);
    const rows = (
      await pool.query('select metrics from geocsv_research_units where run_id=$1 order by unit_code', [
        child.runId,
      ])
    ).rows;
    assert.ok(rows[0].metrics.anchor.length === 2);
    const csv = 'id,child,parent\nE1,a,P\nE1,b,P\nE2,missing,Q\n';
    const attached = await events(child.runId, csv, 'child');
    const field = attached.fields.find((f) => f.origin?.prop === 'links');
    const audit = await (await fetch(root + '/projects/' + attached.runId + '/audit/' + field.key)).json();
    assert.deepEqual(
      audit.issues.map((x) => x.row),
      [3],
    );
    const parent = await base([polygon('P', 0, 1), polygon('Q', 1, 1)]);
    const full = await events(parent.runId, csv, 'parent');
    const matched = await events(parent.runId, 'id,child,parent\nE1,a,P\nE1,b,P\n', 'parent');
    const getCounts = async (p) => {
      const f = p.fields.find((x) => x.origin?.prop === 'links');
      const q = await pool.query(
        'select metrics->$2 as n from geocsv_research_units where run_id=$1 order by unit_code',
        [p.runId, f.key],
      );
      return q.rows.map((r) => r.n);
    };
    assert.deepEqual(await getCounts(full), [1, 1]);
    assert.deepEqual(await getCounts(matched), [1, 0]);
  },
);
