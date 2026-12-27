import { supportedScene } from './publication';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { publicRuns } from './studies';
import { transferScope, dependencies, resourceLabels, type Item, type Change } from './shared/management';

const sources = {
  asset: 'geocsv_research_assets',
  tool: 'geocsv_region_tools',
  formula: 'geocsv_project_formulas',
  flow: 'geocsv_research_flow_templates',
  guide: 'geocsv_guide_templates',
} as const;
const hash = (s: string) => createHash('sha256').update(s).digest();
const secret = () => process.env.RESEARCH_ADMIN_SETUP_CODE?.trim() || '';
export async function canActivate(db: Pool | PoolClient) {
  return (
    secret().length >= 24 && !(await db.query('select 1 from geocsv_members where is_admin limit 1')).rowCount
  );
}

class Conflict extends Error {
  constructor(
    message = '资料已变更，请刷新后重试',
    readonly status = 409,
  ) {
    super(message);
  }
}
async function inventory(db: PoolClient) {
  const { rows: items } =
    await db.query<Item>(`select 'user' kind,id,name title,created_at as date,is_admin admin,disabled,xmin::text stamp
 from geocsv_members where name is not null order by is_admin desc,created_at desc`);
  const { rows: runs } = await db.query<Item>(
    `select 'study' kind,id,coalesce(binding->>'title','潍坊市 · 城市形态') title, created_at as date,
    owner_id as owner, (is_public or id=any($1::uuid[])) as public,id=any($1::uuid[]) builtin,xmin::text stamp,status,
    coalesce(binding->>'mode','compute') mode,coalesce(nullif(binding->'project'->>'root',''),id::text) as root
    from geocsv_research_runs order by created_at desc`,
    [publicRuns],
  );
  const { rows: scenes } =
    await db.query<Item>(`select 'scene' kind,slug id,title,region,updated as date,builtin,owner_id as owner,
 (builtin or is_public) as public,xmin::text stamp,jsonb_array_length(chapters) as count,
 array(select distinct ref from jsonb_array_elements(chapters) c,
 lateral unnest(array[c#>>'{snapshot,run}',c#>>'{peer,run}',c#>>'{snapshot,peer,run}',c#>>'{alternative,run}']) ref where ref is not null) as runs,
 exists(select 1 from jsonb_array_elements(chapters) c where jsonb_array_length(coalesce(c->'docs','[]'))>0) documents
 from geocsv_story_apps order by updated desc`);
  // The transfer boundary is a connected component of project versions and their scenes.
  // Fingerprint the whole component so stale forms cannot silently transfer new versions.
  const connected = new Map<string, Item[]>();
  const links = (i: Item) => (i.kind === 'study' ? [i.id, i.root!] : (i.runs ?? []));
  const managed = [...runs, ...scenes].filter((i) => !i.builtin);
  for (const i of managed)
    for (const key of links(i)) {
      const bucket = connected.get(key) ?? [];
      bucket.push(i);
      connected.set(key, bucket);
    }
  const pending = new Set(managed);
  for (const seed of pending) {
    const group = new Set([seed]);
    for (const i of group) {
      pending.delete(i);
      for (const key of links(i)) {
        for (const j of connected.get(key) ?? []) group.add(j);
        connected.delete(key);
      }
    }
    const token = hash(
      [...group]
        .map((i) => i.kind + i.id + ':' + i.stamp)
        .sort()
        .join('|'),
    ).toString('hex');
    for (const i of group) i.group = i.stamp = token;
  }
  items.push(...runs, ...scenes);
  // Previous modules may never have been installed on a new database.
  for (const [kind, table] of Object.entries(sources)) {
    const {
      rows: [info],
    } = await db.query(
      "select to_regclass($1) present,exists(select 1 from pg_attribute where attrelid=to_regclass($1) and attname='owner_id' and not attisdropped) owned",
      [table],
    );
    if (!info.present) continue;
    if (kind !== 'asset' && !info.owned)
      await db.query('alter table ' + table + ' add column if not exists owner_id uuid');
    const predicate =
      kind === 'asset'
        ? 'not exists(select 1 from geocsv_workspace_assets a where a.id=t.id)'
        : 'owner_id is null';
    const result = await db.query<Item>(
      'select $1::text kind,id,name title,created_at as date,xmin::text stamp from ' +
        table +
        ' t where ' +
        predicate +
        ' order by created_at desc',
      [kind],
    );
    items.push(...result.rows);
  }
  return items;
}

