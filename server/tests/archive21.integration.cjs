const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
const { createResearchRouter } = require('../src/modules/research/router');
const { formExample } = require('../src/modules/research/shared/formArchive');
const url = process.env.TEST_DATABASE_URL;

test(
  'archive copy validates its graph, fails closed on missing inputs and isolates results',
  { skip: !url },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const ns = 'archive21_' + randomUUID().replaceAll('-', '');
    const pool = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
    await pool.query('CREATE SCHEMA ' + ns);
    t.after(async () => {
      await pool.query('DROP SCHEMA ' + ns + ' CASCADE');
      await pool.end();
    });
    await pool.query('CREATE EXTENSION IF NOT EXISTS postgis');
    const app = express().use('/api', express.json(), createResearchRouter(pool));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => server.close());
    const root = 'http://127.0.0.1:' + server.address().port + '/api/research';
    function client() {
      let cookie = '';
      return async (path, method = 'GET', body, status = 200) => {
        const r = await fetch(root + path, {
          method,
          headers: { cookie, 'Content-Type': 'application/json' },
          body: body && JSON.stringify(body),
        });
        assert.equal(r.status, status, path);
        if (r.headers.has('set-cookie')) {
          const token = r.headers.get('set-cookie');
          assert.match(token, /HttpOnly/i);
          assert.match(token, /SameSite=Strict/i);
          cookie = token.split(';')[0];
        }
        return r.json();
      };
    }
    const a = client(),
      b = client();
    const path = '/examples/form/copy';
    const graph = {
      nodes: [
        { id: 'source', kind: 'source', x: 0, y: 0, params: {} },
        {
          id: 'p',
          kind: 'pivot',
          parent: 'source',
          x: 100,
          y: 0,
          params: { row: 'base', col: 'edge', metric: 'shareChange', k: 4, stat: 'median' },
        },
      ],
    };
    await a(path, 'POST', { graph }, 401);
    await a('/account/session', 'POST');
    await b('/account/session', 'POST');
    await a(path, 'POST', { graph }, 409);
    await pool.query("INSERT INTO geocsv_research_runs(id,status) VALUES ($1,'succeeded')", [formExample]);
    const seed = (start, end) =>
      pool.query(
        `insert into geocsv_research_units(run_id,unit_code,metrics,geom)
    select $1,i::text,jsonb_build_object('code',i::text,'name','synthetic','base',i,'edge',i,'shareChange',1),
    st_multi(st_makeenvelope(0,0,1,1,4326)) from generate_series($2::integer,$3::integer) i`,
        [formExample, start, end],
      );
    await seed(1, 121);
    await a(path, 'POST', { graph }, 409);
    await seed(122, 122);
    await a(path, 'POST', { graph: { nodes: [] } }, 400);
    assert.equal((await pool.query('select id from geocsv_research_runs')).rowCount, 1);
    const { runId } = await a(path, 'POST', { graph }, 201);
    assert.notEqual(runId, formExample);
    const data = await a('/status?excludeGeometry=1&id=' + runId);
    assert.equal(data.binding.archivedFrom, formExample);
    assert.equal(data.rows.length, 122);
    assert.ok(!data.geometryKey);
    assert.equal((await a('/flows/' + runId)).graph.nodes[1].params.stat, 'median');
    await b('/status?id=' + runId, 'GET', null, 404);
    await b('/flows/' + runId, 'GET', null, 404);
    const args = { graph, revision: 1, target: 'all', mode: 'all' };
    await a('/flows/' + formExample + '/execute', 'POST', args, 403);
    const result = await a('/flows/' + runId + '/execute', 'POST', args);
    assert.equal(result.outputs.p.count, 122);
    assert.equal((await a('/flows/' + formExample)).revision, 0);
  },
);
