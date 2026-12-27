const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { evidenceRouter } = require('../src/modules/research/evidenceRouter');
const url = process.env.TEST_DATABASE_URL;
test(
  'PostGIS research findings, evidence scopes and documents survive a router restart',
  { skip: !url, timeout: 60000 },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const ns = 'evidence_' + randomUUID().replaceAll('-', '');
    const pool = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
    await pool.query('CREATE SCHEMA ' + ns);
    t.after(async () => {
      await pool.query('DROP SCHEMA ' + ns + ' CASCADE');
      await pool.end();
    });
    const a = randomUUID(),
      b = randomUUID();
    await pool.query(`CREATE TABLE geocsv_research_runs(id uuid PRIMARY KEY,status text,binding jsonb);
CREATE TABLE geocsv_research_units(run_id uuid,unit_code text,metrics jsonb,geom geometry(Point,4326));
INSERT INTO geocsv_research_runs VALUES ('${a}','succeeded',null),('${b}','succeeded',null);
INSERT INTO geocsv_research_units VALUES ('${a}','t1','{}',ST_SetSRID(ST_Point(119,36),4326))`);
    async function start() {
      const app = express();
      app.use(
        express.json(),
        evidenceRouter(pool, async () => {}),
      );
      const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      t.after(() => server.close());
      return 'http://127.0.0.1:' + server.address().port + '/research/evidence/';
    }
    const base = await start();
    const upload = async (scope, filename = '数据口径.md', content = '面积单位为公顷。') => {
      const data = new FormData();
      data.set('scope', scope);
      data.set('code', 't1');
      data.set('file', new Blob([content]), filename);
      return fetch(base + a + '/upload', { method: 'POST', body: data });
    };
    const scene = await (await upload('scene')).json(),
      shared = await (await upload('public')).json();
    assert.ok(scene.id && shared.id);
    assert.equal((await upload('scene', '坏文件.pdf', 'invalid')).status, 400);
    const save = (codes) =>
      fetch(base + a + '/findings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 't1', codes, plan: { k: 3 }, view: { lift: 70 } }),
      });
    assert.equal((await save(['t1', 't2'])).status, 400);
    assert.equal((await save(['t1'])).status, 200);
    const again = await start();
    const docs = await (await fetch(again + b)).json();
    // A legacy public upload must stay inside its research. Only built-in method cards are shared.
    assert.ok(docs.docs.some((d) => d.id.startsWith('method-')));
    assert.ok(!docs.docs.some((d) => d.id === shared.id));
    assert.equal((await fetch(again + b + '/page/' + shared.id)).status, 404);
    assert.equal((await fetch(again + a + '/page/' + shared.id)).status, 200);
    assert.ok(!docs.docs.some((d) => d.id === scene.id));
    assert.equal((await fetch(again + b + '/page/' + scene.id)).status, 404);
    assert.equal((await (await fetch(again + a + '/page/' + scene.id)).json()).pages[0], '面积单位为公顷。');
    assert.equal((await (await fetch(again + a + '/findings')).json())[0].view.lift, 70);
    assert.deepEqual(await (await fetch(again + b + '/findings')).json(), []);
  },
);
