import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { FmCostAdd, FmFieldSave, FmSell, InCreate, IsoDate, PwIssue, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Muddatli to'lov (044), lombard (045), fermer xo'jaligi (046).
export async function installmentPawnFarmRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const can = (req: FastifyRequest, p: string) => (req.auth!.perms as string[]).includes(p);
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };
  const PayType = z.enum(['naqd', 'karta', 'click_payme', 'otkazma']);

  // ---------------------------------------------------------------- muddatli to'lov
  // Boshqaruv (installment.manage): shartnoma, bekor. Kassir (installment.pay): qidirish va to'lov qabul qilish.
  const iAny = app.needsModule('installment');
  const im = app.needsModule('installment', 'installment.manage');
  const inAny = (req: FastifyRequest) => can(req, 'installment.manage') || can(req, 'installment.pay');
  r.get('/in/stats', { preHandler: iAny }, async (req) => { need(inAny(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH b AS (SELECT in_balance(id) AS x FROM in_contracts WHERE status = 'active')
     SELECT (SELECT count(*)::int FROM b) AS active,
            (SELECT coalesce(sum((x->>'debt')::bigint), 0) FROM b) AS debt,
            (SELECT count(*)::int FROM b WHERE (x->>'overdue')::bigint > 0) AS overdue_count,
            (SELECT coalesce(sum((x->>'overdue')::bigint), 0) FROM b) AS overdue,
            (SELECT coalesce(sum(amount), 0) FROM in_payments WHERE cancelled_at IS NULL AND paid_on >= date_trunc('month', in_today())::date) AS paid_month`)).rows[0]); });
  // Ro'yxat: kechikkanlar birinchi; qidiruv — ism, telefon, raqam
  r.get('/in/contracts', { preHandler: iAny, schema: { querystring: z.object({ q: z.string().trim().max(60).optional(), closed: z.enum(['1']).optional() }) } }, async (req) => {
    need(inAny(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT c.id, c.number, c.customer_name, c.phone, c.item, c.total, c.monthly, c.months, c.start_on, c.status, in_balance(c.id) AS balance
       FROM in_contracts c
       WHERE (c.status = 'active') = $2
         AND ($1::text IS NULL OR lower(c.customer_name) LIKE '%' || lower($1) || '%' OR c.phone LIKE '%' || $1 || '%' OR c.number::text = $1)
       ORDER BY (in_balance(c.id)->>'overdue')::bigint DESC, c.number DESC LIMIT 300`, [req.query.q || null, req.query.closed !== '1'])).rows);
  });
  r.get('/in/contracts/:id', { preHandler: iAny, schema: { params: IdParam } }, async (req) => {
    need(inAny(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      const c = (await tx.query('SELECT c.*, in_balance(c.id) AS balance FROM in_contracts c WHERE c.id = $1', [req.params.id])).rows[0];
      if (!c) throw new AppError(404, 'in_contract_not_found');
      const schedule = (await tx.query('SELECT n, due_on, amount FROM in_schedule WHERE contract_id = $1 ORDER BY n', [req.params.id])).rows;
      const payments = (await tx.query(`SELECT id, amount, payment_type, paid_on, cancelled_at IS NOT NULL AS cancelled FROM in_payments WHERE contract_id = $1
        ORDER BY paid_on DESC, created_at DESC`, [req.params.id])).rows;
      return { ...c, schedule, payments };
    });
  });
  r.post('/in/contracts', { preHandler: im, schema: { body: InCreate } }, async (req, reply) => {
    const key = req.body.down_payment ? idemKey(req) : undefined;
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'in_create', { ...req.body, ...(key ? { idempotency_key: key } : {}) })));
  });
  r.post('/in/contracts/:id/cancel', { preHandler: im, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT in_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.post('/in/contracts/:id/payments', { preHandler: iAny, schema: { params: IdParam, body: z.object({
    amount: z.number().int().positive().max(1_000_000_000_000), payment_type: PayType, paid_on: IsoDate.optional(),
  }) } }, async (req, reply) => {
    need(inAny(req));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'in_pay', { ...req.body, contract_id: req.params.id, idempotency_key: key })));
  });
  r.post('/in/payments/:id/cancel', { preHandler: im, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT in_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
  // Ombordagi tovarlar (shartnoma uchun)
  r.get('/in/products', { preHandler: im, schema: { querystring: z.object({ q: z.string().trim().max(60).optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT id, name, code, sell_price, stock::float8 AS stock FROM products WHERE NOT archived AND stock > 0
       AND ($1::text IS NULL OR lower(name) LIKE '%' || lower($1) || '%' OR code = $1) ORDER BY name LIMIT 30`, [req.query.q || null])).rows));

  // ---------------------------------------------------------------- lombard
  const pm = app.needsModule('pawn', 'pawn.manage');
  r.get('/pw/stats', { preHandler: pm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM pw_loans WHERE status = 'active') AS active,
            (SELECT coalesce(sum(amount), 0) FROM pw_loans WHERE status = 'active') AS portfolio,
            (SELECT coalesce(sum(pw_interest(amount, rate_pct, interest_from, pw_today())), 0) FROM pw_loans WHERE status = 'active') AS accrued,
            (SELECT count(*)::int FROM pw_loans WHERE status = 'active' AND interest_from + term_days < pw_today()) AS overdue,
            (SELECT count(*)::int FROM pw_loans WHERE status = 'forfeited') AS for_sale,
            (SELECT coalesce(sum(interest), 0) FROM pw_payments WHERE cancelled_at IS NULL AND paid_on >= date_trunc('month', pw_today())::date) AS interest_month`)).rows[0]));
  r.get('/pw/loans', { preHandler: pm, schema: { querystring: z.object({ status: z.enum(['active', 'forfeited', 'closed']).optional(), q: z.string().trim().max(60).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT l.id, l.number, l.customer_name, l.phone, l.passport, l.item, l.category, l.weight_g::float8 AS weight_g, l.appraised, l.amount, l.rate_pct::float8 AS rate_pct,
              l.term_days, l.issued_on, l.interest_from, l.status, l.sold_price, l.closed_on, (l.interest_from + l.term_days) AS due_on,
              pw_interest(l.amount, l.rate_pct, l.interest_from, pw_today()) AS interest
       FROM pw_loans l
       WHERE CASE coalesce($1, 'active') WHEN 'closed' THEN l.status IN ('redeemed', 'sold') ELSE l.status = coalesce($1, 'active') END
         AND ($2::text IS NULL OR lower(l.customer_name) LIKE '%' || lower($2) || '%' OR l.phone LIKE '%' || $2 || '%' OR l.passport = upper($2) OR l.number::text = $2)
       ORDER BY (l.interest_from + l.term_days), l.number LIMIT 300`, [req.query.status ?? null, req.query.q || null])).rows));
  r.get('/pw/loans/:id', { preHandler: pm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const l = (await tx.query(`SELECT l.*, l.weight_g::float8 AS weight_g, l.rate_pct::float8 AS rate_pct, (l.interest_from + l.term_days) AS due_on,
        pw_interest(l.amount, l.rate_pct, l.interest_from, pw_today()) AS interest FROM pw_loans l WHERE l.id = $1`, [req.params.id])).rows[0];
    if (!l) throw new AppError(404, 'pawn_not_found');
    const payments = (await tx.query(`SELECT id, kind, principal, interest, payment_type, paid_on, cancelled_at IS NOT NULL AS cancelled FROM pw_payments WHERE loan_id = $1
      ORDER BY created_at DESC`, [req.params.id])).rows;
    return { ...l, payments };
  }));
  r.post('/pw/loans', { preHandler: pm, schema: { body: PwIssue } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pw_issue', req.body))));
  r.post('/pw/loans/:id/payments', { preHandler: pm, schema: { params: IdParam, body: z.object({ kind: z.enum(['foiz', 'qaytarish']), payment_type: PayType }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pw_pay', { ...req.body, loan_id: req.params.id, idempotency_key: key })));
  });
  r.post('/pw/payments/:id/cancel', { preHandler: pm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT pw_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.post('/pw/loans/:id/forfeit', { preHandler: pm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT pw_forfeit($1) AS r', [req.params.id])).rows[0].r));
  r.post('/pw/loans/:id/sell', { preHandler: pm, schema: { params: IdParam, body: z.object({ price: z.number().int().positive().max(1_000_000_000_000), payment_type: PayType }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'pw_sell', { ...req.body, id: req.params.id })));

  // ---------------------------------------------------------------- fermer
  const fm = app.needsModule('farm', 'farm.manage');
  r.get('/fm/fields', { preHandler: fm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT f.id, f.name, f.area_ha::float8 AS area_ha, f.location, f.archived,
            (SELECT json_agg(json_build_object('id', s.id, 'crop', s.crop, 'year', s.year, 'status', s.status, 'summary', fm_summary(s.id)) ORDER BY s.year DESC, s.crop)
             FROM fm_seasons s WHERE s.tenant_id = f.tenant_id AND s.field_id = f.id) AS seasons
     FROM fm_fields f ORDER BY f.archived, f.name`)).rows));
  r.post('/fm/fields', { preHandler: fm, schema: { body: FmFieldSave.required({ name: true, area_ha: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fm_field_save', req.body))));
  r.patch('/fm/fields/:id', { preHandler: fm, schema: { params: IdParam, body: FmFieldSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fm_field_save', { ...req.body, id: req.params.id })));
  r.post('/fm/seasons', { preHandler: fm, schema: { body: z.object({ field_id: Uuid, crop: z.string().trim().min(1).max(60), year: z.number().int().min(2000).max(2100),
    sown_on: IsoDate.optional(), note: z.string().trim().max(300).optional() }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fm_season_create', req.body))));
  r.get('/fm/seasons/:id', { preHandler: fm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const s = (await tx.query(`SELECT s.*, f.name AS field, f.area_ha::float8 AS area_ha, fm_summary(s.id) AS summary FROM fm_seasons s
      JOIN fm_fields f ON f.tenant_id = s.tenant_id AND f.id = s.field_id WHERE s.id = $1`, [req.params.id])).rows[0];
    if (!s) throw new AppError(404, 'season_not_found');
    const costs = (await tx.query(`SELECT id, kind, amount, qty::float8 AS qty, unit, method, spent_on, note, cancelled_at IS NOT NULL AS cancelled FROM fm_costs
      WHERE season_id = $1 ORDER BY spent_on DESC, created_at DESC`, [req.params.id])).rows;
    const harvests = (await tx.query(`SELECT id, qty_kg::float8 AS qty_kg, harvested_on, note, cancelled_at IS NOT NULL AS cancelled FROM fm_harvests
      WHERE season_id = $1 ORDER BY harvested_on DESC`, [req.params.id])).rows;
    const sales = (await tx.query(`SELECT id, buyer, phone, qty_kg::float8 AS qty_kg, price, total, payment_type, sold_on, cancelled_at IS NOT NULL AS cancelled FROM fm_sales
      WHERE season_id = $1 ORDER BY sold_on DESC, created_at DESC`, [req.params.id])).rows;
    return { ...s, costs, harvests, sales };
  }));
  r.post('/fm/seasons/:id/close', { preHandler: fm, schema: { params: IdParam, body: z.object({ closed: z.boolean() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT fm_season_close($1, $2) AS r', [req.params.id, req.body.closed])).rows[0].r));
  r.post('/fm/costs', { preHandler: fm, schema: { body: FmCostAdd } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fm_cost_add', { ...req.body, idempotency_key: key })));
  });
  r.post('/fm/harvests', { preHandler: fm, schema: { body: z.object({ season_id: Uuid, qty_kg: z.number().positive().max(100_000_000), harvested_on: IsoDate.optional(),
    note: z.string().trim().max(200).optional() }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fm_harvest_add', req.body))));
  r.post('/fm/sales', { preHandler: fm, schema: { body: FmSell } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fm_sell', { ...req.body, idempotency_key: key })));
  });
  r.post('/fm/:kind/:id/cancel', { preHandler: fm, schema: { params: z.object({ kind: z.enum(['cost', 'harvest', 'sale']), id: Uuid }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT fm_cancel($1, $2) AS r', [req.params.kind, req.params.id])).rows[0].r));
}
