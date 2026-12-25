import { useEffect, useRef, useState } from 'react';
import type { Map as GLMap } from 'maplibre-gl';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { StudioMap } from '../StudioMap';
import { getStory, type Entry } from './model';
import { plate, type Plate } from './analysis';
import { coordinateLabel, edgeTicks, selectLabels } from './cartography';
type Cover = { src: string; extent: string };
function extent([x, y, X, Y]: number[]) {
  const label = (n: number, lng: boolean) => coordinateLabel(Math.round(60 * n) / 60, lng, 1 / 60);
  return label(x, true) + ' – ' + label(X, true) + '　/　' + label(y, false) + ' – ' + label(Y, false);
}
function studyExtent(p: Plate) {
  if (p.pack.bounds) return p.pack.bounds;
  // The local perspective uses a preset camera, so that pack omits the usual fit bounds.
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  for (const { geometry: g } of p.pack.features) {
    for (const polygon of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      for (const [lon, lat] of polygon[0] ?? []) {
        west = Math.min(west, lon);
        east = Math.max(east, lon);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
    }
  }
  return [west, south, east, north];
}
// Same local hydrography, land and transport layers as the map, with the labels reset for a small print size.
function printCover(map: GLMap, p: Plate, dark: boolean): Cover {
  const sheet = document.createElement('canvas');
  const w = (sheet.width = 1184),
    h = (sheet.height = 800);
  const g = sheet.getContext('2d')!;
  g.drawImage(map.getCanvas(), 0, 0, w, h);
  const ink = dark ? '#f1ebde' : '#283844';
  const water = dark ? '#b4d2dd' : '#446980';
  const serif = getComputedStyle(map.getContainer()).getPropertyValue('--font-atlas-serif');
  const sans = getComputedStyle(map.getContainer()).getPropertyValue('--font-ui-sans');
  const notes: { name: string; at: [number, number]; sea?: boolean }[] = [
    { name: 'Lake Michigan', at: [-87.548, 41.951], sea: true },
    { name: '莱 州 湾', at: [119.48, 37.47], sea: true },
  ];
  if (!p.pack.bounds)
    notes.push(
      { name: '淄博', at: [118.04, 36.82] },
      { name: '莱州', at: [119.94, 37.18] },
      { name: '青岛', at: [120.38, 36.08] },
    );
  if (!p.s.view.solid)
    for (const u of p.hh.slice(0, 12))
      notes.push({ name: u.name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()), at: u.anchor });
  const labels = notes.map((n) => {
    const point = map.project(n.at);
    const font = n.sea ? 'italic 37px ' + serif : '500 25px ' + sans;
    g.font = font;
    const tw = g.measureText(n.name).width + 16;
    return { ...n, font, x: point.x - tw / 2, y: point.y - 21, w: tw, h: 42 };
  });
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  for (const n of selectLabels(labels, { x: 24, y: 24, w: w - 48, h: h - 48 })) {
    g.font = n.font;
    g.fillStyle = n.sea ? water : ink;
    if (!n.sea) {
      g.lineWidth = 5;
      g.strokeStyle = dark ? '#132639' : '#f8f4ed';
      g.strokeText(n.name, n.x + n.w / 2, n.y + 21);
    }
    g.fillText(n.name, n.x + n.w / 2, n.y + 21);
  }
  g.fillStyle = ink;
  g.globalAlpha = 0.65;
  for (const edge of [0, 1]) {
    for (const tick of edgeTicks(map, [0, edge * h], [w, edge * h], true, 12))
      g.fillRect(w * tick.pos, edge * h, 2, edge ? -12 : 12);
    for (const tick of edgeTicks(map, [edge * w, 0], [edge * w, h], false, 8))
      g.fillRect(edge * w, h * tick.pos, edge ? -12 : 12, 2);
  }
  return {
    src: sheet.toDataURL('image/webp', 0.95),
    extent: extent(studyExtent(p)),
  };
}

