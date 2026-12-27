import type { RequestHandler } from 'express';
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { schemaForColumns } from './fieldSchema';

// Create a minimal study from a user-bound polygon layer. The project operators
// then append events and measurements using the normal versioned APIs.
export function guideBase(pool: Pool): RequestHandler[] {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 40 * 1024 * 1024, files: 1, fields: 1 },
  }).single('areas');
  const execute: RequestHandler = async (req, res) => {
    const db = await pool.connect();
    try {
      const config = JSON.parse(req.body.config || '{}') as { code?: string; name?: string; title?: string };
      const data = JSON.parse(req.file?.buffer.toString('utf8') || 'null');
      const features = data?.type === 'FeatureCollection' ? data.features : [data];
      if (
        !config.code ||
        !Array.isArray(features) ||
        !features.length ||
        features.length > 20000 ||
        (data.crs && !/(4326|CRS84)$/i.test(data.crs.properties?.name))
      )
        throw Error('请选择 WGS84 面图层与编码字段');
      const seen = new Set<string>();
      const items = features.map((f) => {
        const code = String(f?.properties?.[config.code!] ?? '').trim();
        if (
          f?.type !== 'Feature' ||
          !['Polygon', 'MultiPolygon'].includes(f.geometry?.type) ||
          !code ||
          seen.has(code)
        )
          throw Error('面几何无效或区域编码为空、重复');
        seen.add(code);
        return {
          code,
          name: String(f.properties?.[config.name || ''] ?? '').trim() || code,
          geometry: f.geometry,
          props: f.properties || {},
        };
      });
      const labels = Object.keys(items[0].props)
        .filter((k) => k !== config.code && k !== config.name && k !== '区域面积' && k !== '区域名称')
        .slice(0, 200);
      const fields = schemaForColumns(
        labels,
        items.map((x) => Object.fromEntries(labels.map((k) => [k, String(x.props[k] ?? '')]))),
      );
      const area = { key: 'extra_aaaaaaaaaaaaaaaa', label: '区域面积', type: 'number', unit: 'km²' };
      const name = { key: 'extra_bbbbbbbbbbbbbbbb', label: '区域名称', type: 'category', unit: '' };
      const binding = {
        title: String(config.title || '自定义研究').slice(0, 80),
        mode: 'join',
        generic: true,
        fields: [area, name, ...fields],
      };
      const id = randomUUID();
      await db.query('BEGIN');
      await db.query(
        `create temp table guide_shapes on commit drop as
        select code,name,props,ST_Multi(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326))) geom
        from jsonb_to_recordset($1) as a(code text,name text,props jsonb,geometry jsonb)`,
        [JSON.stringify(items)],
      );
      const bad = await db.query(`select code from guide_shapes where ST_IsEmpty(geom) or not ST_IsValid(geom)
        or not ST_CoveredBy(geom,ST_MakeEnvelope(-180,-90,180,90,4326)) limit 1`);
      if (bad.rowCount) throw Error('无效区域几何 · ' + bad.rows[0].code);
      await db.query(
        "insert into geocsv_research_runs(id,status,progress,completed_at,binding,owner_id) values($1,'succeeded',100,now(),$2,$3)",
        [id, binding, res.locals.owner],
      );
      const mappings = fields.map((f, i) => ({ key: f.key, label: labels[i], type: f.type }));
      await db.query(
        `insert into geocsv_research_units(run_id,unit_code,metrics,geom)
        select $1,code,jsonb_build_object('code',code,'name',name,'county','',
          'area',ST_Area(geom::geography)/1000000,
          'anchor',jsonb_build_array(ST_X(ST_PointOnSurface(geom)),ST_Y(ST_PointOnSurface(geom))),
          'extra_aaaaaaaaaaaaaaaa',ST_Area(geom::geography)/1000000,'extra_bbbbbbbbbbbbbbbb',name)
          || coalesce((select jsonb_object_agg(m.key,case when m.type='number'
              then to_jsonb(nullif(trim(props->>m.label),'')::double precision)
              else to_jsonb(nullif(props->>m.label,'')) end)
            from jsonb_to_recordset($2::jsonb) m(key text,label text,type text)), '{}'::jsonb),geom
        from guide_shapes`,
        [id, JSON.stringify(mappings)],
      );
      await db.query('COMMIT');
      res.status(201).json({ runId: id, binding });
    } catch (e) {
      await db.query('ROLLBACK');
      res.status(400).json({ error: (e as Error).message });
    } finally {
      db.release();
    }
  };
  return [upload, execute];
}