async function assignLegacy(db: PoolClient, item: Item, owner: string) {
  if (item.kind === 'asset') {
    const result = await db.query(
      `insert into geocsv_workspace_assets(id,name,version,digest,filename,bytes,metadata,created_at,owner_id)
   select a.id,a.name,(select coalesce(max(w.version),0)+1 from geocsv_workspace_assets w where w.owner_id=$2 and w.name=a.name),
   a.digest,a.filename,a.bytes,a.metadata,a.created_at,$2 from geocsv_research_assets a where a.id=$1 on conflict do nothing`,
      [item.id, owner],
    );
    if (!result.rowCount) throw new Conflict('该文件已分配，或目标用户已有相同内容的文件');
  } else {
    const table = sources[item.kind as keyof typeof sources];
    const result = await db.query('update ' + table + ' set owner_id=$2 where id=$1 and owner_id is null', [
      item.id,
      owner,
    ]);
    if (!result.rowCount) throw new Conflict();
  }
}

async function applyChange(db: PoolClient, actor: string, input: Change) {
  const items = await inventory(db);
  const item = items.find((i) => i.kind === input?.kind && i.id === input.id);
  if (!item || item.stamp !== input.stamp) throw new Conflict();
  if (item.builtin) throw new Conflict('系统示例由平台维护，不能转交或修改', 403);
  const changes: string[] = [];
  let selectedCount = 1;
  const affected: string[] = [];
  if (item.kind === 'user') {
    if (item.id === actor) throw new Conflict('不能修改本人权限或停用自己的账号', 403);
    if (typeof input.admin !== 'boolean' || typeof input.disabled !== 'boolean')
      throw new Conflict('请确认角色和账号状态', 400);
    if (input.admin !== item.admin) changes.push(input.admin ? '授予管理员' : '改为普通用户');
    if (input.disabled !== item.disabled) changes.push(input.disabled ? '停用账号' : '启用账号');
    await db.query('update geocsv_members set is_admin=$2,disabled=$3 where id=$1', [
      item.id,
      input.admin,
      input.disabled,
    ]);
    if (input.revoke === true || input.disabled || item.admin !== input.admin) {
      await db.query('delete from geocsv_sessions where member=$1', [item.id]);
      changes.push('注销全部会话');
    }
  } else {
    const users = items.filter((i) => i.kind === 'user');
    const owner = users.find((u) => u.id === input.owner);
    const transfer = (input.owner ?? null) !== (item.owner ?? null);
    if (transfer && (!owner || owner.disabled)) throw new Conflict('请选择可用的注册用户', 400);
    const isStudy = item.kind === 'study' || item.kind === 'scene';
    const selected = [item];
    if (input.batch !== undefined) {
      if (
        !Array.isArray(input.batch) ||
        input.batch.length > items.length ||
        item.owner ||
        !owner ||
        input.public !== undefined
      )
        throw new Conflict('批量分配仅支持未归属资料，不能同时变更公开范围', 400);
      for (const ref of input.batch) {
        const extra = items.find((i) => i.kind === ref?.kind && i.id === ref.id && i.stamp === ref.stamp);
        if (
          !extra ||
          extra.owner ||
          extra.builtin ||
          extra.kind === 'user' ||
          isStudy !== (extra.kind === 'study' || extra.kind === 'scene')
        )
          throw new Conflict();
        selected.push(extra);
      }
    }
    const related = transferScope(selected, items);
    selectedCount = selected.length;
    if (isStudy) {
      if (related.some((i) => i.status === 'running')) throw new Conflict('关联研究正在计算，完成后再试');
      if (transfer && owner) {
        if (related.some((i) => i.owner && i.owner !== item.owner && i.owner !== owner.id))
          throw new Conflict('关联资料属于不同用户，无法一起转交');
        const runs = related.filter((i) => i.kind === 'study').map((i) => i.id);
        const scenes = related.filter((i) => i.kind === 'scene').map((i) => i.id);
        await db.query(
          'update geocsv_research_runs set owner_id=$1,assigned_at=now() where id=any($2::uuid[])',
          [owner.id, runs],
        );
        await db.query(
          'update geocsv_story_apps set owner_id=$1,revision=revision+1 where slug=any($2::text[])',
          [owner.id, scenes],
        );
        affected.push(...runs, ...scenes);
        const previous = item.owner ? users.find((u) => u.id === item.owner)?.title || '游客' : '未分配';
        changes.push(
          previous + ' → ' + owner.title + '（' + runs.length + ' 个版本、' + scenes.length + ' 个场景）',
        );
      }
      if (typeof input.public === 'boolean' && input.public !== item.public) {
        const linked = dependencies(item, items);
        if (input.public && !input.owner) throw new Conflict('请先分配归属');
        if (item.kind === 'study') {
          if (input.public && item.status !== 'succeeded') throw new Conflict('只能公开已完成的研究');
          await db.query('update geocsv_research_runs set is_public=$2 where id=$1', [item.id, input.public]);
          const hide = linked.filter((s) => s.public).map((s) => s.id);
          if (!input.public && hide.length) {
            await db.query(
              'update geocsv_story_apps set is_public=false,revision=revision+1 where slug=any($1::text[])',
              [hide],
            );
            changes.push('同步收回 ' + hide.length + ' 个场景');
            affected.push(...hide);
          }
        } else {
          if (input.public && item.documents) throw new Conflict('场景关联原件，请先移除原件再公开');
          if (
            input.public &&
            (!item.runs?.length ||
              item.runs.some(
                (id) =>
                  !items.some(
                    (i) => i.kind === 'study' && i.id === id && i.public && i.status === 'succeeded',
                  ),
              ))
          )
            throw new Conflict('请先公开场景引用的每个研究版本');
          if (input.public && !(await supportedScene(db, item.id)))
            throw new Conflict('该场景依赖事件明细或私有字段，请以公开数值指标重新保存发现');
          await db.query('update geocsv_story_apps set is_public=$2,revision=revision+1 where slug=$1', [
            item.id,
            input.public,
          ]);
        }
        changes.push(input.public ? '设为公开' : '改为仅自己可见');
      }
    } else if (owner && !owner.disabled) {
      for (const legacy of related) {
        await assignLegacy(db, legacy, owner.id);
        affected.push(legacy.id);
      }
      changes.push('分配给 ' + owner.title);
    }
  }
  if (!changes.length) throw new Conflict('没有可保存的变更', 400);
  return {
    target: item.id,
    action: changes.join('，'),
    details: {
      kind: item.kind,
      title:
        resourceLabels[item.kind] +
        ' · ' +
        item.title +
        (selectedCount > 1 ? ' 等 ' + selectedCount + ' 项' : ''),
      affected,
      from: item.owner,
      to: input.owner,
    },
  };
}

