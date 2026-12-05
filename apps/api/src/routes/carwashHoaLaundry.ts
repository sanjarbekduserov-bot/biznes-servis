import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CwOrderCreate, CwServiceSave, HoaTariffSave, HoaUnitSave, IsoDate, LdOrderCreate, LdPriceSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Avtoyuvish (047), TSJ (048), kir yuvish (049).
export async function carwashHoaLaundryRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const can = (req: FastifyRequest, p: string) => (req.auth!.perms as string[]).includes(p);
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };

  // ---------------------------------------------------------------- avtoyuvish
  // Qabul (carwash.desk, kassir ham): buyurtma, holat, to'lov. Boshqaruv (carwash.manage): xizmatlar, bokslar, yuvuvchilar hisoboti.
  const cAny = app.needsModule('carwash');
  const cm = app.needsModule('carwash', 'carwash.manage');
  const cwDesk = (req: FastifyRequest) => can(req, 'carwash.desk') || can(req, 'carwash.manage');
  r.get('/cw/stats', { preHandler: cAny }, async (req) => { need(cwDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH d AS (SELECT (date_trunc('day', now() AT TIME ZONE tn.timezone) AT TIME ZONE tn.timezone) AS a FROM tenants tn WHERE tn.id = app_tenant())
     SELECT (SELECT count(*)::int FROM cw_orders, d WHERE status = 'paid' AND paid_at >= d.a) AS cars_today,
            (SELECT coalesce(sum(total - discount), 0) FROM cw_orders, d WHERE status = 'paid' AND paid_at >= d.a) AS revenue_today,
            (SELECT count(*)::int FROM cw_orders WHERE status = 'queue') AS queue,
            (SELECT count(*)::int FROM cw_orders WHERE status IN ('washing', 'done')) AS in_work`)).rows[0]); });
  r.get('/cw/boxes', { preHandler: cAny }, async (req) => { need(cwDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT b.id, b.name, b.archived, o.id AS order_id, o.number, c.plate, o.started_at
     FROM cw_boxes b LEFT JOIN cw_orders o ON o.tenant_id = b.tenant_id AND o.box_id = b.id AND o.status = 'washing'
     LEFT JOIN cw_cars c ON c.tenant_id = o.tenant_id AND c.id = o.car_id ORDER BY b.archived, b.name`)).rows); });
  r.post('/cw/boxes', { preHandler: cm, schema: { body: z.object({ name: z.string().trim().min(1).max(40) }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_box_save', req.body))));
  r.patch('/cw/boxes/:id', { preHandler: cm, schema: { params: IdParam, body: z.object({ name: z.string().trim().min(1).max(40).optional(), archived: z.boolean().optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_box_save', { ...req.body, id: req.params.id })));
  r.get('/cw/services', { preHandler: cAny }, async (req) => { need(cwDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, price, duration_min, archived FROM cw_services ORDER BY archived, price DESC')).rows); });
  r.post('/cw/services', { preHandler: cm, schema: { body: CwServiceSave.required({ name: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_service_save', req.body))));
  r.patch('/cw/services/:id', { preHandler: cm, schema: { params: IdParam, body: CwServiceSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_service_save', { ...req.body, id: req.params.id })));
  r.get('/cw/washers', { preHandler: cAny }, async (req) => { need(cwDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT id, name FROM users WHERE status = 'active' AND role IN ('staff', 'master', 'cashier', 'manager', 'owner') ORDER BY role = 'owner', name`)).rows); });
  // Mashina raqami bo'yicha karta (oxirgi tashriflar)
  r.get('/cw/cars', { preHandler: cAny, schema: { querystring: z.object({ plate: z.string().trim().min(2).max(14) }) } }, async (req) => {
    need(cwDesk(req));
    const plate = req.query.plate.toUpperCase().replace(/\s/g, '');
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT c.id, c.plate, c.model, c.owner_name, c.phone,
              (SELECT count(*)::int FROM cw_orders o WHERE o.tenant_id = c.tenant_id AND o.car_id = c.id AND o.status = 'paid') AS visits,
              (SELECT max(o.paid_at) FROM cw_orders o WHERE o.tenant_id = c.tenant_id AND o.car_id = c.id AND o.status = 'paid') AS last_visit
       FROM cw_cars c WHERE c.plate LIKE '%' || $1 || '%' ORDER BY c.plate = $1 DESC, c.plate LIMIT 10`, [plate])).rows);
  });
  // Ish taxtasi: navbat, yuvilmoqda, tayyor + bugun to'langanlar
  r.get('/cw/orders', { preHandler: cAny }, async (req) => { need(cwDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH d AS (SELECT (date_trunc('day', now() AT TIME ZONE tn.timezone) AT TIME ZONE tn.timezone) AS a FROM tenants tn WHERE tn.id = app_tenant())
     SELECT o.id, o.number, o.status, o.total, o.discount, o.payment_type, o.created_at, o.started_at, o.done_at, o.paid_at, o.note, o.box_id, b.name AS box,
            o.washer_id, u.name AS washer, o.washer_pct, c.plate, c.model, c.owner_name, c.phone,
            (SELECT string_agg(i.name, ', ' ORDER BY i.line_no) FROM cw_order_items i WHERE i.tenant_id = o.tenant_id AND i.order_id = o.id) AS services,
            (SELECT count(*)::int FROM cw_orders x WHERE x.tenant_id = o.tenant_id AND x.car_id = o.car_id AND x.status = 'paid') AS visits
     FROM cw_orders o JOIN cw_cars c ON c.tenant_id = o.tenant_id AND c.id = o.car_id
     LEFT JOIN cw_boxes b ON b.tenant_id = o.tenant_id AND b.id = o.box_id LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.washer_id, d
     WHERE o.status IN ('queue', 'washing', 'done') OR (o.status = 'paid' AND o.paid_at >= d.a)
     ORDER BY CASE o.status WHEN 'done' THEN 0 WHEN 'washing' THEN 1 WHEN 'queue' THEN 2 ELSE 3 END, o.number DESC LIMIT 300`)).rows); });
  r.post('/cw/orders', { preHandler: cAny, schema: { body: CwOrderCreate } }, async (req, reply) => {
    need(cwDesk(req));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_order_create', { ...req.body, idempotency_key: key })));
  });
  r.post('/cw/orders/:id/status', { preHandler: cAny, schema: { params: IdParam, body: z.object({ status: z.enum(['queue', 'washing', 'done', 'cancelled']), box_id: Uuid.optional(),
    washer_id: Uuid.optional() }) } }, async (req) => {
    need(cwDesk(req));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_status', { ...req.body, id: req.params.id }));
  });
  r.post('/cw/orders/:id/pay', { preHandler: cAny, schema: { params: IdParam, body: z.object({ payment_type: z.enum(['naqd', 'karta', 'click_payme']),
    discount: z.number().int().min(0).max(1_000_000_000).optional() }) } }, async (req) => {
    need(cwDesk(req));
    if (req.body.discount && !can(req, 'carwash.manage')) throw new AppError(403, 'forbidden');
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'cw_pay', { ...req.body, id: req.params.id }));
  });
  // Yuvuvchilar hisoboti: davr bo'yicha mashinalar, tushum, ulush
  r.get('/cw/report', { preHandler: cm, schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT coalesce(u.name, 'Yuvuvchisiz') AS washer, count(*)::int AS cars, sum(o.total - o.discount)::bigint AS revenue,
            sum(round((o.total - o.discount) * o.washer_pct / 100.0))::bigint AS share
     FROM cw_orders o LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.washer_id JOIN tenants tn ON tn.id = o.tenant_id
     WHERE o.status = 'paid' AND local_day(o.paid_at, tn.timezone) BETWEEN $1 AND $2
     GROUP BY u.name ORDER BY revenue DESC`, [req.query.from, req.query.to])).rows));

  // ---------------------------------------------------------------- TSJ
  const hm = app.needsModule('hoa', 'hoa.manage');
  r.get('/hoa/stats', { preHandler: hm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH m AS (SELECT date_trunc('month', hoa_today())::date AS a)
     SELECT (SELECT count(*)::int FROM hoa_units WHERE NOT archived) AS units,
            (SELECT count(*)::int FROM hoa_units u WHERE NOT archived AND (hoa_balance(u.id)->>'debt')::bigint > 0) AS debtors,
            (SELECT coalesce(sum(greatest((hoa_balance(u.id)->>'debt')::bigint, 0)), 0) FROM hoa_units u) AS debt,
            (SELECT coalesce(sum(amount), 0) FROM hoa_payments, m WHERE cancelled_at IS NULL AND paid_on >= m.a) AS paid_month,
            (SELECT coalesce(sum(amount), 0) FROM hoa_charges, m WHERE month = m.a) AS charged_month,
            (SELECT coalesce(sum(amount), 0) FROM hoa_expenses, m WHERE cancelled_at IS NULL AND spent_on >= m.a) AS expenses_month`)).rows[0]));
  r.get('/hoa/units', { preHandler: hm, schema: { querystring: z.object({ debt: z.enum(['1']).optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT * FROM (SELECT u.id, u.number, u.entrance, u.floor, u.area_m2::float8 AS area_m2, u.owner_name, u.phone, u.residents, u.archived, hoa_balance(u.id) AS balance
       FROM hoa_units u) x
     WHERE ($1::boolean IS NOT TRUE OR (balance->>'debt')::bigint > 0)
     ORDER BY archived, CASE WHEN number ~ '^[0-9]+$' THEN number::int END NULLS LAST, number LIMIT 2000`, [req.query.debt === '1'])).rows));
  r.get('/hoa/units/:id', { preHandler: hm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const u = (await tx.query('SELECT u.*, u.area_m2::float8 AS area_m2, hoa_balance(u.id) AS balance FROM hoa_units u WHERE u.id = $1', [req.params.id])).rows[0];
    if (!u) throw new AppError(404, 'hoa_unit_not_found');
    const charges = (await tx.query(`SELECT c.month, sum(c.amount)::bigint AS amount, string_agg(t.name || ': ' || replace(to_char(c.amount, 'FM999,999,999,999'), ',', ' '), ', ' ORDER BY t.name) AS detail
      FROM hoa_charges c JOIN hoa_tariffs t ON t.tenant_id = c.tenant_id AND t.id = c.tariff_id WHERE c.unit_id = $1 GROUP BY c.month ORDER BY c.month DESC LIMIT 24`, [req.params.id])).rows;
    const payments = (await tx.query(`SELECT id, amount, payment_type, paid_on, cancelled_at IS NOT NULL AS cancelled FROM hoa_payments WHERE unit_id = $1
      ORDER BY paid_on DESC, created_at DESC LIMIT 100`, [req.params.id])).rows;
    return { ...u, charges, payments };
  }));
  r.post('/hoa/units', { preHandler: hm, schema: { body: HoaUnitSave.required({ number: true, area_m2: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hoa_unit_save', req.body))));
  r.patch('/hoa/units/:id', { preHandler: hm, schema: { params: IdParam, body: HoaUnitSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hoa_unit_save', { ...req.body, id: req.params.id })));
  r.get('/hoa/tariffs', { preHandler: hm }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, basis, rate, active FROM hoa_tariffs ORDER BY active DESC, name')).rows));
  r.post('/hoa/tariffs', { preHandler: hm, schema: { body: HoaTariffSave.required({ name: true, basis: true, rate: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hoa_tariff_save', req.body))));
  r.patch('/hoa/tariffs/:id', { preHandler: hm, schema: { params: IdParam, body: HoaTariffSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hoa_tariff_save', { ...req.body, id: req.params.id })));
  r.post('/hoa/generate', { preHandler: hm, schema: { body: z.object({ month: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT hoa_generate($1) AS r', [req.body.month])).rows[0].r));
  r.post('/hoa/units/:id/payments', { preHandler: hm, schema: { params: IdParam, body: z.object({ amount: z.number().int().positive().max(1_000_000_000_000),
    payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), paid_on: IsoDate.optional() }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hoa_pay', { ...req.body, unit_id: req.params.id, idempotency_key: key })));
  });
  r.post('/hoa/payments/:id/cancel', { preHandler: hm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT hoa_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.get('/hoa/expenses', { preHandler: hm, schema: { querystring: z.object({ month: IsoDate.optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT e.id, e.kind, e.amount, e.method, e.spent_on, e.note, e.cancelled_at IS NOT NULL AS cancelled, u.name AS user_name
     FROM hoa_expenses e JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.user_id
     WHERE date_trunc('month', e.spent_on) = date_trunc('month', coalesce($1::date, hoa_today())) ORDER BY e.spent_on DESC, e.created_at DESC`, [req.query.month ?? null])).rows));
  r.post('/hoa/expenses', { preHandler: hm, schema: { body: z.object({ kind: z.enum(['tozalash', 'lift', 'elektr', 'suv', 'tamir', 'qorovul', 'boshqa']),
    amount: z.number().int().positive().max(1_000_000_000_000), method: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), spent_on: IsoDate.optional(),
    note: z.string().trim().max(200).optional() }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'hoa_expense_add', { ...req.body, idempotency_key: key })));
  });
  r.post('/hoa/expenses/:id/cancel', { preHandler: hm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT hoa_expense_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- kir yuvish
  const lAny = app.needsModule('laundry');
  const lm = app.needsModule('laundry', 'laundry.manage');
  const ldDesk = (req: FastifyRequest) => can(req, 'laundry.desk') || can(req, 'laundry.manage');
  r.get('/ld/stats', { preHandler: lAny }, async (req) => { need(ldDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM ld_orders WHERE status IN ('received', 'washing')) AS in_work,
            (SELECT count(*)::int FROM ld_orders WHERE status IN ('received', 'washing') AND ready_on <= ld_today()) AS due_today,
            (SELECT count(*)::int FROM ld_orders WHERE status = 'ready') AS ready,
            (SELECT count(*)::int FROM ld_orders WHERE status = 'ready' AND ready_at < now() - interval '7 days') AS forgotten,
            (SELECT coalesce(sum(amount), 0) FROM ld_payments WHERE cancelled_at IS NULL AND created_at >= date_trunc('month', now())) AS paid_month`)).rows[0]); });
  r.get('/ld/prices', { preHandler: lAny }, async (req) => { need(ldDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, unit, price, days, archived FROM ld_prices ORDER BY archived, name')).rows); });
  r.post('/ld/prices', { preHandler: lm, schema: { body: LdPriceSave.required({ name: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ld_price_save', req.body))));
  r.patch('/ld/prices/:id', { preHandler: lm, schema: { params: IdParam, body: LdPriceSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ld_price_save', { ...req.body, id: req.params.id })));
  // Ro'yxat: holat bo'yicha; qidiruv — chipta raqami, ism, telefon
  r.get('/ld/orders', { preHandler: lAny, schema: { querystring: z.object({ status: z.enum(['work', 'ready', 'issued']).optional(), q: z.string().trim().max(60).optional() }) } }, async (req) => {
    need(ldDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT o.id, o.number, o.customer_name, o.phone, o.status, o.ready_on, o.total, ld_paid(o.id) AS paid, o.delivery, o.address, o.created_at, o.ready_at, o.issued_at,
              (SELECT string_agg(l.name || ' × ' || trim(trailing '.' FROM trim(trailing '0' FROM l.qty::text)), ', ' ORDER BY l.line_no) FROM ld_lines l WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id) AS items
       FROM ld_orders o
       WHERE CASE coalesce($1, 'work') WHEN 'work' THEN o.status IN ('received', 'washing') WHEN 'ready' THEN o.status = 'ready'
             ELSE o.status IN ('issued', 'cancelled') AND o.created_at >= now() - interval '60 days' END
         AND ($2::text IS NULL OR o.number::text = $2 OR lower(o.customer_name) LIKE '%' || lower($2) || '%' OR o.phone LIKE '%' || $2 || '%')
       ORDER BY CASE WHEN coalesce($1, 'work') = 'issued' THEN NULL ELSE o.ready_on END, o.number DESC LIMIT 300`, [req.query.status ?? null, req.query.q || null])).rows);
  });
  r.get('/ld/orders/:id', { preHandler: lAny, schema: { params: IdParam } }, async (req) => {
    need(ldDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      const o = (await tx.query('SELECT o.*, ld_paid(o.id) AS paid FROM ld_orders o WHERE o.id = $1', [req.params.id])).rows[0];
      if (!o) throw new AppError(404, 'ld_order_not_found');
      const lines = (await tx.query('SELECT line_no, name, unit, qty::float8 AS qty, price, amount, note FROM ld_lines WHERE order_id = $1 ORDER BY line_no', [req.params.id])).rows;
      const payments = (await tx.query(`SELECT id, amount, payment_type, created_at, cancelled_at IS NOT NULL AS cancelled FROM ld_payments WHERE order_id = $1
        ORDER BY created_at DESC`, [req.params.id])).rows;
      return { ...o, lines, payments };
    });
  });
  r.post('/ld/orders', { preHandler: lAny, schema: { body: LdOrderCreate } }, async (req, reply) => {
    need(ldDesk(req));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ld_order_create', { ...req.body, idempotency_key: key })));
  });
  r.post('/ld/orders/:id/status', { preHandler: lAny, schema: { params: IdParam, body: z.object({ status: z.enum(['washing', 'ready', 'issued', 'cancelled']), force: z.boolean().optional() }) } }, async (req) => {
    need(ldDesk(req));
    if (req.body.force && !can(req, 'laundry.manage')) throw new AppError(403, 'forbidden');
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ld_status', { ...req.body, id: req.params.id }));
  });
  r.post('/ld/orders/:id/payments', { preHandler: lAny, schema: { params: IdParam, body: z.object({ amount: z.number().int().positive().max(1_000_000_000_000).optional(),
    payment_type: z.enum(['naqd', 'karta', 'click_payme']) }) } }, async (req, reply) => {
    need(ldDesk(req));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ld_pay', { ...req.body, order_id: req.params.id, idempotency_key: key })));
  });
  r.post('/ld/payments/:id/cancel', { preHandler: lm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT ld_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
}
