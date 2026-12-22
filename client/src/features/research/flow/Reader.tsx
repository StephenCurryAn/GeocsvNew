import { useEffect, useState, useRef } from 'react';
import { X } from 'lucide-react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Unit } from '../pivot';
GlobalWorkerOptions.workerSrc = worker;
export type Doc = {
  id: string;
  title: string;
  source: string;
  metric?: string;
  codes: string[];
  scene: boolean;
  pdf: boolean;
  link?: string;
  count: number;
};
export type Hit = Doc & { page: number; quote: string; matched: boolean };
export default function Reader({
  url,
  doc,
  start,
  rows,
  locate,
  close,
  mapMetric,
}: {
  mapMetric?: () => void;
  url: string;
  doc: Doc;
  start: number;
  rows: Unit[];
  locate: (code: string) => void;
  close: () => void;
}) {
  const [page, flip] = useState(start),
    [zoom, scale] = useState(100),
    [status, set] = useState('正在读取'),
    [text, read] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  useEffect(() => {
    let dead = false;

    const pdf = doc.pdf ? getDocument({ url: url + '/file/' + doc.id, isEvalSupported: false }) : null;
    set('正在读取');
    (async () => {
      try {
        if (pdf) {
          const file = await pdf.promise;
          const sheet = await file.getPage(page);
          if (dead || !canvas.current) return;
          const viewport = sheet.getViewport({
            scale: Math.min(
              2,
              1500 / sheet.getViewport({ scale: 1 }).width,
              2200 / sheet.getViewport({ scale: 1 }).height,
            ),
          });
          const el = canvas.current;
          el.width = viewport.width;
          el.height = viewport.height;
          await sheet.render({ canvas: el, viewport }).promise;
        } else {
          const r = await fetch(url + '/page/' + doc.id);
          if (!r.ok) throw Error();
          const data = await r.json();
          if (!dead) read(data.pages[page - 1]);
        }
        if (!dead) set('');
      } catch (e) {
        if (!dead) {
          console.warn(e);
          set('无法读取该页');
        }
      }
    })();
    return () => {
      dead = true;
      void pdf?.destroy();
    };
  }, [doc.id, page, url, doc.pdf]);
  return (
    <section className="desk-reader" role="dialog" aria-label="资料阅读器">
      <header>
        <strong>{doc.title}</strong>
        <button aria-label="关闭资料" onClick={close}>
          <X />
        </button>
      </header>
      <small>
        {doc.scene ? '场景原件' : '公共学科知识'} ·{' '}
        {doc.link ? (
          <a href={doc.link} target="_blank" rel="noreferrer">
            {doc.source} ↗
          </a>
        ) : (
          doc.source
        )}
      </small>
      <nav>
        {mapMetric && <button onClick={mapMetric}>映射到地图 ↗</button>}
        {doc.codes.map((code) => (
          <button
            key={code}
            onClick={() => {
              locate(code);
              close();
            }}
          >
            定位 {rows.find((r) => r.code === code)?.name ?? code} ↗
          </button>
        ))}
        {doc.pdf && (
          <>
            <button disabled={page === 1} onClick={() => flip(page - 1)}>
              上一页
            </button>
            <span>
              第 {page} / {doc.count} 页
            </span>
            <button disabled={page === doc.count} onClick={() => flip(page + 1)}>
              下一页
            </button>
            <button onClick={() => scale(zoom === 100 ? 160 : 100)}>{zoom}%</button>
            <a href={url + '/file/' + doc.id} download={doc.title}>
              下载
            </a>
          </>
        )}
      </nav>
      <div className="rs-scroll" key={page}>
        {status && <p>{status}</p>}
        {doc.pdf ? (
          <canvas
            data-ready={!status}
            style={{ width: zoom + '%', visibility: status ? 'hidden' : 'visible' }}
            ref={canvas}
          />
        ) : (
          <article>{text}</article>
        )}
      </div>
    </section>
  );
}