export function management(pool: Pool) {
  const r = Router();
  r.use((req, res, next) => {
    if (!res.locals.name || (!res.locals.admin && req.path !== '/activate'))
      return res.status(403).json({ error: '需要管理员权限' });
    next();
  });
  r.get('/', async (_req, res) => {
    const db = await pool.connect();
    try {
      const items = await inventory(db);
      const { rows: log } = await db.query(
        `select l.id,at,m.name actor,target,action,details->>'title' title from geocsv_admin_log l join geocsv_members m on m.id=l.actor order by l.id desc limit 200`,
      );
      res.json({ items, log });
    } finally {
      db.release();
    }
  });
  r.post(['/activate', '/change'], async (req, res) => {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query('select pg_advisory_xact_lock(918403221)');
      const actor = res.locals.owner;
      const {
        rows: [person],
      } = await db.query(
        'select name,is_admin from geocsv_members join geocsv_sessions on member=id where id=$1 and digest=$2 and expires>now() and not disabled for update',
        [actor, res.locals.digest],
      );
      if (!person?.name) throw new Conflict('账号无效，请重新登录', 403);
      let entry;
      if (req.path === '/activate') {
        if (!(await canActivate(db))) throw new Conflict('首次管理员激活已关闭');
        if (
          typeof req.body?.code !== 'string' ||
          !timingSafeEqual(hash(secret()), hash(req.body.code.trim()))
        )
          throw new Conflict('激活码不正确', 403);
        await db.query('update geocsv_members set is_admin=true where id=$1', [actor]);
        entry = { target: actor, action: '激活首位管理员', details: { title: '用户 · ' + person.name } };
      } else {
        if (!person.is_admin) throw new Conflict('需要管理员权限', 403);
        await db.query('lock table geocsv_research_runs,geocsv_story_apps in share row exclusive mode');
        entry = await applyChange(db, actor, req.body);
      }
      await db.query('insert into geocsv_admin_log(actor,target,action,details) values ($1,$2,$3,$4)', [
        actor,
        entry.target,
        entry.action,
        entry.details,
      ]);
      await db.query('commit');
      res.json({ ok: true, action: entry.action });
    } catch (e) {
      await db.query('rollback');
      if (e instanceof Conflict) return res.status(e.status).json({ error: e.message });
      throw e;
    } finally {
      db.release();
    }
  });
  return r;
}
