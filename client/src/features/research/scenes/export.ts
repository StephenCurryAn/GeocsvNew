import type { Map as GLMap } from 'maplibre-gl';
import { WebMercatorViewport } from '@deck.gl/core';
import { elevationModel } from '../height';
import type { Content, Plate } from './analysis';
import type { Story } from './model';
import { drawFrame, frameFont, hasGraticule, selectLabels, type Rect } from './cartography';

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

type Label = Rect & { text: string; water?: boolean; selected?: boolean };
const waters = [
  { name: 'Lake Michigan', at: [-87.59, 41.94] as [number, number] },
  { name: '莱州湾', at: [119.25, 37.42] as [number, number] },
];
// MapLibre's canvas excludes DOM annotations. Draw only the labels that fit
// the exported view, using the same geographic anchors as the study.
export function exportLabels(ctx: CanvasRenderingContext2D, map: GLMap, p: Plate, dark: boolean, scale = 1) {
  if (!p.s.view.labels) return;
  const el = map.getContainer(),
    w = el.clientWidth / scale,
    h = el.clientHeight / scale;
  const ui = frameFont(el, '--font-ui-sans', 'Arial, sans-serif');
  const serif = frameFont(el, '--font-atlas-serif', 'Georgia, serif');
  ctx.save();
  ctx.scale(scale, scale);
  const labels: Label[] = [];
  const inset = hasGraticule(map.getPitch()) ? 31 : 5;
  const bounds = { x: inset, y: inset, w: w - 2 * inset, h: h - 2 * inset };
  const occupied: Rect[] = [{ x: w - inset - 134, y: h - inset - 52, w: 134, h: 52 }];
  ctx.font = 'italic 17px ' + serif;
  for (const water of waters) {
    const raw = map.project(water.name === 'Lake Michigan' && p.s.view.solid ? [-87.51, 41.94] : water.at),
      pt = { x: raw.x / scale, y: raw.y / scale },
      tw = ctx.measureText(water.name).width;
    labels.push({ x: pt.x - tw / 2 - 4, y: pt.y - 11, w: tw + 8, h: 22, text: water.name, water: true });
  }
  ctx.font = '12px ' + ui;
  const hh = new Set(
    p.rows.filter((u) => /^(HH|LL|HL|LH)$/.test(p.topic?.clusters[u.code] ?? '')).map((u) => u.code),
  );
  const rows = [...p.rows].sort(
    (a, b) =>
      Number(b.code === p.focus.code) - Number(a.code === p.focus.code) ||
      Number(p.topic?.clusters[b.code] === 'HH') - Number(p.topic?.clusters[a.code] === 'HH') ||
      Number(hh.has(b.code)) - Number(hh.has(a.code)) ||
      (b.area || 0) - (a.area || 0),
  );
  const water = selectLabels(labels, bounds, occupied);
  occupied.push(...water);
  const units: Label[] = [];
  const center = map.getCenter();
  const viewport = p.s.view.solid
    ? new WebMercatorViewport({
        width: el.clientWidth,
        height: el.clientHeight,
        longitude: center.lng,
        latitude: center.lat,
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      })
    : undefined;
  const elevation = elevationModel({ pack: p.pack, view: p.s.view });
  for (const u of rows) {
    const raw = map.project(u.anchor);
    const ground = viewport?.project([u.anchor[0], u.anchor[1], 0]);
    const top = viewport?.project([u.anchor[0], u.anchor[1], elevation(u)]);
    const pt = {
      x: (raw.x + (top && ground ? top[0] - ground[0] : 0)) / scale,
      y: (raw.y + (top && ground ? top[1] - ground[1] : 0)) / scale,
    };
    if (
      !Number.isFinite(pt.x) ||
      !Number.isFinite(pt.y) ||
      pt.x < inset ||
      pt.x > w - inset ||
      pt.y < inset ||
      pt.y > h - inset
    )
      continue;
    const text = /^[A-Z ]+$/.test(u.name)
      ? u.name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
      : u.name;
    const tw = ctx.measureText(text).width;
    units.push({
      x: pt.x - tw / 2 - 3,
      y: pt.y - 8,
      w: tw + 6,
      h: 16,
      text,
      selected: u.code === p.focus.code,
    });
  }
  const visible = [
    ...water,
    ...selectLabels(units, bounds, occupied).slice(0, Math.max(8, Math.min(22, Math.floor((w * h) / 36000)))),
  ];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const item of visible) {
    ctx.font = item.water ? 'italic 17px ' + serif : (item.selected ? '500 12px ' : '12px ') + ui;
    ctx.fillStyle = item.water ? (dark ? '#b4cfdb' : '#426b80') : dark ? '#eeeae2' : '#253441';
    ctx.strokeStyle = dark ? 'rgba(18,26,36,.85)' : 'rgba(246,244,238,.9)';
    ctx.lineWidth = item.water ? 2 : 3;
    const x = item.x + item.w / 2,
      y = item.y + item.h / 2;
    ctx.strokeText(item.text, x, y);
    ctx.fillText(item.text, x, y);
  }
  ctx.restore();
}

