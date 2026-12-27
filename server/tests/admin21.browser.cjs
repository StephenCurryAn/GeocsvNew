// Run from server with a disposable test database and the development web server on port 5182.
// Only Vite assets are proxied. All research requests go to this test process and its own schema.
const { chromium } = require('playwright');
const { Pool } = require('pg'),
  express = require('express'),
  http = require('node:http'),
  { randomUUID } = require('node:crypto');
const { createResearchRouter } = require('../src/modules/research/router');
const assert = require('node:assert/strict');
(async () => {
  const url = process.env.TEST_DATABASE_URL;
  assert.match(new URL(url).pathname, /test21_/);
  const ns = 'admin_browser_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
  await pool.query('create schema ' + ns);
  process.env.RESEARCH_ADMIN_SETUP_CODE = randomUUID();
  const app = express().use('/api', express.json(), createResearchRouter(pool));
  app.use('/api', (_req, res) => res.sendStatus(404));
  app.use((req, res) => {
    const proxy = http.request(
      'http://127.0.0.1:5182' + req.url,
      { method: req.method, headers: { ...req.headers, host: '127.0.0.1:5182' } },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      },
    );
    proxy.on('error', () => res.sendStatus(502));
    req.pipe(proxy);
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const host = 'http://127.0.0.1:' + server.address().port;
  const root = host + '/api/research';
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  let p;
  try {
    const viewport = { width: 1440, height: 980 };
    const errors = [];
    async function page(name) {
      const p = await browser.newPage({ viewport });
      p.setDefaultTimeout(17000);
      p.on('pageerror', (e) => {
        console.log(e.message);
        errors.push(e.message);
      });
      p.on('response', (r) => {
        if (r.status() >= 400 && r.url().includes('/api')) console.log(r.status(), r.url().split('/api')[1]);
      });
      if (name) {
        const a = p.request;
        await a.post(root + '/account/session');
        const r = await a.post(root + '/account/register', { data: { name, password: randomUUID() } });
        assert.equal(r.status(), 200);
        p.user = (await r.json()).id;
      }
      return p;
    }
    p = await page('图集管理员');
    const a = await page('江南研究组'),
      b = await page('城市观察员'),
      guest = await page();
    const shot = async (name, target = p) => {
      await target.evaluate(() => document.fonts.ready);
      await target.waitForTimeout(420);
      await target.screenshot({ path: '../.tmp/' + name + '.png' });
    };
    const id = randomUUID(),
      scene = randomUUID(),
      schema = [
        { key: 'rate', type: 'number', label: '建成区占比', unit: '%' },
        { key: 'count', type: 'number', label: '征地批次', unit: '批' },
      ];
    const titles = [
      '南京 · 征地与建成区的空间关系',
      '南京 · 区县土地覆盖变化',
      '苏州 · 公共服务设施可达性',
      '杭州 · 街道绿地覆盖率',
      '宁波 · 道路密度与居住区',
      '无锡 · 商业中心的服务范围',
      '上海 · 城市更新片区',
      '常州 · 公园步行服务圈',
    ];
    for (let i = titles.length - 1; i >= 0; i--) {
      await pool.query(
        "insert into geocsv_research_runs(id,owner_id,binding,is_public,status,progress) values($1,$2,$3,$4,'succeeded',100)",
        [
          i ? randomUUID() : id,
          [null, a.user, b.user][i % 3],
          { title: titles[i], mode: ['join', 'spatial', 'region'][i % 3], generic: true, fields: schema },
          i % 3 === 1,
        ],
      );
    }
    for (let i = 0; i < 9; i++) {
      const x = 118.65 + 0.075 * (i % 3),
        y = 31.95 + 0.06 * Math.floor(i / 3);
      await pool.query(
        'insert into geocsv_research_units(run_id,unit_code,metrics,geom) values($1,$2,$3,st_multi(st_makeenvelope($4,$5,$6,$7,4326)))',
        [
          id,
          'a' + i,
          {
            code: 'a' + i,
            name: '研究单元 ' + (i + 1),
            rate: (i * 17 + 37) % 90,
            count: i + 22,
            area: 41,
            anchor: [x + 0.036, y + 0.03],
          },
          x,
          y,
          x + 0.075,
          y + 0.06,
        ],
      );
    }
    const snapshot = {
      run: id,
      n: 9,
      code: 'a4',
      codes: Array.from({ length: 9 }, (_, i) => 'a' + i),
      branch: 'main',
      plan: { k: 3, stat: 'mean', row: 'rate', col: 'count', metric: 'rate' },
      view: {
        color: 'rate',
        height: 'count',
        lift: 10,
        labels: false,
        palette: 'sea',
        baseMap: true,
        units: true,
        solid: false,
        provider: 'local',
      },
      camera: { center: [118.76, 32.04], zoom: 10, pitch: 0, bearing: 0 },
    };
    await pool.query(
      "insert into geocsv_story_apps(slug,title,region,chapters) values($1,'南京土地利用观察','南京',$2)",
      [scene, JSON.stringify([{ snapshot, title: '建成区与征地', text: '示例场景', docs: [] }])],
    );
    await p.goto(host + '/?studio');
    await p.getByText('更多', { exact: true }).click();
    await p.getByText('设置管理员 ↗', { exact: true }).click();
    await p.getByLabel('本机激活码').fill(process.env.RESEARCH_ADMIN_SETUP_CODE);
    await p.getByText('激活管理员', { exact: true }).click();
    const row = p.locator('tbody tr').filter({ hasText: titles[0] });
    await row.waitFor();
    await shot('admin-studies');
    await row.getByText('分配', { exact: true }).click();
    const dialog = p.locator('dialog.adm-dialog');
    await dialog.getByLabel('归属用户').selectOption(a.user);
    await dialog.getByLabel('可见范围').selectOption('yes');
    await shot('admin-assignment');
    await dialog.getByText('确认分配').click();
    await dialog.waitFor({ state: 'hidden' });
    await p.locator('.adm-main nav button').filter({ hasText: '场景应用' }).click();
    await p.locator('tbody tr').filter({ hasText: '南京土地利用观察' }).getByText('管理').click();
    await dialog.getByLabel('可见范围').selectOption('yes');
    await dialog.getByText('保存变更').click();
    await dialog.waitFor({ state: 'hidden' });
    await p.locator('.adm-main nav button').filter({ hasText: '用户管理' }).click();
    await p.getByTitle('切换深浅主题').click();
    await shot('admin-users');
    await p.locator('tbody tr').filter({ hasText: '城市观察员' }).getByText('管理').click();
    await dialog.getByLabel('账号状态').selectOption('off');
    await dialog.getByText('保存变更').click();
    await dialog.waitFor({ state: 'hidden' });
    await p.locator('tbody tr').filter({ hasText: '已停用' }).waitFor();
    assert.equal((await b.request.get(root + '/chats')).status(), 401);
    await p.locator('.adm-main nav button').filter({ hasText: '操作记录' }).click();
    await p.locator('tbody tr').filter({ hasText: '停用账号' }).waitFor();
    assert.equal((await a.request.get(root + '/admin')).status(), 403);
    await a.goto(host + '/?studio&admin');
    await a.getByText('需要管理员权限').waitFor();
    await a.goto(host + '/?studio&scenes&mine');
    await a.getByText('编辑', { exact: true }).waitFor();
    await guest.goto(host + '/?studio');
    await guest.locator('.published-studies').getByText(titles[0]).click();
    await guest.locator('.pub-body').waitFor();
    await guest.getByLabel('显示指标').selectOption('count');
    await guest.locator('.rs-map canvas.maplibregl-canvas').waitFor();
    await guest.waitForTimeout(1200);
    await shot('admin-readonly', guest);
    await guest.goto(host + '/?studio&scenes');
    await guest.getByText('南京土地利用观察', { exact: true }).waitFor();
    assert.equal(await guest.getByText('编辑', { exact: true }).count(), 0);
    await guest.getByText('南京土地利用观察', { exact: true }).click();
    await guest.getByText('建成区与征地', { exact: true }).first().waitFor();
    await guest.waitForTimeout(800);
    await shot('admin-scene', guest);
    await p.locator('.adm-main nav button').filter({ hasText: '研究案例' }).click();
    await row.getByText('管理', { exact: true }).click();
    await dialog.getByLabel('可见范围').selectOption('no');
    await dialog.getByText('保存变更').click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await guest.request.get(root + '/scenes/' + scene)).status(), 404);
    assert.equal((await guest.request.get(root + '/status?id=' + id)).status(), 404);
    assert.equal((await a.request.get(root + '/status?id=' + id)).status(), 200);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.locator('.adm-note').waitFor({ state: 'hidden' });
    await shot('admin-mobile');
    await p.locator('.adm-queue').click();
    await p.locator('.adm-batch input').check();
    assert.ok(await p.locator('.adm-scroll').evaluate((n) => n.scrollWidth <= n.clientWidth));
    await p.locator('.adm-multi').click();
    await dialog.getByLabel('归属用户').selectOption(a.user);
    await dialog.getByText('确认分配').click();
    await dialog.waitFor({ state: 'hidden' });
    await p.locator('.adm-empty').waitFor();
    assert.equal(
      (await pool.query('select count(*)::int n from geocsv_research_runs where owner_id is null')).rows[0].n,
      0,
    );
    console.log('Mobile bulk assignment passed');
    assert.deepEqual(errors, []);
    console.log(
      'Chrome: activation, transfer, publication, user disable, ordinary user, read-only visitor, scene and revocation passed',
    );
  } catch (e) {
    if (p) await p.screenshot({ path: '../.tmp/admin-error.png' });
    throw e;
  } finally {
    await browser.close();
    server.close();
    await pool.query('drop schema ' + ns + ' cascade');
    await pool.end();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
