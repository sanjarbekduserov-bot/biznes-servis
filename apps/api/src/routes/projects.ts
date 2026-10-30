import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProjCostAdd, ProjPaymentAdd, ProjSave, ProjTaskSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant, type Tx } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Loyihalar (021): obyektlar, vazifalar, xarajatlar, mijoz to'lovlari, foyda.
// Prorab (projects.work) — faqat o'zi mas'ul yoki vazifasi bor loyihalar; shartnoma, to'lov va foydani ko'rmaydi.
export async function projectsRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const mod = app.needsModule('projects');
  const manage = app.needsModule('projects', 'projects.manage');
  const IdParam = z.object({ id: Uuid });
  const isManager = (req: FastifyRequest) => (req.auth!.perms as string[]).includes('projects.manage');
  const work = (req: FastifyRequest) => {
    if (!isManager(req) && !(req.auth!.perms as string[]).includes('projects.work')) throw new AppError(403, 'forbidden', undefined, { need: ['projects.work'] });
  };
  // Prorab ko'ra oladigan loyiha
  const MINE = `(p.manager_id = app_user_id() OR EXISTS (SELECT 1 FROM proj_tasks x WHERE x.tenant_id = p.tenant_id AND x.project_id = p.id AND x.assignee_id = app_user_id()))`;
  const guard = async (tx: Tx, req: FastifyRequest, pid: string) => {
    const ok = (await tx.query(`SELECT ${isManager(req) ? 'true' : MINE} AS ok FROM proj_projects p WHERE p.id = $1`, [pid])).rows[0];
    if (!ok) throw new AppError(404, 'project_not_found');
    if (!ok.ok) throw new AppError(403, 'forbidden');
  };
  // Prorabga pul ko'rsatkichlari yo'q (faqat xarajat va byudjet)
  const strip = (req: FastifyRequest, s: Record<string, unknown>) => {
    if (isManager(req)) return s;
    const { contract: _c, paid: _p, client_debt: _d, profit: _pr, cash: _ca, ...rest } = s;
    return rest;
  };

  r.get('/proj/stats', { preHandler: manage }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH a AS (SELECT id, contract, due_on, proj_summary(id) AS s FROM proj_projects WHERE status IN ('planned', 'active', 'paused'))
     SELECT count(*)::int AS active,
            coalesce(sum(contract), 0) AS contract,
            coalesce(sum((s->>'paid')::bigint), 0) AS paid,
            coalesce(sum((s->>'cost')::bigint), 0) AS cost,
            coalesce(sum((s->>'client_debt')::bigint), 0) AS client_debt,
            count(*) FILTER (WHERE due_on < proj_today())::int AS overdue,
            (SELECT coalesce(sum(amount), 0) FROM proj_payments WHERE cancelled_at IS NULL AND paid_on >= date_trunc('month', proj_today())::date) AS paid_month
     FROM a`)).rows[0]));

  r.get('/proj/projects', { preHandler: mod, schema: { querystring: z.object({ closed: z.enum(['1']).optional(), q: z.string().trim().max(60).optional() }) } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      const rows = (await tx.query(
        `SELECT p.id, p.number, p.name, p.client_name, p.client_phone, p.address, p.status, p.start_on, p.due_on, p.manager_id,
                u.name AS manager_name, p.due_on < proj_today() AND p.status IN ('planned', 'active', 'paused') AS overdue, proj_summary(p.id) AS summary
         FROM proj_projects p LEFT JOIN users u ON u.tenant_id = p.tenant_id AND u.id = p.manager_id
         WHERE (p.status IN ('done', 'cancelled')) = $1 AND ($2 OR ${MINE})
           AND ($3::text IS NULL OR p.name ILIKE '%' || $3 || '%' OR p.client_name ILIKE '%' || $3 || '%' OR p.address ILIKE '%' || $3 || '%')
         ORDER BY p.status = 'paused', p.due_on NULLS LAST, p.number DESC LIMIT 100`,
        [req.query.closed === '1', isManager(req), req.query.q || null])).rows;
      return rows.map((x) => ({ ...x, summary: strip(req, x.summary) }));
    });
  });

  r.get('/proj/projects/:id', { preHandler: mod, schema: { params: IdParam } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      await guard(tx, req, req.params.id);
      const p = (await tx.query(
        `SELECT p.id, p.number, p.name, p.client_name, p.client_phone, p.address, p.status, p.start_on, p.due_on, p.manager_id, p.note,
                u.name AS manager_name, proj_summary(p.id) AS summary, p.contract, p.budget
         FROM proj_projects p LEFT JOIN users u ON u.tenant_id = p.tenant_id AND u.id = p.manager_id WHERE p.id = $1`, [req.params.id])).rows[0];
      const tasks = (await tx.query(
        `SELECT t.id, t.title, t.status, t.weight, t.due_on, t.sort, t.assignee_id, u.name AS assignee_name, t.done_at
         FROM proj_tasks t LEFT JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.assignee_id
         WHERE t.project_id = $1 ORDER BY t.status = 'done', t.sort, t.created_at LIMIT 100`, [req.params.id])).rows;
      const costs = (await tx.query(
        `SELECT c.id, c.kind, c.amount, c.qty, c.note, c.spent_on, c.created_at, c.cancelled_at IS NOT NULL AS cancelled,
                pr.name AS product_name, pr.unit, u.name AS user_name
         FROM proj_costs c LEFT JOIN products pr ON pr.tenant_id = c.tenant_id AND pr.id = c.product_id
         JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
         WHERE c.project_id = $1 ORDER BY c.spent_on DESC, c.created_at DESC LIMIT 100`, [req.params.id])).rows;
      const payments = isManager(req) ? (await tx.query(
        `SELECT id, amount, payment_type, note, paid_on, created_at, cancelled_at IS NOT NULL AS cancelled
         FROM proj_payments WHERE project_id = $1 ORDER BY paid_on DESC, created_at DESC LIMIT 100`, [req.params.id])).rows : [];
      if (!isManager(req)) { delete p.contract; }
      return { ...p, summary: strip(req, p.summary), tasks, costs, payments };
    });
  });

  r.post('/proj/projects', { preHandler: manage, schema: { body: ProjSave.extend({ name: z.string().trim().min(1).max(160) }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'proj_save', req.body))));
  r.patch('/proj/projects/:id', { preHandler: manage, schema: { params: IdParam, body: ProjSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'proj_save', { ...req.body, id: req.params.id })));

  // Vazifalar: prorab o'z loyihasida qo'shadi va holatini o'zgartiradi; o'chirish — boshqaruv
  r.post('/proj/projects/:id/tasks', { preHandler: mod, schema: { params: IdParam, body: ProjTaskSave.extend({ title: z.string().trim().min(1).max(200) }) } }, async (req, reply) => {
    work(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), async (tx) => {
      await guard(tx, req, req.params.id);
      return strip(req, await callFn(tx, 'proj_task_save', { ...req.body, project_id: req.params.id }));
    }));
  });
  r.patch('/proj/tasks/:id', { preHandler: mod, schema: { params: IdParam, body: ProjTaskSave } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      const t = (await tx.query('SELECT project_id FROM proj_tasks WHERE id = $1', [req.params.id])).rows[0];
      if (!t) throw new AppError(404, 'task_not_found');
      await guard(tx, req, t.project_id);
      return callFn(tx, 'proj_task_save', { ...req.body, id: req.params.id });
    });
  });
  r.delete('/proj/tasks/:id', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT proj_task_delete($1) AS r', [req.params.id])).rows[0].r));

  // Xarajat (ikki marta bosilsa — bitta): prorab ham yozadi; bekor qilish — boshqaruv
  r.post('/proj/projects/:id/costs', { preHandler: mod, schema: { params: IdParam, body: ProjCostAdd } }, async (req, reply) => {
    work(req);
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), async (tx) => {
      await guard(tx, req, req.params.id);
      const res = await callFn<{ summary: Record<string, unknown> }>(tx, 'proj_cost_add', { ...req.body, project_id: req.params.id, idempotency_key: key });
      return { ...res, summary: strip(req, res.summary) };
    }));
  });
  r.post('/proj/costs/:id/cancel', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT proj_cost_cancel($1) AS r', [req.params.id])).rows[0].r));

  // Mijozdan to'lov — faqat boshqaruv
  r.post('/proj/projects/:id/payments', { preHandler: manage, schema: { params: IdParam, body: ProjPaymentAdd } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'proj_payment_add', { ...req.body, project_id: req.params.id, idempotency_key: key })));
  });
  r.post('/proj/payments/:id/cancel', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT proj_payment_cancel($1) AS r', [req.params.id])).rows[0].r));
}
