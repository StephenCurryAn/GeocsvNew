const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const express = require('express');
const url = process.env.TEST_DATABASE_URL;
test(
  'PostGIS: spatial source, saved subgraph, input reuse, Moran and archive',
  { skip: !url || !process.env.MORPH_PYTHON, timeout: 90000 },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const dir = mkdtempSync(path.join(tmpdir(), 'spatial-'));
    process.env.RESEARCH_ASSETS = dir;
    const { createResearchRouter } = require('../src/modules/research/router');
    const ns = 's16_' + randomUUID().replaceAll('-', '');
    const pool = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
    await pool.query('CREATE SCHEMA ' + ns);
    t.after(async () => {
      await pool.query('DROP SCHEMA ' + ns + ' CASCADE');
      await pool.end();
      rmSync(dir, { force: true, recursive: true });
    });
    await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
    const app = express();
    app.use('/api', express.json(), createResearchRouter(pool));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port + '/api/research/';
    const post = async (path, body) => {
      const r = await fetch(base + path, {
        method: 'POST',
        ...(body instanceof FormData
          ? { body }
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const result = await r.json();
      assert.ok(r.ok, JSON.stringify(result).slice(0, 250));
      return result;
    };
    const blob = (features) => new Blob([JSON.stringify({ type: 'FeatureCollection', features })]);
    const areas = Array.from({ length: 8 }, (_, i) => {
      const x = 117 + i * 0.1;
      return {
        type: 'Feature',
        properties: { code: String(i) },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [x, 35],
              [117 + (i + 1) * 0.1, 35],
              [117 + (i + 1) * 0.1, 35.1],
              [x, 35.1],
              [x, 35],
            ],
          ],
        },
      };
    });
    const lines = [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [117.04, 35.05],
            [117.34, 35.05],
          ],
        },
      },
    ];
    const data = new FormData();
    data.set('config', JSON.stringify({ code: 'code', steps: ['density', 'nearest'] }));
    data.set('areas', blob(areas), 'areas.geojson');
    data.set('lines', blob(lines), 'lines.geojson');
    data.set('targets', blob(lines), 'targets.geojson');
    const run = await post('regions/measure', data);
    assert.equal(run.binding.epsg, 32650);
    const tool = await post('regions/tools', { name: '长度', runId: run.runId, steps: ['length'] });
    assert.deepEqual(
      tool.definition.steps.map((x) => x.id),
      ['clip', 'length'],
    );
    assert.deepEqual(tool.definition.inputs, ['areas', 'lines']);
    const reused = new FormData();
    reused.set('config', JSON.stringify({ toolId: tool.id, from: run.runId, code: 'code' }));
    const next = await post('regions/measure', reused);
    assert.notEqual(next.runId, run.runId);
    const key = next.binding.fields.find((f) => f.label === '区内线长').key;
    const rows = (
      await pool.query('SELECT metrics FROM geocsv_research_units WHERE run_id=$1 ORDER BY unit_code', [
        next.runId,
      ])
    ).rows;
    assert.equal(rows.length, 8);
    assert.equal(rows[7].metrics[key], 0);
    assert.ok(rows[0].metrics[key] > 5 && rows[0].metrics[key] < 6);
    const result = await post('moran-study/' + next.runId, {
      field: key,
      contiguity: 'queen',
      permutations: 199,
      seed: 42,
    });
    const restored = await (await fetch(base + 'moran-study/results/' + result.id)).json();
    assert.deepEqual(restored.result, result.result);
    assert.equal(result.result.local.length, 8);
  },
);
