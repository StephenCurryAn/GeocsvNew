const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
const { createResearchRouter } = require('../src/modules/research/router');
const url = process.env.TEST_DATABASE_URL;

test(
  'administrator activation, transfers, publication, revocation and stale updates',
  { skip: !url },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    process.env.RESEARCH_ADMIN_SETUP_CODE = randomUUID();
    const ns = 'admin21_' + randomUUID().replaceAll('-', '');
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
      b = client(),
      c = client();
    const account = async (client, name) => {
      await client('/account/session', 'POST');
      return client('/account/register', 'POST', { name, password });
    };
    const password = randomUUID();
    const boss = await account(a, '管理员'),
      first = await account(b, '研究员甲'),
      second = await account(c, '研究员乙');
    const visitor = client();
    await visitor('/admin', 'GET', undefined, 403);
    await visitor('/account/session', 'POST');
    await visitor('/admin/activate', 'POST', { code: process.env.RESEARCH_ADMIN_SETUP_CODE }, 403);
    await a('/admin/activate', 'POST', { code: 'incorrect' }, 403);
    assert.equal(boss.canSetup, true);
    await a('/admin/activate', 'POST', { code: process.env.RESEARCH_ADMIN_SETUP_CODE });
    await b('/admin/activate', 'POST', { code: process.env.RESEARCH_ADMIN_SETUP_CODE }, 409);
    await b('/admin', 'GET', undefined, 403);
    await c('/admin/change', 'POST', {}, 403);
    const run = randomUUID(),
      child = randomUUID(),
      scene = randomUUID(),
      asset = randomUUID(),
      tool = randomUUID();
    await pool.query(
      `insert into geocsv_research_runs(id,status,binding) values($1,'succeeded',$3),($2,'succeeded',$4)`,
      [
        run,
        child,
        {
          title: '示例',
          generic: true,
          fields: [{ key: 'x', label: '建成率', type: 'number', origin: { private: true } }],
          refs: ['private'],
        },
        { title: '派生', project: { root: run } },
      ],
    );
    await pool.query(
      `insert into geocsv_research_units(run_id,unit_code,metrics,geom) values($1,'01',$2,st_geomfromtext('MULTIPOLYGON(((1 1,2 1,2 2,1 1)))',4326))`,
      [run, { code: '01', name: '甲', x: 1, ids_a: ['private'], address: 'private' }],
    );
    await pool.query(
      `insert into geocsv_story_apps(slug,title,region,chapters) values($1,'场景','南京',$2)`,
      [
        scene,
        JSON.stringify([
          { snapshot: { run, n: 1, plan: { row: 'x', col: '__all', metric: 'x', stat: 'mean' } } },
        ]),
      ],
    );
    await pool.query(`create table geocsv_research_assets as select id,name,version,digest,filename,bytes,metadata,created_at from geocsv_workspace_assets where false;
    create table geocsv_guide_templates(id uuid primary key,name text,plan jsonb,created_at timestamptz default now());`);
    await pool.query(
      `insert into geocsv_research_assets values($1,'旧文件',1,'digest','test.csv',12,'{}',now())`,
      [asset],
    );
    await pool.query(`insert into geocsv_guide_templates(id,name,plan) values($1,'旧模板','{}')`, [tool]);
    const get = async (id) => (await a('/admin')).items.find((i) => i.id === id);
    const change = async (id, data, status = 200) =>
      a('/admin/change', 'POST', { ...(await get(id)), ...data }, status);
    await change(boss.id, { disabled: true }, 403);
    const legacy = await get(run);
    assert.equal(legacy.group, (await get(scene)).group);
    await change(run, { owner: first.id });
    await a('/admin/change', 'POST', { ...legacy, owner: second.id }, 409);
    assert.equal((await get(child)).owner, first.id);
    assert.equal((await b('/scenes/' + scene)).mine, true);
    await c('/scenes/' + scene, 'GET', undefined, 404);
    await change(scene, { public: true }, 409);
    await change(run, { public: true });
    await pool.query(
      `update geocsv_story_apps set chapters=jsonb_set(chapters,'{0,docs}','[{"pdf":true}]') where slug=$1`,
      [scene],
    );
    await change(scene, { public: true }, 409);
    await pool.query(
      `update geocsv_story_apps set chapters=jsonb_set(chapters #- '{0,docs}','{0,snapshot,plan,stat}','"distinctEvents"') where slug=$1`,
      [scene],
    );
    await change(scene, { public: true }, 409);
    await pool.query(
      `update geocsv_story_apps set chapters=jsonb_set(chapters,'{0,snapshot,plan,stat}','"mean"') where slug=$1`,
      [scene],
    );
    await change(scene, { public: true });
    assert.equal((await visitor('/scenes/' + scene)).mine, false);
    assert.equal((await c('/cases'))[0].id, run);
    const path = '/status?id=' + run + '&excludeGeometry=1';
    const shared = await visitor(path);
    assert.equal(shared.readOnly, true);
    assert.equal(shared.rows[0].x, 1);
    assert.ok(!JSON.stringify(shared).includes('private'));
    assert.ok((await visitor('/geometry/' + run)).shapes.length);
    await c('/evidence/' + run, 'GET', undefined, 404);
    await c('/flows/' + run + '/execute', 'POST', {}, 404);
    assert.equal((await b(path)).binding.refs[0], 'private');
    await change(run, { public: false });
    await visitor(path, 'GET', undefined, 404);
    await visitor('/geometry/' + run, 'GET', undefined, 404);
    await c('/scenes/' + scene, 'GET', undefined, 404);
    await change(scene, { owner: second.id });
    await b(path, 'GET', undefined, 404);
    assert.equal((await c(path)).binding.refs[0], 'private');
    const pending = await get(tool);
    await change(asset, { owner: first.id, batch: [{ ...pending, stamp: 'stale' }] }, 409);
    assert.ok(await get(asset));
    await change(asset, { owner: first.id, batch: [pending] });
    assert.equal(await get(asset), undefined);
    assert.equal(
      (await pool.query('select owner_id from geocsv_workspace_assets where id=$1', [asset])).rows[0]
        .owner_id,
      first.id,
    );
    assert.equal(
      (await pool.query('select owner_id from geocsv_guide_templates where id=$1', [tool])).rows[0].owner_id,
      first.id,
    );
    const unchanged = await get(first.id);
    await change(first.id, { disabled: true });
    await a('/admin/change', 'POST', { ...unchanged, admin: true }, 409);
    await b('/chats', 'GET', undefined, 401);
    await visitor('/account/login', 'POST', { name: first.name, password }, 403);
    await change(first.id, { disabled: false, admin: true });
    assert.equal((await visitor('/account/login', 'POST', { name: first.name, password })).admin, true);
    assert.ok((await visitor('/admin')).log.length >= 9);
    await change(first.id, { admin: false });
    await visitor('/admin', 'GET', undefined, 401);
  },
);
