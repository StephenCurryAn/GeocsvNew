import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { Router, type Response } from 'express';
import type { Pool } from 'pg';
import { researchLocalAccess } from './access';
import { conversations } from './conversations';
import { management, canActivate } from './management';
import { publicRuns } from './studies';

const ddl = `
CREATE TABLE IF NOT EXISTS geocsv_members (
 id uuid PRIMARY KEY, name text UNIQUE, secret text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE geocsv_members ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS geocsv_admin_log (
 id bigserial PRIMARY KEY, actor uuid NOT NULL REFERENCES geocsv_members(id), at timestamptz NOT NULL DEFAULT now(),
 target text NOT NULL, action text NOT NULL, details jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS geocsv_sessions (
 digest text PRIMARY KEY, member uuid NOT NULL REFERENCES geocsv_members(id), expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS geocsv_sessions_member ON geocsv_sessions(member);
CREATE TABLE IF NOT EXISTS geocsv_chats (
 owner_id uuid NOT NULL REFERENCES geocsv_members(id), id uuid NOT NULL, title text NOT NULL,
 turns jsonb NOT NULL, revision integer NOT NULL DEFAULT 1, updated timestamptz NOT NULL DEFAULT now(),
 expires timestamptz, PRIMARY KEY(owner_id,id)
);
CREATE TABLE IF NOT EXISTS geocsv_chat_results (
 owner_id uuid NOT NULL, chat_id uuid NOT NULL, id uuid NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 title text NOT NULL, report text NOT NULL, projects jsonb NOT NULL,
 PRIMARY KEY(owner_id,chat_id,id), FOREIGN KEY(owner_id,chat_id) REFERENCES geocsv_chats(owner_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS geocsv_chats_recent ON geocsv_chats(owner_id,updated DESC);
CREATE INDEX IF NOT EXISTS geocsv_chats_expiry ON geocsv_chats(expires) WHERE expires IS NOT NULL`;

const cookie = 'geocsv_research';
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}
async function encode(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + '.' + (await derive(password, salt)).toString('hex');
}
async function verify(secret: string | undefined, password: unknown) {
  const [salt, key] = secret?.split('.') || ['unused', ''];
  const result = await derive(typeof password === 'string' && password.length <= 128 ? password : '', salt);
  return !!key && timingSafeEqual(result, Buffer.from(key, 'hex'));
}

