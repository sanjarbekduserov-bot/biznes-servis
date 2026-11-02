import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AsOrderCreate, AtOrderCreate, IsoDate, Phone, Uuid, WdClientSave } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Avtoservis (062), buyurtma sexi (063), suv yetkazish (064).
const Pay = z.enum(['naqd', 'karta', 'click_payme']);
const Money = z.number().int().positive().max(1_000_000_000_000);
export async function autoAtelierWaterRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const can = (req: FastifyRequest, p: string) => (req.auth!.perms as string[]).includes(p);
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };
  type Tx = { query: (s: string, a?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

  // ---------------------------------------------------------------- avtoservis
  // Qabul (autoservice.desk, kassir ham): buyurtma, qatorlar, to'lov. Mexanik (autoservice.work): o'z buyurtmalari, holat; pulsiz.
  const aAny = app.needsModule('autoservice');
  const aDesk = (req: FastifyRequest) => can(req, 'autoservice.desk') || can(req, 'autoservice.manage');
  const aSee = (req: FastifyRequest) => aDesk(req) || can(req, 'autoservice.work');
  const asOwn = async (tx: Tx, req: FastifyRequest, id: string) => {
    if (aDesk(req)) return;
    if (!(await tx.query('SELECT 1 FROM as_orders WHERE id = $1 AND mechanic_id = app_user_id()', [id])).rows[0]) throw new AppError(403, 'forbidden');
  };

  r.get('/as/stats', { preHandler: aAny }, async (req) => { need(aDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH tz AS (SELECT timezone, local_day(now(), timezone) AS today FROM tenants WHERE id = app_tenant())
     SELECT (SELECT count(*)::int FROM as_orders WHERE status IN ('received', 'repair')) AS in_work,
            (SELECT count(*)::int FROM as_orders WHERE status = 'ready') AS ready,
            (SELECT coalesce(sum(p.amount), 0)::bigint FROM as_payments p, tz WHERE p.cancelled_at IS NULL AND local_day(p.created_at, tz.timezone) = tz.today) AS paid_today,
            (SELECT coalesce(sum(o.works_total + o.parts_total - o.discount - as_paid(o.id)), 0)::bigint FROM as_orders o WHERE o.status = 'issued') AS debt,
            (SELECT count(*)::int FROM as_cars c, tz WHERE c.next_service_on BETWEEN tz.today - 30 AND tz.today + 7) AS service_due`)).rows[0]); });
  r.get('/as/mechanics', { preHandler: aAny }, async (req) => { need(aDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT id, name FROM users WHERE status = 'active' AND role IN ('master', 'staff', 'manager', 'owner') ORDER BY role = 'owner', name`)).rows); });
  r.get('/as/orders', { preHandler: aAny, schema: { querystring: z.object({ status: z.enum(['open', 'done']).default('open'), q: z.string().trim().max(40).optional() }) } }, async (req) => {
    need(aSee(req));
    const mine = !aDesk(req);
    const q = req.query.q?.toUpperCase().replace(/\s/g, '') || null;
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT o.id, o.number, o.status, o.complaint, o.mileage, o.created_at, o.mechanic_id, u.name AS mechanic_name, c.plate, c.model, c.owner_name, c.phone,
              ${mine ? 'NULL::bigint AS total, NULL::bigint AS paid' : 'o.works_total + o.parts_total - o.discount AS total, as_paid(o.id) AS paid'}
       FROM as_orders o JOIN as_cars c ON c.tenant_id = o.tenant_id AND c.id = o.car_id LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.mechanic_id
       WHERE (CASE WHEN $1 = 'open' THEN o.status IN ('received', 'repair', 'ready') ELSE o.status IN ('issued', 'cancelled') END)
         AND ($2::boolean = false OR o.mechanic_id = app_user_id()) AND ($3::text IS NULL OR c.plate LIKE '%' || $3 || '%')
       ORDER BY o.created_at DESC LIMIT 200`, [req.query.status, mine, q])).rows);
  });
  r.post('/as/orders', { preHandler: aAny, schema: { body: AsOrderCreate } }, async (req, reply) => {
    need(aDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'as_order_create', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.get('/as/orders/:id', { preHandler: aAny, schema: { params: IdParam } }, async (req) => {
    need(aSee(req));
    const money = aDesk(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      await asOwn(tx as unknown as Tx, req, req.params.id);
      const o = (await tx.query(
        `SELECT o.id, o.number, o.status, o.complaint, o.mileage, o.mechanic_id, o.mechanic_pct, o.works_total, o.parts_total, o.discount, o.created_at, u.name AS mechanic_name,
                c.id AS car_id, c.plate, c.model, c.year, c.owner_name, c.phone, c.next_service_on
         FROM as_orders o JOIN as_cars c ON c.tenant_id = o.tenant_id AND c.id = o.car_id LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.mechanic_id WHERE o.id = $1`, [req.params.id])).rows[0];
      if (!o) throw new AppError(404, 'as_order_not_found');
      const lines = (await tx.query(`SELECT id, kind, name, product_id, qty::float8 AS qty, ${money ? 'price' : '0::bigint AS price'} FROM as_lines WHERE order_id = $1 ORDER BY created_at`, [req.params.id])).rows;
      const payments = money ? (await tx.query(`SELECT id, amount, payment_type, created_at, cancelled_at IS NOT NULL AS cancelled FROM as_payments WHERE order_id = $1 ORDER BY created_at DESC`, [req.params.id])).rows : [];
      const history = (await tx.query(
        `SELECT h.id, h.number, h.created_at, h.mileage, h.complaint, h.status FROM as_orders h WHERE h.car_id = $1 AND h.id <> $2 ORDER BY h.created_at DESC LIMIT 20`, [o.car_id, req.params.id])).rows;
      const out = { ...o, lines, payments, history };
      return money ? out : { ...out, works_total: 0, parts_total: 0, discount: 0, mechanic_pct: undefined };
    });
  });
  r.post('/as/orders/:id/lines', { preHandler: aAny, schema: { params: IdParam, body: z.object({ name: z.string().trim().min(1).max(160).optional(), product_id: Uuid.optional(), qty: z.number().positive().max(100000).optional(), price: z.number().int().min(0).optional() }) } }, async (req, reply) => {
    need(aDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'as_line_add', { ...req.body, order_id: req.params.id })));
  });
  r.delete('/as/lines/:id', { preHandler: aAny, schema: { params: IdParam } }, async (req) => {
    need(aDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT as_line_remove($1) AS r', [req.params.id])).rows[0].r);
  });
  r.post('/as/orders/:id/status', { preHandler: aAny, schema: { params: IdParam, body: z.object({ status: z.enum(['received', 'repair', 'ready', 'issued', 'cancelled']), mechanic_id: Uuid.optional(), force: z.boolean().optional(), next_service_on: IsoDate.optional(), discount: z.number().int().min(0).optional() }) } }, async (req) => {
    need(aSee(req));
    // Mexanik: faqat ish holati; topshirish, chegirma, bekor — qabulda; chegirma va to'lovsiz berish — boshqaruv
    if (!aDesk(req)) need(['repair', 'ready'].includes(req.body.status) && !req.body.mechanic_id);
    if (req.body.discount || req.body.force) need(can(req, 'autoservice.manage'));
    return withTenant(db, ctxOf(req), async (tx) => { await asOwn(tx as unknown as Tx, req, req.params.id); return callFn(tx, 'as_status', { ...req.body, id: req.params.id }); });
  });
  r.post('/as/orders/:id/mechanic', { preHandler: aAny, schema: { params: IdParam, body: z.object({ mechanic_id: Uuid }) } }, async (req) => {
    need(aDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT as_set_mechanic($1, $2) AS r', [req.params.id, req.body.mechanic_id])).rows[0].r);
  });
  r.post('/as/orders/:id/payments', { preHandler: aAny, schema: { params: IdParam, body: z.object({ amount: Money, payment_type: Pay }) } }, async (req, reply) => {
    need(aDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'as_pay', { ...req.body, order_id: req.params.id, idempotency_key: idemKey(req) })));
  });
  r.post('/as/payments/:id/cancel', { preHandler: app.needsModule('autoservice', 'autoservice.manage'), schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT as_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
  // Keyingi xizmati yaqinlashgan mashinalar
  r.get('/as/service-due', { preHandler: aAny }, async (req) => { need(aDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT c.id, c.plate, c.model, c.owner_name, c.phone, c.next_service_on, c.next_service_on - local_day(now(), tn.timezone) AS days_left
     FROM as_cars c JOIN tenants tn ON tn.id = c.tenant_id WHERE c.next_service_on BETWEEN local_day(now(), tn.timezone) - 30 AND local_day(now(), tn.timezone) + 7
     ORDER BY c.next_service_on LIMIT 100`)).rows); });
  // Mexaniklar hisoboti: berilgan buyurtmalar bo'yicha ish summasi va ulush
  r.get('/as/report', { preHandler: app.needsModule('autoservice', 'autoservice.manage'), schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT u.id, u.name, count(*)::int AS orders, sum(o.works_total)::bigint AS works, sum(o.parts_total)::bigint AS parts, sum(round(o.works_total * o.mechanic_pct / 100.0))::bigint AS share
       FROM as_orders o JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.mechanic_id JOIN tenants tn ON tn.id = o.tenant_id
       WHERE o.status = 'issued' AND local_day(o.issued_at, tn.timezone) BETWEEN $1::date AND $2::date GROUP BY u.id, u.name ORDER BY works DESC`, [req.query.from, req.query.to])).rows));

  // ---------------------------------------------------------------- buyurtma sexi
  const bAny = app.needsModule('atelier');
  const bDesk = (req: FastifyRequest) => can(req, 'atelier.desk') || can(req, 'atelier.manage');
  const bSee = (req: FastifyRequest) => bDesk(req) || can(req, 'atelier.work');
  const atOwn = async (tx: Tx, req: FastifyRequest, id: string) => {
    if (bDesk(req)) return;
    if (!(await tx.query('SELECT 1 FROM at_orders WHERE id = $1 AND master_id = app_user_id()', [id])).rows[0]) throw new AppError(403, 'forbidden');
  };
  r.get('/at/stats', { preHandler: bAny }, async (req) => { need(bDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH tz AS (SELECT timezone, local_day(now(), timezone) AS today FROM tenants WHERE id = app_tenant())
     SELECT (SELECT count(*)::int FROM at_orders WHERE status IN ('new', 'work', 'fitting')) AS in_work,
            (SELECT count(*)::int FROM at_orders WHERE status = 'ready') AS ready,
            (SELECT count(*)::int FROM at_orders o, tz WHERE o.status IN ('new', 'work', 'fitting') AND o.due_on < tz.today) AS late,
            (SELECT coalesce(sum(o.price - at_paid(o.id)), 0)::bigint FROM at_orders o WHERE o.status NOT IN ('cancelled')) AS unpaid,
            (SELECT coalesce(sum(p.amount), 0)::bigint FROM at_payments p, tz WHERE p.cancelled_at IS NULL AND date_trunc('month', local_day(p.created_at, tz.timezone)) = date_trunc('month', tz.today)) AS paid_month`)).rows[0]); });
  r.get('/at/masters', { preHandler: bAny }, async (req) => { need(bDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT id, name FROM users WHERE status = 'active' AND role IN ('master', 'staff', 'manager', 'owner') ORDER BY role = 'owner', name`)).rows); });
  r.get('/at/customers', { preHandler: bAny, schema: { querystring: z.object({ phone: Phone }) } }, async (req) => { need(bDesk(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, phone, measurements, note FROM at_customers WHERE phone = $1', [req.query.phone])).rows[0] ?? null); });
  r.get('/at/orders', { preHandler: bAny, schema: { querystring: z.object({ status: z.enum(['open', 'done']).default('open'), q: z.string().trim().max(60).optional() }) } }, async (req) => {
    need(bSee(req));
    const mine = !bDesk(req);
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT o.id, o.number, o.title, o.status, o.due_on, o.created_at, o.master_id, u.name AS master_name, c.name AS customer_name, c.phone,
              ${mine ? 'NULL::bigint AS price, NULL::bigint AS paid' : 'o.price, at_paid(o.id) AS paid'}, o.due_on - local_day(now(), tn.timezone) AS days_left
       FROM at_orders o JOIN at_customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.master_id JOIN tenants tn ON tn.id = o.tenant_id
       WHERE (CASE WHEN $1 = 'open' THEN o.status IN ('new', 'work', 'fitting', 'ready') ELSE o.status IN ('issued', 'cancelled') END)
         AND ($2::boolean = false OR o.master_id = app_user_id()) AND ($3::text IS NULL OR c.name ILIKE '%' || $3 || '%' OR c.phone LIKE '%' || $3 || '%' OR o.title ILIKE '%' || $3 || '%')
       ORDER BY ${req.query.status === 'open' ? 'o.due_on' : 'o.created_at DESC'} LIMIT 200`, [req.query.status, mine, req.query.q || null])).rows);
  });
  r.post('/at/orders', { preHandler: bAny, schema: { body: AtOrderCreate } }, async (req, reply) => {
    need(bDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'at_order_create', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.get('/at/orders/:id', { preHandler: bAny, schema: { params: IdParam } }, async (req) => {
    need(bSee(req));
    const money = bDesk(req);
    return withTenant(db, ctxOf(req), async (tx) => {
      await atOwn(tx as unknown as Tx, req, req.params.id);
      const o = (await tx.query(
        `SELECT o.id, o.number, o.title, o.details, o.measurements, o.price, o.due_on, o.status, o.master_id, u.name AS master_name, o.created_at, c.name AS customer_name, c.phone, c.id AS customer_id
         FROM at_orders o JOIN at_customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.master_id WHERE o.id = $1`, [req.params.id])).rows[0];
      if (!o) throw new AppError(404, 'at_order_not_found');
      if (!money) return { ...o, price: 0, paid: 0, payments: [], costs: [] };
      const payments = (await tx.query(`SELECT id, amount, payment_type, created_at, cancelled_at IS NOT NULL AS cancelled FROM at_payments WHERE order_id = $1 ORDER BY created_at DESC`, [req.params.id])).rows;
      const costs = (await tx.query(`SELECT id, name, amount, method, created_at, cancelled_at IS NOT NULL AS cancelled FROM at_costs WHERE order_id = $1 ORDER BY created_at DESC`, [req.params.id])).rows;
      const paid = (await tx.query('SELECT at_paid($1) AS p', [req.params.id])).rows[0].p;
      return { ...o, paid, payments, costs };
    });
  });
  r.patch('/at/orders/:id', { preHandler: bAny, schema: { params: IdParam, body: z.object({ title: z.string().trim().min(1).max(160).optional(), details: z.string().trim().max(2000).optional(), price: z.number().int().min(0).optional(), due_on: IsoDate.optional(), master_id: z.union([Uuid, z.literal('')]).optional() }) } }, async (req) => {
    need(bDesk(req));
    if (req.body.price !== undefined) need(can(req, 'atelier.manage'));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'at_order_update', { ...req.body, id: req.params.id }));
  });
  r.post('/at/orders/:id/status', { preHandler: bAny, schema: { params: IdParam, body: z.object({ status: z.enum(['new', 'work', 'fitting', 'ready', 'issued', 'cancelled']), force: z.boolean().optional() }) } }, async (req) => {
    need(bSee(req));
    if (!bDesk(req)) need(['work', 'fitting', 'ready'].includes(req.body.status));
    if (req.body.force) need(can(req, 'atelier.manage'));
    return withTenant(db, ctxOf(req), async (tx) => { await atOwn(tx as unknown as Tx, req, req.params.id); return callFn(tx, 'at_status', { ...req.body, id: req.params.id }); });
  });
  r.post('/at/orders/:id/payments', { preHandler: bAny, schema: { params: IdParam, body: z.object({ amount: Money, payment_type: Pay }) } }, async (req, reply) => {
    need(bDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'at_pay', { ...req.body, order_id: req.params.id, idempotency_key: idemKey(req) })));
  });
  r.post('/at/payments/:id/cancel', { preHandler: app.needsModule('atelier', 'atelier.manage'), schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT at_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.post('/at/orders/:id/costs', { preHandler: bAny, schema: { params: IdParam, body: z.object({ name: z.string().trim().min(1).max(160), amount: Money, method: Pay }) } }, async (req, reply) => {
    need(bDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'at_cost_add', { ...req.body, order_id: req.params.id })));
  });
  r.post('/at/costs/:id/cancel', { preHandler: app.needsModule('atelier', 'atelier.manage'), schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT at_cost_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- suv yetkazish
  const wAny = app.needsModule('water');
  const wm = app.needsModule('water', 'water.manage');
  const wDesk = (req: FastifyRequest) => can(req, 'water.desk') || can(req, 'water.manage');
  const wSee = (req: FastifyRequest) => wDesk(req) || can(req, 'water.courier');
  r.get('/wd/stats', { preHandler: wAny }, async (req) => { need(wDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH tz AS (SELECT timezone, local_day(now(), timezone) AS today FROM tenants WHERE id = app_tenant())
     SELECT (SELECT count(*)::int FROM wd_orders WHERE status IN ('new', 'way')) AS open_orders,
            (SELECT coalesce(sum(o.delivered), 0)::int FROM wd_orders o, tz WHERE o.status = 'done' AND local_day(o.done_at, tz.timezone) = tz.today) AS delivered_today,
            (SELECT coalesce(sum(greatest(wd_debt(c.id), 0)), 0)::bigint FROM wd_clients c) AS debt,
            (SELECT coalesce(sum(wd_bottles(c.id)), 0)::bigint FROM wd_clients c) AS bottles_out`)).rows[0]); });
  r.get('/wd/settings', { preHandler: wAny }, async (req) => { need(wDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT price, interval_days FROM wd_conf()')).rows[0]); });
  r.put('/wd/settings', { preHandler: wm, schema: { body: z.object({ price: z.number().int().min(0).optional(), interval_days: z.number().int().min(1).max(90).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_settings_save', req.body)));
  r.get('/wd/couriers', { preHandler: wAny }, async (req) => { need(wDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT u.id, u.name, wd_courier_cash(u.id) AS cash FROM users u WHERE u.status = 'active' AND u.role IN ('courier', 'staff', 'driver') ORDER BY u.name`)).rows); });
  // Mijozlar: qarz, idish, vaqti kelganlar (due=1)
  r.get('/wd/clients', { preHandler: wAny, schema: { querystring: z.object({ q: z.string().trim().max(60).optional(), due: z.enum(['1']).optional(), debt: z.enum(['1']).optional() }) } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH cf AS (SELECT interval_days FROM wd_conf()),
       x AS (SELECT c.id, c.name, c.phone, c.address, c.price, c.interval_days, c.archived, wd_debt(c.id) AS debt, wd_bottles(c.id) AS bottles,
              (SELECT max(o.done_at) FROM wd_orders o WHERE o.tenant_id = c.tenant_id AND o.client_id = c.id AND o.status = 'done') AS last_at,
              EXISTS (SELECT 1 FROM wd_orders o WHERE o.tenant_id = c.tenant_id AND o.client_id = c.id AND o.status IN ('new', 'way')) AS has_open,
              coalesce(c.interval_days, cf.interval_days) AS every
             FROM wd_clients c, cf
             WHERE NOT c.archived AND ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.phone LIKE '%' || $1 || '%' OR c.address ILIKE '%' || $1 || '%'))
       SELECT * FROM x WHERE (NOT $2 OR (NOT x.has_open AND x.last_at IS NOT NULL AND x.last_at < now() - make_interval(days => x.every))) AND (NOT $3 OR x.debt > 0)
       ORDER BY x.name LIMIT 500`, [req.query.q || null, !!req.query.due, !!req.query.debt])).rows);
  });
  r.post('/wd/clients', { preHandler: wAny, schema: { body: WdClientSave.required({ name: true, phone: true }) } }, async (req, reply) => {
    need(wDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_client_save', req.body)));
  });
  r.patch('/wd/clients/:id', { preHandler: wAny, schema: { params: IdParam, body: WdClientSave } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_client_save', { ...req.body, id: req.params.id }));
  });
  r.post('/wd/clients/:id/payments', { preHandler: wAny, schema: { params: IdParam, body: z.object({ amount: Money, payment_type: Pay }) } }, async (req, reply) => {
    need(wDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_pay', { ...req.body, client_id: req.params.id, idempotency_key: idemKey(req) })));
  });
  // Buyurtmalar: kuryer — faqat o'ziniki (naqd olish uchun summa ko'rinadi)
  r.get('/wd/orders', { preHandler: wAny, schema: { querystring: z.object({ status: z.enum(['open', 'done']).default('open') }) } }, async (req) => {
    need(wSee(req));
    const mine = !wDesk(req);
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT o.id, o.number, o.qty, o.price, o.qty * o.price AS amount, o.status, o.delivered, o.bottles_back, o.note, o.created_at, o.done_at, o.courier_id, u.name AS courier_name,
              c.id AS client_id, c.name AS client_name, c.phone, c.address, wd_debt(c.id) AS debt, wd_bottles(c.id) AS bottles
       FROM wd_orders o JOIN wd_clients c ON c.tenant_id = o.tenant_id AND c.id = o.client_id LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.courier_id
       WHERE (CASE WHEN $1 = 'open' THEN o.status IN ('new', 'way') ELSE o.status IN ('done', 'cancelled') END) AND ($2::boolean = false OR o.courier_id = app_user_id())
       ORDER BY ${req.query.status === 'open' ? 'o.created_at' : 'o.created_at DESC'} LIMIT 200`, [req.query.status, mine])).rows);
  });
  r.post('/wd/orders', { preHandler: wAny, schema: { body: z.object({ client_id: Uuid, qty: z.number().int().min(1).max(10000), courier_id: Uuid.optional(), note: z.string().trim().max(300).optional() }) } }, async (req, reply) => {
    need(wDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_order_create', { ...req.body, idempotency_key: idemKey(req) })));
  });
  r.post('/wd/orders/:id/assign', { preHandler: wAny, schema: { params: IdParam, body: z.object({ courier_id: Uuid }) } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_assign', { ...req.body, id: req.params.id }));
  });
  r.post('/wd/orders/:id/deliver', { preHandler: wAny, schema: { params: IdParam, body: z.object({ delivered: z.number().int().min(1).max(10000).optional(), bottles_back: z.number().int().min(0).max(10000).optional(), cash: z.number().int().min(0).optional(), payment_type: Pay.optional() }) } }, async (req) => {
    need(wSee(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      if (!wDesk(req) && !(await tx.query('SELECT 1 FROM wd_orders WHERE id = $1 AND courier_id = app_user_id()', [req.params.id])).rows[0]) throw new AppError(403, 'forbidden');
      return callFn(tx, 'wd_deliver', { ...req.body, id: req.params.id });
    });
  });
  r.post('/wd/orders/:id/cancel', { preHandler: wAny, schema: { params: IdParam } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT wd_cancel($1) AS r', [req.params.id])).rows[0].r);
  });
  r.get('/wd/my-cash', { preHandler: wAny }, async (req) => { need(wSee(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT wd_courier_cash(app_user_id()) AS cash')).rows[0]); });
  r.post('/wd/handovers', { preHandler: wm, schema: { body: z.object({ courier_id: Uuid, amount: Money }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wd_handover', req.body)));
}
