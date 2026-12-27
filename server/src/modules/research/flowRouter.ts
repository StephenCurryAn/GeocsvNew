import { formExample, formInputs } from './shared/formArchive';
import { agentInfo } from './researchAgent';
import { semanticAvailable } from './copilotSemantic';
import { contextualize, compile, evidence } from './copilot';
import { planIntent, type Current } from './copilotIntent';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { researchLocalAccess } from './access';
import {
  validateGraph,
  changedNodes,
  invalidate,
  executeGraph,
  type Graph,
  type Output,
  type Entry,
  type Row,
} from './flowEngine';
type Advice = {
  fields?: import('./fieldSchema').DataField[];
  question: string;
  focus: string;
  plan: ReturnType<typeof compile>;
  parsed: Awaited<ReturnType<typeof planIntent>>;
};
const schema = `
CREATE TABLE IF NOT EXISTS geocsv_research_dialogue(
 id bigserial PRIMARY KEY, run_id uuid NOT NULL REFERENCES geocsv_research_runs(id), turn jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS research_dialogue_run ON geocsv_research_dialogue(run_id,id DESC);
CREATE TABLE IF NOT EXISTS geocsv_research_flows(
 run_id uuid PRIMARY KEY REFERENCES geocsv_research_runs(id),graph jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 0,outputs jsonb NOT NULL DEFAULT '{}',history jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS geocsv_research_flow_artifacts(id uuid PRIMARY KEY,run_id uuid NOT NULL REFERENCES geocsv_research_runs(id),node jsonb NOT NULL,output jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS geocsv_research_flow_templates(
 id uuid PRIMARY KEY,name text NOT NULL,graph jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
); ALTER TABLE geocsv_research_flow_templates ADD COLUMN IF NOT EXISTS owner_id uuid;`;
const uuid = (x: unknown) =>
  typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const record = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const exact = (x: unknown, keys: string[]) => record(x) && Object.keys(x).every((k) => keys.includes(k));
