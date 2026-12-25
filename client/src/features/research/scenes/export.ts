import type { Map as GLMap } from 'maplibre-gl';
import type { Content } from './analysis';
import type { Story } from './model';
function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function brief(app: Story, data: Content) {
  const { c, a, b, alt, facts, lines } = data;
  const body = [
    '# ' + app.title,
    app.region + ' · v' + app.revision,
    '## ' + c.title,
    c.text,
    ...facts.map(([label, x]) => '- ' + label + '　' + x),
    ...lines,
    ...[a, b, alt].flatMap((p, i) =>
      p
        ? [
            '### ' + (data.titles[i] || p.tags),
            ...p.method.map((t) => '- ' + t),
            '镜头与分级',
            '```json',
            JSON.stringify({ camera: p.s.camera, plan: p.s.plan, view: p.s.view }, null, 2),
            '```',
          ]
        : [],
    ),
    ...(c.docs ?? []).map((d) => d.title + ' · ' + d.source + ' · 第 ' + d.page + ' 页'),
    location.href,
  ];
  download(
    new Blob(['\ufeff' + body.join('\n\n')], { type: 'text/markdown;charset=utf-8' }),
    c.title + '.md',
  );
}
export async function png(app: Story, data: Content, maps: Set<GLMap>, element: HTMLElement) {
  const frames = [...maps].sort(
    (a, b) => a.getContainer().getBoundingClientRect().x - b.getContainer().getBoundingClientRect().x,
  );
  if (!frames.length) throw Error('请等待地图载入');
  const canvas = document.createElement('canvas'),
    g = canvas.getContext('2d')!;
  const width = frames.reduce((n, m) => n + m.getContainer().clientWidth, 0);
  const ratio = Math.min(
    3,
    Math.max(2, 2600 / width),
    4000 / width,
    3600 / frames[0].getContainer().clientHeight,
  );
  // Interleaved deck.gl and MapLibre must see the same browser pixel ratio.
  // Enlarge both CSS viewports, preserving the extent via an equivalent zoom.
  const old = frames.map((m) => ({
    css: m.getContainer().style.cssText,
    zoom: m.getZoom(),
    width: m.getContainer().clientWidth,
    height: m.getContainer().clientHeight,
  }));
  const factor = Math.max(1, ratio / window.devicePixelRatio);
  try {
    await Promise.all(
      frames.map(
        (m, i) =>
          new Promise<void>((ok, fail) => {
            const timer = setTimeout(() => fail(Error('地图尚未完成渲染')), 16000);
            m.stop();
            const box = m.getContainer();
            Object.assign(box.style, {
              width: Math.round(old[i].width * factor) + 'px',
              height: Math.round(old[i].height * factor) + 'px',
              transform: 'scale(' + 1 / factor + ')',
              transformOrigin: 'top left',
            });
            m.resize({ resizing: true });
            m.jumpTo({ zoom: old[i].zoom + Math.log2(factor) }, { synced: true });
            m.once('render', () =>
              m.once('idle', () => {
                clearTimeout(timer);
                ok();
              }),
            );
            m.triggerRepaint();
            requestAnimationFrame(() => requestAnimationFrame(() => m.triggerRepaint()));
          }),
      ),
    );
    canvas.width = frames.reduce((n, m) => n + m.getCanvas().width, 0);
    const top = 165,
      h = frames[0].getCanvas().height;
    canvas.height = h + top + 220;
    g.fillStyle = '#0e2236';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#91ddde';
    g.font = '27px sans-serif';
    g.fillText('GeoCSV     /     ' + app.region + '      ' + app.title, 54, 54, canvas.width - 100);
    g.fillStyle = 'white';
    g.font = 'bold 50px sans-serif';
    g.fillText(data.c.title, 52, 122, canvas.width - 100);
    let offset = 0;
    for (const [i, m] of frames.entries()) {
      const src = m.getCanvas(),
        p = i ? data.b! : data.a;
      g.drawImage(src, offset, top);
      const rect = src.getBoundingClientRect(),
        r = src.width / rect.width;
      for (const el of m.getContainer().querySelectorAll<HTMLElement>('.geo-label span')) {
        if (getComputedStyle(el).visibility === 'hidden' || !el.offsetWidth) continue;
        const b = el.getBoundingClientRect();
        g.font = 'bold ' + Math.round(12 * r) + 'px sans-serif';
        g.lineWidth = 4;
        g.strokeStyle = 'white';
        g.fillStyle = '#21394f';
        g.strokeText(el.innerText, offset + (b.x - rect.x) * r, top + (b.bottom - rect.y) * r);
        g.fillText(el.innerText, offset + (b.x - rect.x) * r, top + (b.bottom - rect.y) * r);
      }
      const title = data.titles[i] ?? p.tags;
      g.fillStyle = '#0e2236';
      g.font = 'bold 28px sans-serif';
      g.fillRect(offset + 25, top + 25, g.measureText(title).width + 38, 62);
      g.fillStyle = 'white';
      g.fillText(title, offset + 44, top + 66);
      let x = offset + 42;
      for (const [color, v] of p.legend) {
        g.fillStyle = color;
        g.fillRect(x, top + h + 32, 26, 26);
        g.fillStyle = 'white';
        g.font = '24px sans-serif';
        g.fillText(v, x + 36, top + h + 55);
        x += 62 + g.measureText(v).width;
      }
      offset += src.width;
    }
    g.fillStyle = 'white';
    g.font = '30px sans-serif';
    g.fillText(data.facts.map((f) => f.join(' ')).join('     /     '), 45, top + h + 117, canvas.width - 90);
    g.fillStyle = '#b9c5d3';
    g.font = '22px sans-serif';
    const credit = element.querySelector('.rs-credit')?.textContent || '© OpenStreetMap';
    g.fillText(
      credit +
        '    /    ' +
        frames.map((_, i) => [data.a, data.b][i]!.s.run + ' · z ' + old[i].zoom.toFixed(2)).join('   /   '),
      45,
      top + h + 179,
      canvas.width - 90,
    );
    const file = await new Promise<Blob | null>((ok) => canvas.toBlob(ok));
    if (!file) throw Error('图版生成失败');
    download(file, data.c.title + '.png');
  } finally {
    frames.forEach((m, i) => {
      m.getContainer().style.cssText = old[i].css;
      m.resize({ resizing: true });
      m.jumpTo({ zoom: old[i].zoom }, { synced: true });
    });
  }
}
