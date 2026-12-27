// Run against a local research checkout with Chrome. Creates a disposable account.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5182';
const api = host + '/api/research';
const url = host + '/?studio&planner';
const name = 'atlas_' + randomUUID().slice(0, 8),
  password = randomUUID();
const shot = (p, key) =>
  process.env.SHOTS ? p.screenshot({ path: process.env.SHOTS + '/' + key + '.png' }) : Promise.resolve();
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const options = { viewport: { width: 1440, height: 940 } };
    const a = await browser.newContext(options),
      b = await browser.newContext(options);
    const p = await a.newPage(),
      q = await b.newPage();
    const errors = [];
    for (const tab of [p, q]) {
      tab.on('pageerror', (e) => errors.push(e.message));
      tab.on('response', (r) => {
        if (r.status() >= 500 && r.url().includes('/api/research/')) console.log(r.status(), r.url());
      });
      tab.setDefaultTimeout(12000);
    }
    const button = (page, name) => page.getByRole('button', { name, exact: true });
    await p.goto(url);
    let requests = 0;
    p.on('request', (r) => {
      if (r.url().endsWith('/guide/plan')) requests++;
    });
    await p.locator('#guide-question').fill('我想知道南京市的征地和建成区的关系');
    await p.locator('#guide-question').press('Enter');
    await p.locator('.gp-measure').waitFor({ timeout: 45000 });
    await p.locator('#guide-question').fill('保留草稿');
    const update = async (locator) =>
      Promise.all([
        p.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/chats/') && r.ok()),
        locator.click(),
      ]);
    await update(button(p, '按记录'));
    await update(button(p, '批次数'));
    await update(p.locator('.gp-path').filter({ hasText: '两期变化' }).getByRole('button'));
    await update(button(p, '按记录'));
    await p.locator('.gp-metric').filter({ hasText: '命中记录数' }).waitFor();
    assert.equal(await p.locator('.gp-turn').count(), 1);
    assert.equal(requests, 1);
    assert.equal(await p.locator('#guide-question').inputValue(), '保留草稿');
    await p.locator('#guide-question').fill('');
    await p.locator('.gp-measure').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(p, 'controls');
    const [chat] = await (await a.request.get(api + '/chats')).json();
    assert.ok(chat.expires);
    const t = await a.newPage();
    await t.goto(url);
    await t.locator('.gp-list button').filter({ hasText: '南京市' }).click();
    await t.locator('.gp-metric').filter({ hasText: '命中记录数' }).waitFor();
    await t.reload();
    await t.locator('.gp-metric').filter({ hasText: '命中记录数' }).waitFor();
    await t.close();
    console.log('Inline edits, guest history, second tab OK');
    const auth = async (page, register) => {
      await page.locator('.ac-button').click();
      if (register) await button(page, '没有账号？注册').click();
      await page.getByLabel('用户名').fill(name);
      await page.getByLabel('密码', { exact: true }).fill(password);
      if (register) await shot(page, 'registration');
      await button(page, register ? '注册' : '登录').click();
      await page.locator('.ac-button').filter({ hasText: name }).waitFor();
    };
    await auth(p, true);
    await p.locator('.gp-list button').filter({ hasText: '南京市' }).click();
    await button(p, '管理对话').click();
    await p.getByLabel('对话名称').fill('南京 · 征地与建成区');
    await p.getByLabel('保存期限').selectOption('long');
    await shot(p, 'history');
    await button(p, '保存设置').click();
    await p.getByText('长期保存', { exact: true }).waitFor();
    await p.locator('#guide-question').fill('2018 到 2023 年，按街道');
    await p.locator('#guide-question').press('Enter');
    await p.locator('.gp-turn').nth(1).locator('.gp-measure').waitFor({ timeout: 45000 });
    await p.getByText('长期保存', { exact: true }).waitFor();
    await p.waitForFunction(() => document.querySelector('.gp-retention')?.disabled === false);
    const saved = await (await a.request.get(api + '/chats/' + chat.id)).json();
    assert.equal(saved.turns.length, 2);
    assert.equal(saved.expires, null);
    assert.equal(saved.turns[1].plan.design.intent.region, '南京市');
    const r = await a.request.post(api + '/regions/chicago', { data: {} });
    assert.ok(r.ok(), await r.text());
    const { runId } = await r.json();
    const run = await (await a.request.get(api + '/status?id=' + runId)).json();
    const codes = run.rows.map((x) => x.code);
    const metric = run.binding.fields[0].key;
    const finding = await a.request.post(api + '/evidence/' + runId + '/findings', {
      data: {
        run: runId,
        codes,
        code: codes[0],
        plan: { metric, row: metric, col: metric, stat: 'mean', k: 3 },
        view: { units: true, color: metric, height: metric, palette: 'sea' },
        camera: { center: [-87.65, 41.88], zoom: 9, bearing: 0, pitch: 0 },
      },
    });
    assert.ok(finding.ok(), await finding.text());
    const { id } = await finding.json();
    const data = {
      title: '社区服务请求 · 私人研究',
      region: '芝加哥',
      chapters: [{ finding: id, title: '社区', text: '服务请求' }],
    };
    const created = await a.request.post(api + '/scenes', { data });
    assert.equal(created.status(), 201, await created.text());
    const { slug } = await created.json();
    await p.goto(host + '/?studio');
    await p.getByText(data.title, { exact: true }).waitFor();
    await shot(p, 'home');
    await p.goto(host + '/?studio&scenes');
    await p.getByText(data.title, { exact: true }).waitFor();
    await button(p, '我的场景').click();
    await p.waitForTimeout(1500);
    await shot(p, 'mine');
    await q.goto(host + '/?studio&scenes');
    await q.locator('.sc-cover').first().waitFor();
    assert.equal(await q.locator('.sc-cover').count(), 2);
    await q.waitForTimeout(1800);
    await shot(q, 'public');
    for (const path of [
      '/chats/' + chat.id,
      '/scenes/' + slug,
      '/geometry/' + runId,
      '/status?id=' + runId,
      '/flows/' + runId,
      '/evidence/' + runId + '/findings',
      '/regions/projects/' + runId,
      '/regions/' + runId + '/records',
    ]) {
      assert.equal((await b.request.get(api + path)).status(), 404, path);
    }
    assert.equal((await b.request.post(api + '/scenes', { data })).status(), 400);
    assert.deepEqual(await (await b.request.get(api + '/regions')).json(), []);
    console.log('Public catalogue and private access OK');
    await q.goto(url);
    await auth(q, false);
    await q.locator('.gp-list button').filter({ hasText: '南京 · 征地' }).click();
    await q.locator('.gp-turn').nth(1).waitFor();
    assert.equal((await b.request.get(api + '/scenes/' + slug)).status(), 200);
    await button(q, '管理对话').click();
    await button(q, '删除对话').click();
    await button(q, '确认删除').click();
    await q.locator('.gp-turn').first().waitFor({ state: 'detached' });
    assert.equal((await b.request.get(api + '/chats/' + chat.id)).status(), 404);
    await q.locator('.ac-button').click();
    await button(q, '退出登录').click();
    await q.locator('.ac-button').filter({ hasText: '登录' }).waitFor();
    assert.equal((await b.request.get(api + '/scenes/' + slug)).status(), 404);
    assert.deepEqual(errors, []);
    console.log('Login from new browser, deletion and logout OK');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