class HttpError extends Error {
  constructor(
    public status: number,
    msg: string,
  ) {
    super(msg);
  }
}
export function createFlowRouter(pool: Pool, init: () => Promise<unknown>) {
  const router = Router();
  let initialized: Promise<unknown> | undefined;
  const ready = async () => {
    await init();
    initialized ??= pool.query(schema).catch((e) => {
      initialized = undefined;
      throw e;
    });
    await initialized;
  };
  router.use('/research/flows', researchLocalAccess);
  const respond = (res: import('express').Response, e: unknown) => {
    if (e instanceof HttpError) {
      res.status(e.status).json({ error: e.message });
      return;
    }
    res.status(400).json({ error: e instanceof Error ? e.message : '工作流处理失败' });
  };
  // Copy only the pinned measurements. No public outputs, conversations or findings are reused.
  router.post('/research/examples/form/copy', researchLocalAccess, async (req, res) => {
    try {
      if (!res.locals.owner) throw new HttpError(401, '请刷新以建立研究会话');
      await ready();
      const graph = validateGraph(req.body?.graph, []);
      const id = randomUUID();
      const binding = {
        title: '潍坊 · 建成空间演变（个人副本）',
        archivedFrom: formExample,
        ...formInputs,
      };
      const result = await pool.query(
        `WITH source AS (
          SELECT u.unit_code,u.metrics,u.geom FROM geocsv_research_units u
          JOIN geocsv_research_runs r ON r.id=u.run_id WHERE r.id=$1 AND r.status='succeeded'
        ), copy AS (
          INSERT INTO geocsv_research_runs(id,status,progress,owner_id,completed_at,binding,is_public)
          SELECT $2,'succeeded',100,$3,now(),$4,false WHERE (SELECT count(*) FROM source)=122
          RETURNING id
        ), units AS (
          INSERT INTO geocsv_research_units(run_id,unit_code,metrics,geom)
          SELECT copy.id,source.unit_code,source.metrics,source.geom FROM copy CROSS JOIN source
        )
        INSERT INTO geocsv_research_flows(run_id,graph,revision) SELECT id,$5,1 FROM copy`,
        [formExample, id, res.locals.owner, binding, graph],
      );
      if (!result.rowCount)
        throw new HttpError(
          409,
          '本机缺少完整的公共归档。仍可浏览快照，或在数据集库绑定三期覆被和路网后计算。',
        );
      res.status(201).json({ runId: id });
    } catch (e) {
      respond(res, e);
    }
  });
  router.get('/research/flows', async (_req, res) => {
    try {
      await ready();
      const result = await pool.query(
        `SELECT f.run_id AS id,coalesce(r.binding->>'title','潍坊市') AS title,r.created_at AS date,
   f.revision,jsonb_array_length(f.graph->'nodes') AS count FROM geocsv_research_flows f JOIN geocsv_research_runs r ON r.id=f.run_id
   WHERE r.owner_id=$1 ORDER BY r.created_at DESC LIMIT 80`,
        [res.locals.owner],
      );
      res.json({ flows: result.rows });
    } catch (e) {
      respond(res, e);
    }
  });
  router.get('/research/flows/templates', async (_req, res) => {
    try {
      await ready();
      const r = await pool.query(
        'SELECT id,name,graph,created_at AS "createdAt" FROM geocsv_research_flow_templates WHERE owner_id=$1 ORDER BY created_at DESC',
        [res.locals.owner],
      );
      res.json({ templates: r.rows });
    } catch (e) {
      respond(res, e);
    }
  });
  router.post('/research/flows/templates', async (req, res) => {
    try {
      if (
        !exact(req.body, ['name', 'graph']) ||
        typeof req.body.name !== 'string' ||
        !req.body.name.trim() ||
        req.body.name.length > 80
      )
        throw Error('模板名称无效');
      const original = validateGraph(req.body.graph);
      const ids = new Map(original.nodes.map((n, i) => [n.id, 'n' + (i + 1)]));
      const graph = validateGraph({
        nodes: original.nodes.map((n) => ({
          ...n,
          id: ids.get(n.id),
          ...(n.parent ? { parent: ids.get(n.parent) } : {}),
        })),
      });
      await ready();
      const r = await pool.query(
        'INSERT INTO geocsv_research_flow_templates(id,name,graph,owner_id) VALUES($1,$2,$3,$4) RETURNING id,name,graph,created_at AS "createdAt"',
        [randomUUID(), req.body.name.trim(), graph, res.locals.owner],
      );
      res.status(201).json(r.rows[0]);
    } catch (e) {
      respond(res, e);
    }
  });
  async function exists(db: Pool | PoolClient, id: string) {
    if (!uuid(id)) throw new HttpError(400, '运行编号无效');
    const r = await db.query("SELECT id FROM geocsv_research_runs WHERE id=$1 AND status='succeeded'", [id]);
    if (!r.rows.length) throw new HttpError(404, '运行不存在或尚未完成');
  }
  async function read(db: Pool | PoolClient, id: string, lock = false) {
    const r = await db.query(
      'SELECT graph,revision,outputs,history FROM geocsv_research_flows WHERE run_id=$1' +
        (lock ? ' FOR UPDATE' : ''),
      [id],
    );
    return (r.rows[0] || { graph: null, revision: 0, outputs: {}, history: [] }) as {
      graph: Graph | null;
      revision: number;
      outputs: Record<string, Output>;
      history: Entry[];
    };
  }
  router.get('/research/flows/:runId/artifacts/:artifactId', async (req, res) => {
    try {
      const { runId, artifactId } = req.params;
      if (!uuid(runId) || !uuid(artifactId)) throw new HttpError(400, '产物编号无效');
      await ready();
      const r = await pool.query(
        'SELECT node,output FROM geocsv_research_flow_artifacts WHERE run_id=$1 AND id=$2',
        [runId, artifactId],
      );
      if (!r.rows.length) throw new HttpError(404, '产物不存在');
      res.json(r.rows[0]);
    } catch (e) {
      respond(res, e);
    }
  });
  router.get('/research/flows/:runId', async (req, res) => {
    try {
      await ready();
      await exists(pool, req.params.runId);
      res.json(await read(pool, req.params.runId));
    } catch (e) {
      respond(res, e);
    }
  });
  const dialogue = async (id: string) =>
    (
      await pool.query(
        'SELECT turn FROM geocsv_research_dialogue WHERE run_id=$1 ORDER BY id DESC LIMIT 60',
        [id],
      )
    ).rows.map((r) => r.turn);
  router.get('/research/flows/:runId/dialogue', async (req, res) => {
    try {
      await ready();
      await exists(pool, req.params.runId);
      res.json({
        semantic: semanticAvailable(),
        provider: agentInfo().provider,
        turns: res.locals.builtin ? [] : await dialogue(req.params.runId),
      });
    } catch (e) {
      respond(res, e);
    }
  });
  router.post('/research/flows/:runId/dialogue', async (req, res) => {
    try {
      const id = req.params.runId;
      if (!exact(req.body, ['question', 'base', 'focus', 'revision', 'previous', 'mode']))
        throw Error('请求格式无效');
      const { question, base, previous, focus, revision, mode } = req.body;
      if (
        typeof question !== 'string' ||
        !question.trim() ||
        question.length > 500 ||
        typeof focus !== 'string' ||
        !['auto', 'local', 'model'].includes(mode)
      )
        throw Error('请输入有效问题');
      await ready();
      await exists(pool, id);
      const state = await read(pool, id);
      if (revision !== state.revision) throw new HttpError(409, '工作流已更新，请刷新后重新选择分支。');
      const g = state.graph,
        branch = g?.nodes.find((n) => n.id === base && n.kind === 'pivot');
      if (!g || !branch || g.nodes.some((n) => !state.outputs[n.id]))
        throw Error('请先运行流程并选择有效的透视分支。');
      // Plan before taking the database lock, then recheck the revision in save().
      const binding = await pool.query('SELECT binding FROM geocsv_research_runs WHERE id=$1', [id]);
      const extra = binding.rows[0]?.binding?.fields;
      const parsed = await planIntent(
        contextualize(question, g, branch, extra),
        branch.params as Current,
        mode,
        extra,
      );
      const plan = compile(g, base, previous, parsed.intent);
      const doc = await save(id, { graph: plan.graph, revision, target: 'all', mode: 'all' }, true, {
        question,
        fields: extra,
        focus,
        plan,
        parsed,
      });
      res.json(doc);
    } catch (e) {
      respond(res, e);
    }
  });
  async function save(id: string, body: unknown, execute: boolean, advice?: Advice) {
    if (
      !record(body) ||
      !exact(body, execute ? ['graph', 'revision', 'target', 'mode'] : ['graph', 'revision']) ||
      !Number.isSafeInteger(body.revision) ||
      body.revision < 0
    )
      throw Error('版本或请求格式无效');
    let graph = validateGraph(body.graph);
    if (execute && (!['step', 'downstream', 'all'].includes(body.mode) || typeof body.target !== 'string'))
      throw Error('执行方式无效');
    await ready();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await exists(db, id);
      // Serialize first creation as well as subsequent revisions.
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [id]);
      const binding = await db.query('SELECT binding FROM geocsv_research_runs WHERE id=$1', [id]);
      graph = validateGraph(body.graph, binding.rows[0]?.binding?.fields || []);
      const state = await read(db, id, true);
      if (state.revision !== body.revision) throw new HttpError(409, '工作流版本已变化，请刷新后重试');
      let outputs = invalidate(graph, state.outputs, changedNodes(state.graph, graph));
      let executed: string[] = [],
        entries: Entry[] = [];
      let turn;
      if (execute) {
        const q = await db.query(
          'SELECT metrics FROM geocsv_research_units WHERE run_id=$1 ORDER BY unit_code',
          [id],
        );
        const result = executeGraph(
          graph,
          outputs,
          q.rows.map((r) => r.metrics as Row),
          body.target,
          body.mode,
        );
        outputs = result.outputs;
        executed = result.executed;
        entries = result.entries;
        if (advice) {
          const { plan, parsed, focus, question } = advice;
          turn = {
            id: randomUUID(),
            question,
            source: parsed.source,
            model: parsed.source === 'model' ? agentInfo().model : undefined,
            intent: parsed.intent,
            createdAt: new Date().toISOString(),
            executed,
            revision: state.revision + Number(executed.length > 0),
            ...evidence(
              plan,
              outputs,
              q.rows.map((r) => r.metrics),
              focus,
              parsed.intent,
              question,
              advice.fields,
            ),
          };
          await db.query('INSERT INTO geocsv_research_dialogue(run_id,turn) VALUES($1,$2)', [
            id,
            JSON.stringify(turn),
          ]);
          if (!executed.length) {
            await db.query('COMMIT');
            return { ...state, executed, turn };
          }
        }
        for (const nodeId of executed) {
          const node = graph.nodes.find((n) => n.id === nodeId)!;
          const output = outputs[nodeId];
          await db.query(
            'INSERT INTO geocsv_research_flow_artifacts(id,run_id,node,output) VALUES($1,$2,$3,$4)',
            [output.id, id, JSON.stringify(node), JSON.stringify(output)],
          );
        }
      }
      const revision = state.revision + 1,
        history = [...entries, ...state.history].slice(0, 500);
      await db.query(
        `INSERT INTO geocsv_research_flows(run_id,graph,revision,outputs,history) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(run_id) DO UPDATE SET graph=EXCLUDED.graph,revision=EXCLUDED.revision,outputs=EXCLUDED.outputs,history=EXCLUDED.history`,
        [id, graph, revision, JSON.stringify(outputs), JSON.stringify(history)],
      );
      await db.query('COMMIT');
      return { graph, revision, outputs, history, executed, turn };
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  }
  router.put('/research/flows/:runId', async (req, res) => {
    try {
      res.json(await save(req.params.runId, req.body, false));
    } catch (e) {
      respond(res, e);
    }
  });
  router.post('/research/flows/:runId/execute', async (req, res) => {
    try {
      res.json(await save(req.params.runId, req.body, true));
    } catch (e) {
      respond(res, e);
    }
  });
  return router;
}
