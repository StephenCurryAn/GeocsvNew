// Run against a local research checkout with Playwright, Chrome and MORPH_PYTHON.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5182';
const file = (name, content) => ({
  name,
  mimeType: 'application/octet-stream',
  buffer: Buffer.from(content),
});
function raster(last) {
  const bytes = execFileSync(process.env.MORPH_PYTHON || 'python', [
    '-c',
    String.raw`
import numpy as np,sys
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds
from rasterio.warp import transform_bounds
with MemoryFile() as f:
    with f.open(driver='GTiff',width=16,height=4,count=1,dtype='uint8',crs='EPSG:3857',transform=from_bounds(*transform_bounds('EPSG:4326','EPSG:3857',118,32,118.04,32.01),16,4)) as dst:
        grid=np.ones((4,16),dtype='uint8')
        for j in range(4):
            grid[:,4*j:4*j+(4 if int(sys.argv[1]) else j)]=7
        dst.write(grid,1)
    sys.stdout.buffer.write(f.read())
`,
    String(last),
  ]);
  return file('grid' + last + '.tif', bytes);
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    p.on('dialog', (d) => d.accept());
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const ask = async (q) => {
      const input = p.locator('#guide-question');
      await input.fill(q);
      await Promise.all([
        p.waitForResponse((r) => r.url().endsWith('/guide/plan'), { timeout: 40000 }),
        input.press('Enter'),
      ]);
      await p.locator('.guide-title').waitFor({ timeout: 40000 });
    };
    const attach = async (label, f) => {
      const row = p.locator('.guide-role').filter({ has: p.getByText(label, { exact: true }) });
      await row.locator('input[type=file]').setInputFiles(f);
      await row.getByText(/已绑定/).waitFor();
    };
    const execute = async () => {
      await p.getByLabel('方案标题').fill('Session 21 合成数据验收');
      await p.locator('.prep-approval input').check();
      await p.getByText('确认并运行', { exact: true }).click();
      await p.locator('a.guide-result,[role=alert]').first().waitFor({ timeout: 60000 });
      const text = await p.locator('a.guide-result,[role=alert]').first().innerText();
      console.log(text);
      assert.match(text, /命中 7\/8 条 · 漏配 1 条/);
      return text;
    };
    await p.goto(host + '/?studio');
    await p.locator('.search-task input').fill('我想知道南京市的征地和建成区的关系');
    await p.locator('.search-task button').click();
    await p.getByLabel('方案标题').waitFor({ timeout: 40000 });
    assert.equal(await p.locator('.guide-role').count(), 3);
    assert.ok(await p.getByText('确认并运行', { exact: true }).isDisabled());
    const features = Array.from({ length: 4 }, (_, i) => {
      const x = 118 + i * 0.01;
      return {
        type: 'Feature',
        properties: { code: 'c' + i, name: 'unit' + i },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [x, 32],
              [x + 0.01, 32],
              [x + 0.01, 32.01],
              [x, 32.01],
              [x, 32],
            ],
          ],
        },
      };
    });
    await attach(
      '统计单元边界',
      file('areas.geojson', JSON.stringify({ type: 'FeatureCollection', features })),
    );
    await attach(
      '征地批次台账',
      file('events.csv', 'event_id,code\nE1,c1\nE1,c1\nE1,c2\nE2,c2\nE3,c3\nE4,c3\nE5,c3\nE6,missing'),
    );
    await attach('单期分类栅格', raster(0));
    await p.getByLabel('目标类别编码').fill('7');
    assert.match(await execute(), /基期分类占比 × 事件关联密度 · n=4 · r=1.000 · ρ=1.000/);
    await ask('改为两期变化，按记录计数');
    await attach('末期分类栅格', raster(1));
    assert.match(await execute(), /分类占比变化 × 命中记录 · n=4 .*ρ=-0.949/);
    await p.locator('a.guide-result').click();
    await p.getByRole('button', { name: '研究规划', exact: true }).click();
    await p.getByText('返回工作台').waitFor();
    await p.locator('.gp-list button').filter({ hasText: '南京市' }).first().click();
    await p.getByText('使用当前边界').click();
    await p.getByText(/已绑定 · 当前研究边界/).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
