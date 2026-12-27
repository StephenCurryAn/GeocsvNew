const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
const { createResearchRouter } = require('../src/modules/research/router');
const { plannerHistory } = require('../src/modules/research/plannerAgent');
const { ruleGuide } = require('../src/modules/research/guide');
const url = process.env.TEST_DATABASE_URL;

test('research accounts isolate retained chats and revoke old sessions', { skip: !url }, async (t) => {
  assert.match(new URL(url).pathname, /test|tmp/i);
  const ns = 'accounts21_' + randomUUID().replaceAll('-', '');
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
  const guest = await a('/account/session', 'POST');
  await b('/account/session', 'POST');
  await c('/account/session', 'POST');
  const id = randomUUID(),
    path = '/chats/' + id;
  const question = '南京市的征地和建成区的关系';
  const turn = { question, plan: ruleGuide(question) };
  const legacy = '/chats/' + randomUUID();
  await a(legacy + '/import', 'POST', { turns: [turn, turn] });
  await a(legacy + '/import', 'POST', { turns: [turn] });
  assert.equal((await a(legacy)).turns.length, 2);
  await a(legacy + '?revision=1', 'DELETE');
  const historyId = randomUUID();
  const turns = Array.from({ length: 7 }, (_, i) => ({
    question: String(i),
    plan: { ...turn.plan, source: i === 5 ? 'rules' : 'model' },
  }));
  await a('/chats/' + historyId + '/import', 'POST', { turns });
  assert.deepEqual(
    (await plannerHistory(pool, guest.id, historyId, 1)).map((t) => t.question),
    ['0', '3', '4', '6'],
  );
  await assert.rejects(plannerHistory(pool, randomUUID(), historyId, 1), /不可见/);
  await assert.rejects(plannerHistory(pool, guest.id, historyId, 2), /不可见/);
  await a('/chats/' + historyId + '?revision=1', 'DELETE');
  const short = await a(path, 'PUT', { revision: 0, turn });
  assert.ok(short.expires);
  const record = {
    revision: 1,
    id: randomUUID(),
    title: 'synthetic_test_only',
    report: '合成数据 · 5 行有效',
    projects: [],
  };
  await a(path + '/results', 'POST', record);
  await a(path + '/results', 'POST', record);
  assert.equal((await a(path)).results.length, 1);
  await a(path + '/results', 'POST', { ...record, projects: ['javascript:bad'] }, 400);
  await b(path + '/results', 'POST', { ...record, id: randomUUID() }, 409);

  await a(path, 'PUT', { revision: 1, keep: true }, 400);
  const password = randomUUID(),
    name = '南京研究员';
  const user = await a('/account/register', 'POST', { name, password });
  assert.equal(user.id, guest.id);
  await b('/account/register', 'POST', { name, password }, 409);
  await b('/account/register', 'POST', { name: '其他用户', password });
  assert.deepEqual(await b('/chats'), []);
  await b(path, 'GET', undefined, 404);
  await b(path, 'PUT', { revision: 1, title: 'B' }, 409);
  await b(path + '?revision=1', 'DELETE', undefined, 409);
  await c('/account/login', 'POST', { name, password: randomUUID() }, 401);
  await c('/account/login', 'POST', { name, password });
  assert.equal((await c(path)).turns.length, 1);
  assert.equal((await c(path)).results[0].report, record.report);
  assert.equal((await a(path, 'PUT', { revision: 1, keep: true, title: '长期' })).expires, null);
  await c(path, 'PUT', { revision: 1, turn, append: true }, 409);
  assert.equal((await c(path)).title, '长期');
  const another = '/chats/' + randomUUID();
  assert.equal((await a(another, 'PUT', { revision: 0, turn })).expires, null);
  await a(path, 'PUT', { revision: 2, keep: false });
  await pool.query("UPDATE geocsv_chats SET expires=now()-interval '1 day' WHERE id=$1", [id]);
  await a(path, 'GET', undefined, 404);
  await a(path, 'PUT', { revision: 3, keep: true }, 409);
  await a(path + '/results', 'POST', { ...record, revision: 3 }, 409);
  assert.equal((await a('/chats')).length, 1);
  const next = randomUUID();
  await a('/account/password', 'POST', { current: password, password: next });
  await c('/chats', 'GET', undefined, 401);
  await a('/account/logout', 'POST');
  await a('/account/session', 'POST');
  assert.deepEqual(await a('/chats'), []);
  await a('/account/login', 'POST', { name, password }, 401);
  await a('/account/login', 'POST', { name, password: next });
  assert.equal((await a(another)).turns[0].question, question);
  await a(another + '?revision=1', 'DELETE');
  assert.deepEqual(await a('/chats'), []);
});
