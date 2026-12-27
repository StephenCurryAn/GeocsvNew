import { pointInAreaPredicate } from '../spatialPivot/plan';

// Both the read-only exercise and a saved study classify the same way.
// region_shapes supplies code/geom. $1 contains the input rows, $2 the category filter.
export function pointMatches(includeBoundary: boolean) {
  return `src AS (
 SELECT *, ST_SetSRID(ST_Point(x,y),4326) AS g FROM jsonb_to_recordset($1) AS p(seq int,pid text,x float8,y float8,category text,props jsonb)
 ), ranked AS (
 SELECT *,row_number() OVER(PARTITION BY pid ORDER BY seq) AS rn,
 (min(x) OVER w<>max(x) OVER w OR min(y) OVER w<>max(y) OVER w OR min(category) OVER w<>max(category) OVER w) AS conflict
 FROM src WINDOW w AS (PARTITION BY pid)
 ), located AS (
 SELECT r.*,hits.code,hits.n,hits.covered FROM ranked r CROSS JOIN LATERAL
 (SELECT min(code) FILTER (WHERE accepted) AS code,count(*) FILTER (WHERE accepted) AS n,count(*) AS covered FROM
  (SELECT b.code,${pointInAreaPredicate(includeBoundary)}(b.geom,r.g) AS accepted FROM region_shapes b WHERE ST_Covers(b.geom,r.g)) candidates) hits
 )
, matches AS (
 SELECT seq,pid,CASE WHEN n=1 THEN code END AS unit_code,category,x,y,
 CASE WHEN $2<>'' AND category<>$2 THEN 'filtered' WHEN conflict THEN 'conflict' WHEN rn>1 THEN 'duplicate'
 WHEN n=0 AND covered>0 THEN 'boundary' WHEN n=0 THEN 'outside' WHEN n>1 THEN 'ambiguous' ELSE 'matched' END AS status,props FROM located)`;
}
