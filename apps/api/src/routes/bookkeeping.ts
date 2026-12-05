import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { BkClientSave, BkPaymentAdd, BkRuleSave, BkTaskSave, IsoDate, Uuid } from '@biznes/schemas';
import { callFn, withTenant, type Tx } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Buxgalteriya firmasi (022): mijoz korxonalar, hisobot kalendari, vazifalar, abonent to'lovi.
// Buxgalter (bookkeeping.work) — faqat o'ziga biriktirilgan korxonalar va vazifalar; abonent to'lovi va qarzni ko'rmaydi.
export async function bookkeepingRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const mod = app.needsModule('bookkeeping');
  const manage = app.needsModule('bookkeeping', 'bookkeeping.manage');
  const IdParam = z.object({ id: Uuid });
  const isManager = (req: FastifyRequest) => (req.auth!.perms as string[]).includes('bookkeeping.manage');
  const work = (req: FastifyRequest) => {
    if (!isManager(req) && !(req.auth!.perms as string[]).includes('bookkeeping.work')) throw new AppError(403, 'forbidden', undefined, { need: ['bookkeeping.work'] });
  };
  const guard = async (tx: Tx, req: FastifyRequest, cid: string) => {
    const c = (await tx.query('SELECT accountant_id = app_user_id() AS mine FROM bk_clients WHERE id = $1', [cid])).rows[0];
    if (!c) throw new AppError(404, 'client_not_found');
    if (!isManager(req) && !c.mine) throw new AppError(403, 'forbidden');
  };
  const TASK_COLS = `k.id, k.client_id, c.name AS client_name, c.number AS client_number, k.rule_code, k.title, k.period, k.due_on, k.status,
    k.assignee_id, u.name AS assignee_name, k.note, k.done_at, d.name AS done_by_name, k.status <> 'done' AND k.due_on < bk_today() AS overdue`;
  const TASK_FROM = `FROM bk_tasks k JOIN bk_clients c ON c.tenant_id = k.tenant_id AND c.id = k.client_id
    LEFT JOIN users u ON u.tenant_id = k.tenant_id AND u.id = k.assignee_id LEFT JOIN users d ON d.tenant_id = k.tenant_id AND d.id = k.done_by`;

  r.get('/bk/stats', { preHandler: manage }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM bk_clients WHERE status = 'active') AS clients,
            (SELECT coalesce(sum(fee), 0) FROM bk_clients WHERE status = 'active') AS fee_month,
            (SELECT count(*)::int FROM bk_tasks WHERE status <> 'done' AND due_on < bk_today()) AS overdue,
            (SELECT count(*)::int FROM bk_tasks WHERE status <> 'done' AND due_on BETWEEN bk_today() AND bk_today() + 7) AS due_week,
            (SELECT coalesce(sum(greatest((bk_balance(id)->>'debt')::bigint, 0)), 0) FROM bk_clients) AS debt,
            (SELECT count(*)::int FROM bk_clients WHERE (bk_balance(id)->>'debt')::bigint > 0) AS debtors,
            (SELECT coalesce(sum(amount), 0) FROM bk_payments WHERE cancelled_at IS NULL AND paid_on >= date_trunc('month', bk_today())::date) AS paid_month`)).rows[0]));

  r.get('/bk/clients', { preHandler: mod, schema: { querystring: z.object({ closed: z.enum(['1']).optional(), q: z.string().trim().max(60).optional() }) } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      const rows = (await tx.query(
        `SELECT c.id, c.number, c.name, c.inn, c.regime, c.has_staff, c.director, c.phone, c.accountant_id, u.name AS accountant_name, c.status,
                c.fee, bk_balance(c.id) AS balance,
                (SELECT count(*)::int FROM bk_tasks k WHERE k.client_id = c.id AND k.status <> 'done') AS open_tasks,
                (SELECT count(*)::int FROM bk_tasks k WHERE k.client_id = c.id AND k.status <> 'done' AND k.due_on < bk_today()) AS overdue_tasks,
                (SELECT min(k.due_on) FROM bk_tasks k WHERE k.client_id = c.id AND k.status <> 'done') AS next_due
         FROM bk_clients c LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.accountant_id
         WHERE (c.status = 'closed') = $1 AND ($2 OR c.accountant_id = app_user_id())
           AND ($3::text IS NULL OR c.name ILIKE '%' || $3 || '%' OR c.inn LIKE $3 || '%' OR c.director ILIKE '%' || $3 || '%')
         ORDER BY overdue_tasks DESC, next_due NULLS LAST, c.name LIMIT 300`,
        [req.query.closed === '1', isManager(req), req.query.q || null])).rows;
      return isManager(req) ? rows : rows.map(({ fee: _f, balance: _b, ...x }) => x);
    });
  });

  r.get('/bk/clients/:id', { preHandler: mod, schema: { params: IdParam } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      await guard(tx, req, req.params.id);
      const c = (await tx.query(
        `SELECT c.id, c.number, c.name, c.inn, c.regime, c.has_staff, c.director, c.phone, c.accountant_id, u.name AS accountant_name,
                c.fee, c.start_on, c.status, c.note, bk_balance(c.id) AS balance
         FROM bk_clients c LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.accountant_id WHERE c.id = $1`, [req.params.id])).rows[0];
      const tasks = (await tx.query(`SELECT ${TASK_COLS} ${TASK_FROM} WHERE k.client_id = $1
        ORDER BY k.status = 'done', k.due_on DESC, k.title LIMIT 150`, [req.params.id])).rows;
      if (!isManager(req)) {
        const { fee: _f, balance: _b, ...rest } = c;
        return { ...rest, tasks, charges: [], payments: [] };
      }
      const charges = (await tx.query('SELECT month, amount FROM bk_charges WHERE client_id = $1 ORDER BY month DESC LIMIT 36', [req.params.id])).rows;
      const payments = (await tx.query(
        `SELECT id, amount, payment_type, note, paid_on, created_at, cancelled_at IS NOT NULL AS cancelled
         FROM bk_payments WHERE client_id = $1 ORDER BY paid_on DESC, created_at DESC LIMIT 100`, [req.params.id])).rows;
      return { ...c, tasks, charges, payments };
    });
  });

  r.post('/bk/clients', { preHandler: manage, schema: { body: BkClientSave.extend({ name: z.string().trim().min(1).max(160) }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'bk_client_save', req.body))));
  r.patch('/bk/clients/:id', { preHandler: manage, schema: { params: IdParam, body: BkClientSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'bk_client_save', { ...req.body, id: req.params.id })));

  // Kalendar: shu oy (va o'tgan oy) hisobotlari va abonent to'lovi — takroran chaqirilsa yangi yozmaydi
  r.post('/bk/generate', { preHandler: mod, schema: { body: z.object({ month: IsoDate }) } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT bk_generate($1) AS r', [req.body.month])).rows[0].r);
  });

  // Vazifalar: oy bo'yicha (topshirish kuni shu oyda) yoki muddati o'tganlar
  r.get('/bk/tasks', { preHandler: mod, schema: { querystring: z.object({
    month: IsoDate.optional(), overdue: z.enum(['1']).optional(), assignee_id: Uuid.optional(), status: z.enum(['todo', 'doing', 'done']).optional(),
  }) } }, async (req) => {
    work(req);
    const q = req.query;
    if (!q.month && !q.overdue) throw new AppError(400, 'validation');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT ${TASK_COLS} ${TASK_FROM}
       WHERE ($1 OR k.assignee_id = app_user_id() OR c.accountant_id = app_user_id())
         AND ($2::date IS NULL OR (k.due_on >= date_trunc('month', $2::date) AND k.due_on < date_trunc('month', $2::date) + interval '1 month'))
         AND (NOT $3 OR (k.status <> 'done' AND k.due_on < bk_today()))
         AND ($4::uuid IS NULL OR k.assignee_id = $4) AND ($5::text IS NULL OR k.status = $5)
       ORDER BY k.due_on, c.name, k.title LIMIT 1000`,
      [isManager(req), q.month ?? null, q.overdue === '1', q.assignee_id ?? null, q.status ?? null])).rows);
  });

  r.post('/bk/clients/:id/tasks', { preHandler: mod, schema: { params: IdParam,
    body: BkTaskSave.extend({ title: z.string().trim().min(1).max(200), due_on: IsoDate }) } }, async (req, reply) => {
    work(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), async (tx) => {
      await guard(tx, req, req.params.id);
      const body = isManager(req) ? req.body : { title: req.body.title, due_on: req.body.due_on, note: req.body.note };
      return callFn(tx, 'bk_task_save', { ...body, client_id: req.params.id });
    }));
  });
  // Buxgalter faqat holat va izohni o'zgartiradi; muddat, bajaruvchi, nom — boshqaruv
  r.patch('/bk/tasks/:id', { preHandler: mod, schema: { params: IdParam, body: BkTaskSave } }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      const k = (await tx.query(
        `SELECT k.assignee_id = app_user_id() OR c.accountant_id = app_user_id() AS mine
         FROM bk_tasks k JOIN bk_clients c ON c.tenant_id = k.tenant_id AND c.id = k.client_id WHERE k.id = $1`, [req.params.id])).rows[0];
      if (!k) throw new AppError(404, 'task_not_found');
      if (!isManager(req) && !k.mine) throw new AppError(403, 'forbidden');
      const body = isManager(req) ? req.body : { status: req.body.status, note: req.body.note };
      return callFn(tx, 'bk_task_save', { ...body, id: req.params.id });
    });
  });
  r.delete('/bk/tasks/:id', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT bk_task_delete($1) AS r', [req.params.id])).rows[0].r));

  // Hisobot turlari (davri va topshirish kuni)
  r.get('/bk/rules', { preHandler: mod }, async (req) => {
    work(req);
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT id, code, title, regimes, staff_only, period, due_offset, due_day, active FROM bk_rules
       ORDER BY active DESC, CASE period WHEN 'month' THEN 1 WHEN 'quarter' THEN 2 ELSE 3 END, title`)).rows);
  });
  r.post('/bk/rules', { preHandler: manage, schema: { body: BkRuleSave.extend({
    code: z.string().regex(/^[a-z0-9_]{1,30}$/), title: z.string().trim().min(1).max(120), regimes: BkRuleSave.shape.regimes.unwrap(),
    period: z.enum(['month', 'quarter', 'year']), due_day: z.number().int().min(1).max(31),
  }) } }, async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'bk_rule_save', req.body))));
  r.patch('/bk/rules/:id', { preHandler: manage, schema: { params: IdParam, body: BkRuleSave.omit({ code: true }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'bk_rule_save', { ...req.body, id: req.params.id })));

  // Abonent to'lovi — faqat boshqaruv (ikki marta bosilsa — bitta)
  r.post('/bk/clients/:id/payments', { preHandler: manage, schema: { params: IdParam, body: BkPaymentAdd } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'bk_payment_add', { ...req.body, client_id: req.params.id, idempotency_key: key })));
  });
  r.post('/bk/payments/:id/cancel', { preHandler: manage, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT bk_payment_cancel($1) AS r', [req.params.id])).rows[0].r));
}