export function accounts(pool: Pool, init: () => Promise<unknown>) {
  const r = Router();
  let startup: Promise<unknown> | undefined;
  let windowStart = 0,
    attempts = 0,
    inFlight = 0;
  r.use('/research', researchLocalAccess, async (req, res, next) => {
    await init();
    await (startup ??= pool.query(ddl).catch((e) => {
      startup = undefined;
      throw e;
    }));
    res.set('Cache-Control', 'private, no-store');
    const token = req.get('cookie')?.match(/(?:^|;\s*)geocsv_research=([a-f0-9]{64})(?:;|$)/)?.[1];
    const hash = digest(token || '');
    const member =
      token &&
      (
        await pool.query(
          'SELECT id,name,is_admin FROM geocsv_members JOIN geocsv_sessions ON member=id WHERE digest=$1 AND expires>now() AND NOT disabled',
          [hash],
        )
      ).rows[0];
    res.locals.digest = hash;
    if (member) {
      res.locals.owner = member.id;
      res.locals.name = member.name;
      res.locals.admin = member.is_admin;
      const expected = req.get('X-Research-Owner');
      if (expected && expected !== member.id)
        return res.status(401).json({ error: '账号已切换，请刷新页面' });
    } else if (
      !token &&
      ((req.method === 'GET' && !req.path.startsWith('/chats')) ||
        ['/regions/guide/plan', '/regions/guide/confirm', '/plan'].includes(req.path))
    ) {
      res.locals.owner = null;
    } else if (req.path !== '/account/session') {
      return res.status(401).json({ error: '请刷新页面以建立研究会话' });
    }
    next();
  });
  const cookieOptions = (res: Response) => ({
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: res.req.secure,
    path: '/api/research',
  });
  async function profile(id: string, name: string | null) {
    const {
      rows: [profile],
    } = await pool.query('select is_admin as admin from geocsv_members where id=$1 and not disabled', [id]);
    return {
      id,
      name,
      admin: profile?.admin ?? false,
      canSetup: !profile?.admin && (await canActivate(pool)),
    };
  }
  async function issue(res: Response, id: string, name: string | null, all = false) {
    const token = randomBytes(32).toString('hex'),
      days = 30;
    await pool.query(
      `WITH revoked AS (DELETE FROM geocsv_sessions WHERE digest=$1 OR ($2 AND member=$3))
     INSERT INTO geocsv_sessions VALUES($4,$3,now()+make_interval(days=>$5))`,
      [res.locals.digest, all, id, digest(token), days],
    );
    res.cookie(cookie, token, {
      ...cookieOptions(res),
      maxAge: days * 86400000,
    });
    res.json(await profile(id, name));
  }
  r.post('/research/account/session', async (_req, res) => {
    await pool.query(
      'DELETE FROM geocsv_sessions WHERE expires<=now(); DELETE FROM geocsv_chats WHERE expires<=now()',
    );
    if (res.locals.owner) return res.json(await profile(res.locals.owner, res.locals.name));
    const id = randomUUID();
    await pool.query('INSERT INTO geocsv_members(id) VALUES($1)', [id]);
    await issue(res, id, null);
  });
  r.post('/research/account/logout', async (_req, res) => {
    await pool.query('DELETE FROM geocsv_sessions WHERE digest=$1', [res.locals.digest]);
    res.clearCookie(cookie, cookieOptions(res));
    res.json({ ok: true });
  });
  r.post('/research/account/:action', async (req, res) => {
    const { action } = req.params;
    const password = req.body?.password;
    const name =
      typeof req.body?.name === 'string' ? req.body.name.trim().normalize('NFKC').toLowerCase() : '';
    if (!['login', 'register', 'password'].includes(action)) return res.sendStatus(404);
    if (action !== 'password' && !/^[\p{L}\p{N}_.-]{2,32}$/u.test(name))
      return res.status(400).json({ error: '用户名须为 2–32 位文字、数字、点、横线或下划线' });
    if (typeof password !== 'string' || password.length < 10 || password.length > 128)
      return res.status(400).json({ error: '密码须为 10–128 个字符' });
    if (Date.now() - windowStart > 60000) {
      windowStart = Date.now();
      attempts = 0;
    }
    if (++attempts > 30 || inFlight >= 2) return res.status(429).json({ error: '请求频繁，请稍后重试' });
    inFlight++;
    try {
      const id = res.locals.owner;
      if (action === 'register') {
        if (res.locals.name) return res.status(409).json({ error: '请先退出当前账号' });
        const changed = await pool.query(
          'UPDATE geocsv_members SET name=$2,secret=$3 WHERE id=$1 AND name IS NULL',
          [id, name, await encode(password)],
        );
        if (!changed.rowCount) return res.status(409).json({ error: '会话已更改，请刷新' });
        await issue(res, id, name, true);
      } else {
        const user = (
          await pool.query('SELECT * FROM geocsv_members WHERE name=$1', [
            action === 'password' ? res.locals.name : name,
          ])
        ).rows[0];
        if (!(await verify(user?.secret, action === 'password' ? req.body.current : password)))
          return res.status(401).json({ error: '用户名或密码错误' });
        if (user.disabled) return res.status(403).json({ error: '账号已停用，请联系管理员' });
        if (action === 'password') {
          await pool.query('UPDATE geocsv_members SET secret=$2 WHERE id=$1', [id, await encode(password)]);
        }
        await issue(res, user.id, user.name, action === 'password');
      }
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return res.status(409).json({ error: '用户名已被使用' });
      throw e;
    } finally {
      inFlight--;
    }
  });
  r.use('/research/admin', management(pool));
  r.use('/research/chats', conversations(pool));

  // Guard the parent before any child handler, including the geometry cache and multipart routes.
  r.use(
    [
      '/research/flows/:run',
      '/research/evidence/:run',
      '/research/geometry/:run',
      '/research/moran-study/:run',
      '/research/regions/projects/:run',
      '/research/regions/:run/points',
      '/research/regions/:run/records',
      '/research/regions/:run/recompute',
    ],
    async (req, res, next) => {
      const id = String(req.params.run);
      if (id === 'templates' || id === 'results' || /^[a-f0-9]{64}$/.test(id)) return next();
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return res.sendStatus(400);
      const builtin = publicRuns.includes(id.toLowerCase());
      res.locals.builtin = builtin;
      if (builtin && !['GET', 'HEAD'].includes(req.method))
        return res.status(403).json({ error: '公共案例只读，请从首页创建个人研究' });
      if (
        !builtin &&
        !(
          await pool.query(
            "SELECT 1 FROM geocsv_research_runs WHERE id=$1 AND (owner_id=$2 OR ($3 AND is_public AND status='succeeded'))",
            [
              id,
              res.locals.owner,
              req.baseUrl.includes('/geometry/') && ['GET', 'HEAD'].includes(req.method),
            ],
          )
        ).rowCount
      )
        return res.status(404).json({ error: '研究不存在或无访问权限' });
      next();
    },
  );
  return r;
}
