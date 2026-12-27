const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    p.on('dialog', (d) => d.accept());
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto((process.env.RESEARCH_HOST || 'http://127.0.0.1:5179') + '/?studio');
    await p.locator('.search-task input').fill('分析业务事件表匹配');
    await p.locator('.search-task button').click();
    await p.getByLabel('方案标题').waitFor({ timeout: 40000 });
    await p.getByText('编辑步骤', { exact: true }).click();
    const check = (t) => p.locator('.guide-options label').filter({ hasText: t }).locator('input');
    await check('按事件键上卷去重').check();
    await check('全量与同源双尺度相关对照').check();
    assert.equal(await check('事件表按编码挂接').isChecked(), true);
    const polygon = (code, x, road_density) => ({
      type: 'Feature',
      properties: { code, name: code, road_density },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, 30],
            [x + 0.01, 30],
            [x + 0.01, 30.01],
            [x, 30.01],
            [x, 30],
          ],
        ],
      },
    });
    const child = Array.from({ length: 6 }, (_, i) => polygon('c' + i, 100 + i * 0.01, i + 1));
    const parent = Array.from({ length: 3 }, (_, i) => polygon('p' + i, 100 + i * 0.02, (i + 1) * 2));
    const files = [
      ['统计单元边界', 'areas.geojson', JSON.stringify({ type: 'FeatureCollection', features: child })],
      [
        '业务事件表',
        'events.csv',
        'event_id,code,parent_code\nE1,c0,p0\nE1,c1,p0\nE2,c2,p1\nE3,c4,p2\nE4,missing,p2',
      ],
      [
        '上级统计单元边界',
        'parents.geojson',
        JSON.stringify({ type: 'FeatureCollection', features: parent }),
      ],
    ];
    for (const [label, name, content] of files) {
      const row = p.locator('.guide-role').filter({ has: p.getByText(label, { exact: true }) });
      await row
        .locator('input[type=file]')
        .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) });
      await row.getByText(/已绑定/).waitFor();
    }
    await p.getByLabel('子级数值对照指标').selectOption('road_density');
    await p.getByLabel('上级数值对照指标').selectOption('road_density');
    await p.locator('.prep-approval input').check();
    await p.getByText('确认并运行', { exact: true }).click();
    await p.waitForSelector('a.guide-result,.guide-content [role=alert]', { timeout: 90000 });
    const text = await p.locator('.guide-content').innerText();
    console.log(text.slice(-900));
    assert.equal(await p.locator('a.guide-result').count(), 3);
    assert.match(text, /road_density/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
