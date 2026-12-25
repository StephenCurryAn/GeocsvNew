import type { Pool } from 'pg';
import type { Request, Response } from 'express';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
const compress = promisify(gzip);
// Only the immutable reference pack can be shared across distinct versions.
export function geometryHandler(pool: Pool) {
  const cache = new Map<string, Promise<Buffer | undefined>>();
  async function encode(key: string) {
    const ref = key.length === 64;
    const source = ref
      ? 'select code,display::text as shape,geom from geocsv_reference_pack where digest=$1'
      : 'select unit_code as code,ST_AsGeoJSON(geom,7) as shape,geom from geocsv_research_units where run_id=$1';
    // Keep vertex arrays in Postgres' textual form, avoiding JS object allocations per vertex.
    const {
      rows: [row],
    } = await pool.query(
      `with src as (${source}) select string_agg('['||to_json(code)::text||','||shape||']',',' order by code) as shapes, ST_Extent(geom) as bbox from src`,
      [key],
    );
    if (!row?.shapes) return;
    const bounds = row.bbox.slice(4, -1).split(/[ ,]+/).map(Number);
    return compress('{"bounds":' + JSON.stringify(bounds) + ',"shapes":[' + row.shapes + ']}', { level: 2 });
  }
  return async (req: Request, res: Response) => {
    const key = String(req.params.key);
    if (!/^([a-f0-9]{64}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(key)) return res.sendStatus(400);
    try {
      let pending = cache.get(key);
      if (!pending) {
        pending = encode(key);
        cache.set(key, pending);
        if (cache.size > 6) cache.delete(cache.keys().next().value!);
      }
      const bytes = await pending;
      if (!bytes) {
        cache.delete(key);
        return res.sendStatus(404);
      }
      if (bytes.length > 8 * 1024 * 1024) cache.delete(key);
      res.type('json').set({ 'Cache-Control': 'private, max-age=86400, immutable', Vary: 'Accept-Encoding' });
      if (req.acceptsEncodings('gzip')) res.set('Content-Encoding', 'gzip').send(bytes);
      else {
        const { gunzip } = await import('node:zlib');
        res.send(await promisify(gunzip)(bytes));
      }
    } catch {
      cache.delete(key);
      res.status(500).json({ error: '读取边界失败' });
    }
  };
}