// Limit active GL contexts even when a gallery contains many large studies.
let queue = Promise.resolve();
const images = new Map<string, Cover>();
const noop = () => {};
export function PlateCover({ entry }: { entry: Entry }) {
  const { dark } = useWorkbenchAppearance();
  // Prepared from the same pinned, first-edition maps. Avoid downloading studies on the landing page.
  if (entry.builtin && entry.revision === 1 && ['weifang', 'chicago'].includes(entry.slug)) {
    const bbox =
      entry.slug === 'chicago'
        ? [-87.94011, 41.64454, -87.52414, 42.02304]
        : [118.16904, 35.70925, 120.0086, 37.29545];
    return (
      <img
        alt={entry.title}
        data-extent={extent(bbox)}
        src={'/atlas/' + entry.slug + '20' + (dark ? '-night' : '') + '.webp'}
      />
    );
  }
  const key = entry.slug + '-' + entry.revision + '-' + dark;
  return <StudyImage key={key} entry={entry} dark={dark} id={key} />;
}
function StudyImage({ entry, dark, id }: { entry: Entry; dark: boolean; id: string }) {
  const node = useRef<HTMLDivElement>(null);
  const [maps] = useState(() => new Set<GLMap>());
  const [image, set] = useState(() => images.get(id));
  const [data, bind] = useState<Plate>();
  const [error, fail] = useState(false);
  useEffect(() => {
    if (image || !node.current) return;
    let dead = false,
      release = noop,
      timer = 0;
    const visible = new IntersectionObserver(
      ([item]) => {
        if (!item.isIntersecting) return;
        visible.disconnect();
        queue = queue
          .then(async () => {
            if (dead) return;
            const story = await getStory(entry.slug);
            const snap = story.chapters[entry.slug === 'chicago' ? 1 : 0].snapshot;
            const a = await plate(snap);
            await Promise.all([
              document.fonts.load('italic 37px "Source Serif 4 Variable"', 'Lake'),
              document.fonts.load('500 25px "Noto Sans SC Variable"', '淄博莱州青岛'),
              document.fonts.load('400 37px "Noto Serif SC Variable"', '莱州湾'),
            ]);
            if (dead) return;
            bind(a);
            await new Promise<void>((done, reject) => {
              release = done;
              const until = performance.now() + 18000;
              const poll = () => {
                if (dead) return done();
                const m = [...maps][0];
                if (m?.getContainer().dataset.rendered === 'true' && m.loaded()) {
                  try {
                    const src = printCover(m, a, dark);
                    if (images.size >= 16) images.delete(images.keys().next().value!);
                    images.set(id, src);
                    set(src);
                    done();
                  } catch (e) {
                    reject(e);
                  }
                } else if (performance.now() > until) reject(Error('封面渲染超时'));
                else timer = window.setTimeout(poll, 120);
              };
              timer = window.setTimeout(poll, 850);
            });
          })
          .catch(() => {
            if (!dead) fail(true);
          });
      },
      { rootMargin: '200px' },
    );
    visible.observe(node.current);
    return () => {
      dead = true;
      visible.disconnect();
      clearTimeout(timer);
      release();
    };
  }, [entry, id, image, maps, dark]);
  if (image) return <img src={image.src} alt={entry.title} data-extent={image.extent} />;
  if (error) return <i>封面暂不可用 · 打开图幅</i>;
  return (
    <div ref={node} className="plate-job">
      <span>绘制图幅…</span>
      {data && (
        <div aria-hidden="true">
          <StudioMap
            presenting
            thumbnail
            maps={maps}
            dark={dark}
            pack={data.pack}
            focus={data.focus}
            schema={data.schema}
            view={{ ...data.s.view, baseMap: true, labels: false, provider: 'local' }}
            topic={data.topic}
            camera={entry.builtin ? data.s.camera : undefined}
            selected={data.selected}
            onPick={noop}
            onBrush={noop}
          />
        </div>
      )}
    </div>
  );
}
