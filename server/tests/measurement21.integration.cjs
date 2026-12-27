// Run from server/ with TEST_DATABASE_URL pointing to an isolated PostGIS test database.
// Set MEASURE_BROWSER=1 after the client production build to exercise Chrome.
const { test } = require('node:test');
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const express = require('express'),
  fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const url = process.env.TEST_DATABASE_URL;
test(
  'tiny synthetic measurements, explicit authorization and atomic version lifecycle',
  { skip: !url },
  async (t) => {
    assert.match(new URL(url).pathname, /test|tmp/i);
    const ns = 'measure21_' + randomUUID().replaceAll('-', '');
    const dir = path.resolve('../.tmp', ns);
    process.env.RESEARCH_ASSETS = path.join(dir, 'uploads');
    delete process.env.LANDSCOPE_ROOT;
    const { createResearchRouter } = require('../src/modules/research/router');
    execFileSync(process.env.MORPH_PYTHON || 'python', [
      '-B',
      '../python_engine/tests/create_measurement21_fixture.py',
      dir,
    ]);
    const db = new Pool({ connectionString: url, options: '-c search_path=' + ns + ',public' });
    await db.query('CREATE SCHEMA ' + ns);
    const app = express()
      .use('/api', express.json(), createResearchRouter(db))
      .use(express.static('../client/dist'));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(async () => {
      server.close();
      await db.query('DROP SCHEMA ' + ns + ' CASCADE');
      await db.end();
    });
    const root = 'http://127.0.0.1:' + server.address().port,
      api = root + '/api/research/';
    const a = await require('./researchSession.cjs')(server),
      b = await require('./researchSession.cjs')(server);
    async function post(endpoint, body, code = 200, user = a) {
      const r = await user(api + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      assert.equal(r.status, code, endpoint + ': ' + data.error);
      return data;
    }
    const upload = async (name, bytes = fs.readFileSync(path.join(dir, name)), status = 201) => {
      const form = new FormData();
      form.set('file', new Blob([bytes]), name);
      const r = await a(api + 'assets', { method: 'POST', body: form });
      const data = await r.json();
      assert.equal(r.status, status, data.error);
      return data;
    };
    const status = async (id) => (await a(api + 'status?id=' + id + '&excludeGeometry=1')).json();
    const terminal = async (id) => {
      for (let i = 0; i < 150; i++) {
        const result = await status(id);
        if (result.status !== 'running') return result;
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      throw Error('measurement timed out');
    };
    const n = async (id) =>
      (await db.query('select count(*)::int n from geocsv_research_units where run_id=$1', [id])).rows[0].n;
    const [boundary, roads, first, middle, last, gap, threshold, shift, degrees] = await Promise.all(
      [
        'boundary.geojson',
        'roads.geojson',
        '2018.tif',
        '2020.tif',
        '2023.tif',
        'gap2020.tif',
        'threshold2020.tif',
        'shift2020.tif',
        'degrees2020.tif',
      ].map((name) => upload(name)),
    );
    const binding = {
      title: 'synthetic_test_only',
      mode: 'compute',
      boundary: boundary.id,
      code: 'id',
      name: 'name',
      county: 'county',
      roads: roads.id,
      major: 'major',
      rasters: [first.id, middle.id, last.id],
      years: [2018, 2020, 2023],
      built: 7,
      excluded: [0, 10],
    };
    const preview = (r = middle, code = 200, extra = {}) =>
      post('run/preview', { binding: { ...binding, rasters: [first.id, r.id, last.id], ...extra } }, code);
    const start = async (review) => (await post('run', { confirmation: review.id })).runId;
    await t.test(
      'reject unconfirmed runs, unaligned grids, degree rasters, incompatible vector CRS and disjoint bounds',
      async () => {
        await post('run', {}, 409);
        await post('run', { binding }, 409);
        assert.match((await preview(shift, 400)).error, /原点/);
        assert.match((await preview(degrees, 400)).error, /坐标系|米制|投影/);
        const fc = JSON.parse(fs.readFileSync(path.join(dir, 'roads.geojson')));
        assert.match(
          (
            await upload(
              'bad.geojson',
              JSON.stringify({ ...fc, crs: { type: 'name', properties: { name: 'EPSG:3857' } } }),
              400,
            )
          ).error,
          /4326/,
        );
        for (const f of fc.features) for (const p of f.geometry.coordinates) p[0] += 2;
        const outside = await upload('outside.geojson', JSON.stringify(fc));
        assert.match((await preview(middle, 400, { roads: outside.id })).error, /不相交/);
        assert.equal((await db.query('SELECT count(*)::int n FROM geocsv_research_runs')).rows[0].n, 0);
      },
    );
    const review = await preview();
    const request = { confirmation: review.id };
    assert.equal(review.expected, 2);
    assert.equal(review.sources.length, 5);
    await post('run', request, 409, b);
    await post('run', { ...request, binding }, 409);
    const id = await start(review);
    assert.equal(id, review.id);
    await post('run', request, 409);
    const firstRun = await terminal(id);
    await t.test(
      'hand-calculated line, intersection, distance, pixel proportions and edge length match PostGIS results',
      async () => {
        assert.equal(firstRun.status, 'succeeded', firstRun.error);
        assert.equal(firstRun.progress, 100);
        assert.equal(firstRun.binding.measurement.sources[1].crs, 'EPSG:32650');
        const { rows } = await db.query(
          'select metrics,ST_SRID(geom) srid,ST_IsValid(geom) valid from geocsv_research_units where run_id=$1 order by unit_code',
          [id],
        );
        assert.equal(rows.length, 2);
        for (const row of rows) {
          assert.equal(row.srid, 4326);
          assert.ok(row.valid);
          const m = row.metrics;
          assert.equal(m.area, 0.02);
          assert.equal(m.road, 13);
          assert.equal(m.distance, 0.04);
          assert.equal(m.junction, 50);
        }
        const [A, B] = rows.map((r) => r.metrics);
        assert.deepEqual(A.series, [25, 40, 55]);
        assert.deepEqual(B.series, [0, 8, 22]);
        assert.deepEqual([A.edge, B.edge, A.shareChange, B.shareChange], [50, 0, 30, 22]);
        assert.equal((await b(api + 'status?id=' + id)).status, 404);
        await post('run/' + id + '/cancel', {}, 409);
      },
    );
    await t.test(
      'missing road classification is not treated as zero and stale input cannot launch',
      async () => {
        const fc = JSON.parse(fs.readFileSync(path.join(dir, 'roads.geojson')));
        fc.features[1].properties.major = null;
        const damaged = await upload('missing.geojson', JSON.stringify(fc));
        const opt = { roads: damaged.id };
        const result = await terminal(await start(await preview(middle, 200, opt)));
        assert.equal(result.status, 'failed');
        assert.match(result.error, /缺失/);
        assert.equal(await n(result.runId), 0);
        const stale = await preview(middle, 200, opt);
        const { rows } = await db.query('select filename from geocsv_workspace_assets where id=$1', [
          damaged.id,
        ]);
        fs.appendFileSync(path.join(dir, 'uploads', rows[0].filename), ' ');
        const rejected = await post('run', { confirmation: stale.id }, 400);
        assert.match(rejected.error, /文件发生变化/);
        assert.equal((await a(api + 'status?id=' + stale.id)).status, 404);
        assert.deepEqual((await status(id)).rows, firstRun.rows);
      },
    );
    await t.test('cancel only own active worker, no incomplete records and no concurrent run', async () => {
      const next = await preview(),
        other = await preview();
      const run = await start(next);
      await post('run/' + run + '/cancel', {}, 409, b);
      await post('run', { confirmation: other.id }, 409);
      await post('run/' + run + '/cancel', {}, 202);
      assert.equal((await terminal(run)).status, 'cancelled');
      assert.equal(await n(run), 0);
    });
    await t.test(
      'NoData uses the common mask with a 95% threshold and failed versions keep zero results',
      async () => {
        const valid = await terminal(await start(await preview(threshold)));
        assert.equal(valid.status, 'succeeded', valid.error);
        assert.equal(valid.rows[0].valid, 0.95);
        assert.equal(valid.rows[0].base, 21.05263);
        const failed = await terminal(await start(await preview(gap)));
        assert.equal(failed.status, 'failed');
        assert.match(failed.error, /90.00%/);
        assert.equal(await n(failed.runId), 0);
        assert.deepEqual((await status(id)).rows, firstRun.rows);
      },
    );
    await t.test(
      'a commit failure rolls back every inserted geometry and leaves prior results intact',
      async () => {
        await db.query(
          'CREATE FUNCTION ' +
            ns +
            ".stop_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write failure'; END; $$",
        );
        await db.query(
          'CREATE TRIGGER stop_commit BEFORE UPDATE OF status ON ' +
            ns +
            ".geocsv_research_runs FOR EACH ROW WHEN (NEW.status = 'succeeded') EXECUTE FUNCTION " +
            ns +
            '.stop_commit()',
        );
        try {
          const failed = await terminal(await start(await preview()));
          assert.equal(failed.status, 'failed');
          assert.equal(await n(failed.runId), 0);
          assert.deepEqual((await status(id)).rows, firstRun.rows);
        } finally {
          await db.query('DROP TRIGGER stop_commit ON ' + ns + '.geocsv_research_runs');
        }
      },
    );
    await t.test(
      'synthetic mixed raster set resolves the selected built-in year even in another position',
      async () => {
        const folder = path.join(dir, '.raster');
        fs.mkdirSync(folder);
        fs.copyFileSync(path.join(dir, '2018.tif'), path.join(folder, '50S_2020.tif'));
        process.env.LANDSCOPE_ROOT = dir;
        try {
          const mixed = { ...binding, rasters: ['lc2020', middle.id, last.id] };
          assert.match((await post('run/preview', { binding: mixed }, 400)).error, /2020/);
          const plan = await post('run/preview', {
            parent: id,
            binding: { ...mixed, years: [2020, 2021, 2023] },
          });
          assert.equal(plan.sources[1].width, 20);
          const result = await terminal(await start(plan));
          assert.equal(result.status, 'succeeded', result.error);
          assert.equal(result.binding.measurement.parent, id);
          assert.deepEqual(result.rows, firstRun.rows);
        } finally {
          delete process.env.LANDSCOPE_ROOT;
        }
      },
    );
    await t.test(
      'built-in practice uses the verified synthetic fixtures without creating versions or assets',
      async () => {
        const pathName = 'regions/practice';
        const snapshot = async () =>
          (
            await db.query(`SELECT (SELECT count(*) FROM geocsv_research_runs) runs,
        (SELECT count(*) FROM geocsv_research_units) units, (SELECT count(*) FROM geocsv_workspace_assets) assets`)
          ).rows[0];
        const before = await snapshot();
        const manifest = await (await a(api + pathName)).json();
        assert.equal(manifest.simulated, true);
        const read = (folder, file) => fs.readFileSync(path.resolve('..', folder, file));
        for (const { name, bytes } of Object.values(manifest.files)) {
          const sample = read('python_engine/samples/measurement', name);
          assert.equal(bytes, sample.length);
          if (name === 'major.geojson') {
            const roads = JSON.parse(read('python_engine/samples/measurement', 'roads.geojson'));
            assert.deepEqual(
              JSON.parse(sample).features,
              roads.features.filter((f) => f.properties.major === 1),
            );
            continue;
          }
          const original = read('docs/sessions/21-research-planner/synthetic_test_only', name);
          if (name.endsWith('.tif')) assert.deepEqual(sample, original);
          else assert.deepEqual(JSON.parse(sample), JSON.parse(original));
        }
        await post(pathName, { mode: 'morphology', middle: '../2020.tif' }, 400);
        await post(pathName, { mode: 'spatial', steps: ['density'], files: {} }, 400);
        await post(pathName, { mode: 'spatial', steps: [] }, 400);
        const spatial = await post(pathName, { mode: 'spatial', steps: ['density', 'nearest', 'change'] });
        assert.equal(spatial.simulated, true);
        assert.equal(spatial.epsg, 32650);
        assert.deepEqual(
          spatial.rows.map((r) =>
            [r.clip, r.length, r.density, r.nearest, r.first, r.last, r.change].map((x) =>
              Number(x.toFixed(4)),
            ),
          ),
          [
            [2, 0.26, 13, 0.04, 25, 55, 30],
            [2, 0.26, 13, 0.04, 0, 22, 22],
          ],
        );
        const one = await post(pathName, { mode: 'spatial', steps: ['last'] });
        assert.equal(one.rows[0].first, undefined);
        assert.equal(one.rows[0].last, 55);
        for (const deduplicate of [true, false]) {
          const p = await post(pathName, { mode: 'points', deduplicate });
          assert.deepEqual(
            p.rows.map((r) => r.count),
            [deduplicate ? 2 : 3, 1],
          );
          assert.deepEqual(
            p.audit.map((r) => r.status),
            ['matched', 'matched', deduplicate ? 'duplicate' : 'matched', 'ambiguous', 'outside', 'matched'],
          );
        }
        const form = (middle, http = 200) => post(pathName, { mode: 'morphology', middle }, http);
        const full = await form('middleGrid');
        assert.deepEqual(
          full.rows.map((r) => [r.base, r.edge, r.road, r.junction, r.distance, r.shareChange]),
          [
            [25, 50, 13, 50, 0.04, 30],
            [0, 0, 13, 50, 0.04, 22],
          ],
        );
        assert.ok(Math.abs((await form('threshold')).rows[0].base - 21.05263) < 0.001);
        assert.match((await form('gap', 400)).error, /90.00%/);
        assert.match((await form('shift', 400)).error, /原点|网格|对齐/);
        assert.match((await form('degrees', 400)).error, /投影|米制|坐标系/);
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual((await status(id)).rows, firstRun.rows);
      },
    );
    if (process.env.MEASURE_BROWSER === '1')
      await t.test(
        'Chrome practice, spatial selection, three-date import, preview, receipt and recovery',
        () => browser(root, dir, db, ns),
      );
  },
);

async function browser(root, dir, db, ns) {
  const { chromium } = require('playwright');
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 960 } });
  p.setDefaultTimeout(15000);
  const errors = [];
  let starts = 0;
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/research/run')) starts++;
  });
  const shot = async (label) => {
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.resolve('../.tmp/measure-' + label + '.png') });
  };
  const button = (name) => p.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const choose = async (label, name) => {
    const select = p.getByLabel(label, { exact: true });
    const opt = select.locator('option').filter({ hasText: name }).first();
    await select.selectOption(await opt.getAttribute('value'));
  };
  const review = async () => {
    await click('预览重算范围');
    await p.locator('.measure-review').waitFor();
    assert.ok(await button('确认启动重算').isDisabled());
    assert.match(await p.locator('.measure-review').innerText(), /2 个面单元/);
  };
  const launch = async () => {
    await p.locator('.measure-review input[type=checkbox]').check();
    await click('确认启动重算');
    await p.waitForURL(/receipt/);
    return new URL(p.url()).searchParams.get('run');
  };
  try {
    // Only the display pack is copied to the isolated DB to exercise the personal-copy UI.
    // No archived geometry or metrics are used in the synthetic computation.
    const { formExample } = require('../src/modules/research/shared/formArchive');
    const display = JSON.parse(fs.readFileSync('../client/dist/research/units.json', 'utf8'));
    await db.query("INSERT INTO geocsv_research_runs(id,status,progress) VALUES ($1,'succeeded',100)", [
      formExample,
    ]);
    await db.query(
      `INSERT INTO geocsv_research_units(run_id,unit_code,metrics,geom)
      SELECT $1,m->>'code',m,st_multi(st_makeenvelope(0,0,1,1,4326)) FROM jsonb_array_elements($2::jsonb) m`,
      [formExample, JSON.stringify(display.rows)],
    );
    const practice = p.locator('.mp-window[open]');
    const calculate = async () => {
      await practice.getByRole('button', { name: '开始模拟计算' }).click();
      await practice.locator('.mp-results').waitFor();
    };
    await p.goto(root + '/?studio');
    await p
      .getByRole('button', { name: /^空间测度/ })
      .first()
      .click();
    assert.ok(await button('计算并查看地图').isDisabled());
    assert.ok(await p.getByLabel('计算线长', { exact: true }).isDisabled());
    assert.ok(await p.getByLabel('按区裁剪线网', { exact: true }).isChecked());
    await p.getByLabel('最近要素距离', { exact: true }).check();
    await p.getByLabel('目标要素', { exact: true }).waitFor({ state: 'attached' });
    await p.getByLabel('最近要素距离', { exact: true }).uncheck();
    await p.getByLabel('研究名称', { exact: true }).fill('synthetic_test_only · 空间测度');
    await p.getByLabel('区域边界', { exact: true }).setInputFiles(path.join(dir, 'boundary.geojson'));
    await p.locator('.mg-form select').first().waitFor();
    await p.getByLabel('线网', { exact: true }).setInputFiles(path.join(dir, 'roads.geojson'));
    await p.locator('.rg-action:enabled').waitFor();
    await shot('spatial');
    await click('改用形态测度 →');
    await p.locator('.lib-drop button:enabled').waitFor();
    assert.equal(await p.getByLabel('研究区名称', { exact: true }).inputValue(), '');
    assert.match(await p.locator('.mg-incoming').innerText(), /2 份文件/);
    await p.getByTitle('关闭数据集库').click();
    assert.ok(await button('计算并查看地图').isEnabled());
    await click('载入模拟数据');
    await practice.getByRole('button', { name: '开始模拟计算' }).waitFor();
    await calculate();
    assert.match(await practice.innerText(), /0\.04/);
    await shot('practice-spatial');
    await click('点位归属');
    await calculate();
    assert.match(await practice.locator('.mp-results').innerText(), /重复编号/);
    await practice.getByLabel('按点位编号去重').uncheck();
    await calculate();
    assert.doesNotMatch(await practice.locator('.mp-results').innerText(), /重复编号/);
    await click('返回原配置');
    assert.equal(
      await p.getByLabel('研究名称', { exact: true }).inputValue(),
      'synthetic_test_only · 空间测度',
    );
    assert.ok(await button('计算并查看地图').isEnabled());
    const spatialResponse = p.waitForResponse((r) => r.url().endsWith('/regions/measure'));
    await click('计算并查看地图');
    assert.equal((await spatialResponse).status(), 201);
    await p.waitForURL(/run=/);
    await p.locator('.rs-state').waitFor();
    const spatialId = new URL(p.url()).searchParams.get('run');
    const saved = await db.query(
      "select metrics->(binding->'fields'->0->>'key') density from geocsv_research_units u join geocsv_research_runs r on u.run_id=r.id where r.id=$1",
      [spatialId],
    );
    assert.deepEqual(
      saved.rows.map((row) => Math.round(row.density)),
      [13, 13],
    );
    await p.goto(root + '/?studio');
    const assets = async () => (await db.query('select count(*) n from geocsv_workspace_assets')).rows[0].n;
    const baseline = await assets();
    await p
      .locator('form input[type=file]')
      .first()
      .setInputFiles(
        ['boundary.geojson', 'roads.geojson', '2018.tif', '2020.tif', '2023.tif'].map((x) =>
          path.join(dir, x),
        ),
      );
    await p.locator('.lib-drop button:enabled').waitFor();
    assert.equal(await assets(), baseline);
    await click('确认导入这些文件');
    await p.locator('.lib-form footer [role]').filter({ hasText: /新增/ }).waitFor({ timeout: 45000 });
    await choose('基期栅格', '2018.tif');
    await choose('中期栅格', /^2020\.tif/);
    await choose('末期栅格', '2023.tif');
    await p.getByLabel('建成类别', { exact: true }).fill('7');
    await review();
    assert.equal(starts, 0);
    await p.goto(root + '/?studio&example');
    await click('运行形态测度');
    await click('载入模拟数据');
    await calculate();
    assert.equal(await practice.locator('.mp-results tbody tr').count(), 6);
    await shot('practice-form');
    await practice.getByLabel('模拟中期影像').selectOption('gap');
    await click('开始模拟计算');
    await practice.getByRole('alert').waitFor();
    assert.match(await practice.innerText(), /90.00%/);
    await click('返回原配置');
    await click('改用空间测度 →');
    await p.locator('.mg-form').waitFor();
    await click('取消');
    await button('配置数据与重算范围').waitFor();
    assert.equal(starts, 0);
    await p.goto(root + '/?studio&example');
    await click('分析流程');
    await p.getByRole('button', { name: /^打开流程画布/ }).click();
    await click('创建个人副本并打开画布');
    await p.waitForURL(/&flow/);
    const parent = new URL(p.url()).searchParams.get('run');
    assert.ok(parent && parent !== formExample);
    await p.goto(root + '/?studio&run=' + parent);
    await p.locator('.rs-state').filter({ hasText: '个人副本' }).waitFor();
    await click('运行形态测度');
    await click('配置数据与重算范围');
    await p.locator('.lib-drop button:enabled').waitFor();
    assert.equal(starts, 0);
    await p
      .locator('.lib-drop input')
      .setInputFiles(
        ['boundary.geojson', 'roads.geojson', '2018.tif', '2020.tif', '2023.tif', 'gap2020.tif'].map((x) =>
          path.join(dir, x),
        ),
      );
    await p.locator('.lib-form footer [role]').filter({ hasText: /新增/ }).waitFor({ timeout: 45000 });
    await p.locator('.lib-drop button:enabled').waitFor();
    await choose('边界面', 'boundary.geojson');
    await choose('车行道路', 'roads.geojson');
    await choose('基期栅格', '2018.tif');
    await choose('中期栅格', /^2020\.tif/);
    await choose('末期栅格', '2023.tif');
    await p.getByLabel('研究区名称').fill('synthetic_test_only · 两个矩形');
    await review();
    await click('返回修改');
    await review();
    assert.equal(starts, 0);
    assert.ok((await p.locator('.measure-review').innerText()).includes(parent));
    await shot('preview');
    const id = await launch();
    await p.getByText('形态测度已完成').waitFor();
    assert.equal(starts, 1);
    await p.reload();
    await p.getByText('形态测度已完成').waitFor();
    assert.match(await p.locator('.measure-note').innerText(), /2 个单元/);
    await shot('complete');
    await p.getByText('打开此版本').click();
    await p.locator('.rs-state a').waitFor();
    assert.ok((await p.locator('.rs-state a').getAttribute('href')).includes(id));
    const copies = await db.query(
      'select run_id,count(*)::int n from geocsv_research_units where run_id=ANY($1::uuid[]) group by run_id',
      [[formExample, parent]],
    );
    assert.deepEqual(
      copies.rows.map((x) => x.n),
      [122, 122],
    );
    await p.setViewportSize({ width: 2400, height: 960 });
    await click('单元明细');
    const detail = p.locator('.rs-dock .ag-center-cols-container .ag-row');
    await detail.nth(1).locator('[col-id="shareChange"]').waitFor();
    const cells = await detail.evaluateAll((rows) =>
      rows.map((row) =>
        ['base', 'edge', 'road', 'junction', 'distance', 'shareChange'].map((key) =>
          Number(row.querySelector('[col-id="' + key + '"]').innerText),
        ),
      ),
    );
    assert.deepEqual(cells, [
      [25, 50, 13, 50, 0.04, 30],
      [0, 0, 13, 50, 0.04, 22],
    ]);
    await p.waitForTimeout(350);
    const clipped = await p
      .locator('.rs-dock .ag-header-cell-text')
      .evaluateAll((labels) =>
        labels
          .filter(
            (label) =>
              label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1,
          )
          .map((label) => label.innerText),
      );
    assert.deepEqual(clipped, []);
    await p.locator('.rs-dock').screenshot({ path: path.resolve('../.tmp/measure-metrics.png') });
    await p.setViewportSize({ width: 1440, height: 960 });
    await click('指标与模型');
    await click('配置数据与重算范围');
    await p.locator('.lib-drop button:enabled').waitFor();
    await choose('中期栅格', 'gap2020.tif');
    await review();
    assert.ok((await p.locator('.measure-review').innerText()).includes(id));
    const failed = await launch();
    assert.notEqual(failed, id);
    await p.getByText('形态测度未完成').waitFor();
    assert.match(await p.locator('.measure-note').innerText(), /90.00%/);
    await shot('failure');
    await click('返回数据集库');
    await click('运行记录');
    await p
      .locator('a[href*="' + id + '"]')
      .filter({ hasText: /已完成/ })
      .click();
    await p.getByText('形态测度已完成').waitFor();
    assert.equal(starts, 2);
    // Give Chrome a deterministic cancellation window on a sub-second fixture.
    // The delay is confined to this test schema. The real API, worker and lock are used.
    await db.query(
      `CREATE FUNCTION ` +
        ns +
        `.delay_progress() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(3); RETURN NEW; END; $$`,
    );
    await db.query(
      `CREATE TRIGGER delay_progress BEFORE UPDATE OF progress ON ` +
        ns +
        `.geocsv_research_runs
      FOR EACH ROW WHEN (NEW.progress=20) EXECUTE FUNCTION ` +
        ns +
        `.delay_progress()`,
    );
    await click('返回数据集库');
    await p.locator('.lib-drop button:enabled').waitFor();
    await review();
    const cancelled = await launch();
    await button('取消本次计算').waitFor();
    await p.getByText(/15%.*投影道路/).waitFor();
    await shot('progress');
    await click('取消本次计算');
    await p.getByText('已取消测度').waitFor();
    assert.equal(starts, 3);
    const records = await db.query(
      'SELECT run_id,count(*)::int n FROM geocsv_research_units WHERE run_id=ANY($1::uuid[]) GROUP BY run_id',
      [[id, failed, cancelled]],
    );
    assert.deepEqual(records.rows, [{ run_id: id, n: 2 }]);
    // Copy synthetic rows into an older-style record with no input binding.
    const legacy = randomUUID();
    await db.query(
      `INSERT INTO geocsv_research_runs(id,status,progress,owner_id,completed_at)
      SELECT $1,status,progress,owner_id,completed_at FROM geocsv_research_runs WHERE id=$2`,
      [legacy, id],
    );
    await db.query(
      `INSERT INTO geocsv_research_units SELECT $1,unit_code,metrics,geom FROM geocsv_research_units WHERE run_id=$2`,
      [legacy, id],
    );
    await click('返回数据集库');
    await click('运行记录');
    await p.locator('a[href*="' + legacy + '"]').click();
    await p.getByText('形态测度已完成').waitFor();
    assert.match(await p.locator('.measure-note').innerText(), /历史版本未记录/);
    const fixture = path.resolve('../docs/sessions/21-research-planner/synthetic_test_only');
    await p.goto(root + '/?studio');
    await p.getByRole('button', { name: /区域统计.*点位落面/ }).click();
    await p.getByLabel('区域边界', { exact: true }).setInputFiles(path.join(fixture, 'areas.geojson'));
    await p.getByLabel('点位数据', { exact: true }).setInputFiles(path.join(fixture, 'points.geojson'));
    await click('核对字段');
    await p.getByLabel('研究名称').fill('synthetic_test_only · 点位落面');
    await p.getByLabel(/包含边界上的点/).check();
    await click('计算并查看地图');
    await p.locator('.rg-summary').waitFor();
    assert.match(await p.locator('.rg-summary').innerText(), /3\s*\/\s*6 条已归属/);
    await p.getByRole('button', { name: /需核对 3 条/ }).click();
    await p.getByLabel('记录范围').selectOption('');
    await p.locator('dialog details summary').nth(5).waitFor();
    assert.deepEqual(await p.locator('dialog details summary span').allInnerTexts(), [
      '已归属',
      '已归属',
      '重复编号',
      '多区重叠',
      '未落入区域',
      '已归属',
    ]);
    await shot('points');
    assert.equal(starts, 3);
    assert.deepEqual(errors, []);
  } catch (e) {
    console.log(p.url(), errors, (await p.locator('body').innerText()).slice(-690));
    await shot('error');
    throw e;
  } finally {
    await b.close();
  }
}