function lines(ctx: CanvasRenderingContext2D, text: string, max: number) {
  const out: string[] = [];
  let line = '';
  for (const ch of text) {
    if (line && ctx.measureText(line + ch).width > max) {
      out.push(line);
      line = '';
    }
    line += ch;
  }
  if (line) out.push(line);
  return out;
}
export async function png(app: Story, data: Content, maps: Set<GLMap>, element: HTMLElement) {
  const frames = [...maps].sort(
    (a, b) => a.getContainer().getBoundingClientRect().x - b.getContainer().getBoundingClientRect().x,
  );
  if (!frames.length) throw Error('请等待地图载入');
  await document.fonts.ready;
  const dark = !!element.closest('.dark');
  const canvas = document.createElement('canvas'),
    g = canvas.getContext('2d')!;
  const width = frames.reduce((n, m) => n + m.getContainer().clientWidth, 0);
  const ratio = Math.min(
    3,
    Math.max(2, 2600 / width),
    4000 / width,
    3600 / frames[0].getContainer().clientHeight,
  );
  const old = frames.map((m) => ({
    css: m.getContainer().style.cssText,
    zoom: m.getZoom(),
    width: m.getContainer().clientWidth,
    height: m.getContainer().clientHeight,
  }));
  // Enlarge MapLibre's CSS viewport and adjust zoom by the same factor.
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
    // Compose in original CSS pixels and scale once to the rendered resolution.
    const scale = frames[0].getCanvas().width / old[0].width;
    const h = old[0].height,
      top = 112,
      legendH = 78;
    const mono = frameFont(element, '--font-carto-mono', 'Consolas, monospace');
    const serif = frameFont(element, '--font-atlas-serif', 'Georgia, serif');
    const ui = frameFont(element, '--font-ui-sans', 'Arial, sans-serif');
    const paper = dark ? '#121a24' : '#f6f4ee',
      ink = dark ? '#eae6df' : '#1b2430',
      rule = dark ? '#516273' : '#bcb5a7';
    const facts = data.facts.map((f) => f.join('  ')).join('     /     ');
    const source = [
      ...new Set(
        Array.from(element.querySelectorAll('.rs-credit'))
          .map((e) => e.textContent || '')
          .filter(Boolean),
      ),
    ].join('  /  ');
    // Keep long identifiers and raw cut points in the accompanying Markdown.
    const plates = [data.a, data.b, data.alt].filter((p): p is Plate => !!p);
    const sources = [
      ...new Set(plates.flatMap((p) => [p.method[0], ...p.method.filter((m) => /^(台账|Esri)/.test(m))])),
    ];
    const refs = plates.map((p, j) => {
      const name = data.c.kind === 'form' ? ['三分位', '四分位'][j] : data.titles[j] || p.tags;
      const testing = p.method.find((m) => /^(queen|rook)/i.test(m));
      return [
        name,
        'n = ' + p.rows.length.toLocaleString('zh-CN'),
        testing ?? p.method[2],
        ...(p.s.view.solid ? p.method.filter((m) => m.startsWith('高度')) : []),
        '运行 ' + p.s.run.slice(0, 8) + (p.s.artifact ? ' · 结果 ' + p.s.artifact.slice(0, 8) : ''),
      ].join('　');
    });
    const notes = [
      ['统计摘要', facts],
      ...refs.map((ref, i) => [i ? '' : '分析口径', ref]),
      ['数据来源', sources.join('　·　')],
      ['投影与底图', ['Web Mercator (EPSG:3857)　/　WGS 84', source].filter(Boolean).join('　·　')],
    ];
    const gap = Math.min(104, Math.max(width * 0.17, 55));
    const foot = notes.flatMap(([label, content], i) => {
      g.font = (i === 0 ? '500 13px ' : '12px ') + (i === 0 ? mono : ui);
      return lines(g, content, width - 64 - gap).map((line, j) => ({ label: j ? '' : label, line, i }));
    });
    const totalH = top + h + legendH + 28 + foot.length * 23 + 22;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(totalH * scale);
    g.scale(scale, scale);
    g.fillStyle = paper;
    g.fillRect(0, 0, width, totalH);
    g.fillStyle = ink;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.font = '12px ' + mono;
    const chapterIndex = app.chapters.indexOf(data.c) + 1;
    g.fillText(
      'GeoCSV   /   ATLAS   ·   PLATE ' + String(chapterIndex).padStart(2, '0') + '   /   ' + app.region,
      32,
      27,
      width - 64,
    );
    g.font = '30px ' + serif;
    g.fillText(data.c.title, 32, 68, width - 64);
    g.font = '13px ' + ui;
    g.fillText(app.title, 32, 91, width - 64);
    g.strokeStyle = rule;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(32, 103);
    g.lineTo(width - 32, 103);
    g.stroke();
    let offset = 0;
    for (const [i, m] of frames.entries()) {
      const p = i ? data.b! : data.a,
        src = m.getCanvas(),
        box = m.getContainer(),
        ow = old[i].width,
        oh = old[i].height;
      g.drawImage(src, offset, top, ow, oh);
      g.save();
      g.translate(offset, top);
      g.scale(ow / box.clientWidth, oh / box.clientHeight);
      exportLabels(g, m, p, dark, box.clientWidth / ow);
      drawFrame(g, m, dark, box.clientWidth / ow);
      g.restore();
      g.fillStyle = ink;
      g.font = '14px ' + serif;
      const title = data.titles[i];
      const legendTitle = !title || p.tags.includes(title) ? p.tags : title + ' · ' + p.tags;
      g.fillText(legendTitle, offset + 24, top + h + 22, ow - 48);
      const entries = p.legend;
      const span = Math.max(0, ow - 48) / Math.max(1, entries.length);
      g.font = '11px ' + mono;
      g.textAlign = 'left';
      let last = offset + 24;
      entries.forEach(([color, v], j) => {
        const x = offset + 24 + j * span;
        g.fillStyle = color;
        g.fillRect(x, top + h + 33, span, 10);
        g.fillStyle = ink;
        const fixed = p.s.view.color === 'shareChange' && !p.s.view.grading;
        if (p.topic || fixed) {
          const tw = g.measureText(v).width;
          if (tw < span - 4) g.fillText(v, x + (span - tw) / 2, top + h + 60);
        } else if (j < entries.length - 1) {
          const tw = g.measureText(v).width,
            edge = x + span;
          g.fillRect(edge - 0.5, top + h + 43, 1, 4);
          if (edge - tw >= last + 3) {
            g.fillText(v, edge - tw, top + h + 62);
            last = edge;
          }
        }
      });
      offset += ow;
    }
    const y = top + h + legendH;
    g.strokeStyle = rule;
    g.beginPath();
    g.moveTo(32, y);
    g.lineTo(width - 32, y);
    g.stroke();
    g.font = '12px ' + ui;
    g.fillStyle = ink;
    foot.forEach(({ label, line, i }, j) => {
      const baseline = y + 26 + j * 23;
      g.fillStyle = dark ? '#c5a17a' : '#8d472f';
      g.font = '550 12px ' + ui;
      g.fillText(label, 32, baseline, gap - 8);
      g.fillStyle = ink;
      g.font = (i === 0 ? '500 13px ' : '12px ') + (i === 0 ? mono : ui);
      g.fillText(line, 32 + gap, baseline, width - 64 - gap);
    });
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
