const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
const { createResearchRouter } = require('../src/modules/research/router');
const url = process.env.TEST_DATABASE_URL;
test(
  'Published stories pin a run, validate evidence, survive a router restart and reject stale edits',
  { skip: !url, timeout: 60000 },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const ns = 'scene19_' + randomUUID().replaceAll('-', '');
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

    const { runId } = await base([polygon('a', 0, 1), polygon('b', 1, 1)]);
    const endpoint = root.slice(0, -8);
    const get = async (path) => {
      const r = await fetch(endpoint + path);
      assert.ok(r.ok, path);
      return r.json();
    };
    const status = await get('/status?excludeGeometry=1&id=' + runId);
    assert.equal(status.features, undefined);
    assert.equal(status.geometryKey, runId);
    const response = await fetch(endpoint + '/geometry/' + runId);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    const { bounds, shapes } = await response.json();
    assert.deepEqual(bounds, [0, 0, 2, 1]);
    assert.equal(shapes.length, 2);
    const legacy = await get('/status?id=' + runId);
    assert.deepEqual(legacy.features[0].geometry, shapes[0][1]);
    const write = (url, body) =>
      fetch(endpoint + url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const snap = {
      run: runId,
      codes: ['a', 'b'],
      code: 'a',
      plan: { metric: status.binding.fields[0].key, row: 'road', col: 'base', stat: 'mean', k: 3 },
      view: { color: 'road', height: 'base', palette: 'sea' },
      camera: { center: [0, 0], zoom: 7, bearing: 0, pitch: 0 },
    };
    const saved = await write('/evidence/' + runId + '/findings', snap);
    assert.ok(saved.ok);
    const { id } = await saved.json();
    const chapter = { finding: id, title: 'Chapter', text: 'Review' };
    const story = { title: 'Test study', region: 'Local', chapters: [chapter] };
    const path = '/scenes';
    const publish = async (edit) => write(path, { ...story, ...edit });
    assert.equal((await publish({ chapters: [] })).status, 400);
    assert.equal((await publish({ chapters: [{ ...chapter, pdf: 'unknown', page: 1 }] })).status, 400);
    const created = await publish({});
    assert.equal(created.status, 201);
    const { slug, revision } = await created.json();
    const first = await get(path + '/' + slug);
    assert.equal(first.chapters[0].snapshot.run, runId);
    assert.deepEqual(first.chapters[0].snapshot.camera, snap.camera);
    assert.equal(first.chapters[0].snapshot.n, 2);
    assert.equal((await publish({ slug, revision, title: 'Revised' })).status, 200);
    assert.equal((await publish({ slug, revision })).status, 409);
    const second = await new Promise((resolve) => {
      const s = express()
        .use('/api', createResearchRouter(pool))
        .listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => second.close());
    const restored = await (
      await fetch('http://127.0.0.1:' + second.address().port + '/api/research/scenes/' + slug)
    ).json();
    assert.equal(restored.title, 'Revised');
    assert.equal(restored.revision, 2);
  },
);
