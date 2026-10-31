import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EvBook, EvHallSave, EvMenuSave, IsoDate, MtClientSave, MtContractCreate, TrBook, TrTourSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// To'yxona (041), turizm (042), texnik xizmat (043).
export async function eventsTravelMaintenanceRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const can = (req: FastifyRequest, p: string) => (req.auth!.perms as string[]).includes(p);
  const me = (req: FastifyRequest) => req.auth!.sub;
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };
  const Pay = z.object({ amount: z.number().int().positive().max(1_000_000_000_000).optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), paid_on: IsoDate.optional() });

  // ---------------------------------------------------------------- to'yxona
  const em = app.needsModule('events', 'events.manage');
  r.get('/ev/stats', { preHandler: em }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH m AS (SELECT date_trunc('month', ev_today())::date AS a)
     SELECT (SELECT count(*)::int FROM ev_bookings WHERE status IN ('reserved', 'confirmed') AND event_on >= ev_today()) AS upcoming,
            (SELECT count(*)::int FROM ev_bookings WHERE status IN ('reserved', 'confirmed') AND event_on BETWEEN ev_today() AND ev_today() + 7) AS week,
            (SELECT coalesce(sum(amount), 0) FROM ev_payments, m WHERE cancelled_at IS NULL AND paid_on >= m.a) AS paid_month,
            (SELECT coalesce(sum(greatest(total - ev_paid(id), 0)), 0) FROM ev_bookings WHERE status IN ('confirmed', 'done')) AS debt`)).rows[0]));
  r.get('/ev/halls', { preHandler: em }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, capacity, price, archived FROM ev_halls ORDER BY archived, name')).rows));
  r.post('/ev/halls', { preHandler: em, schema: { body: EvHallSave.required({ name: true, capacity: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_hall_save', req.body))));
  r.patch('/ev/halls/:id', { preHandler: em, schema: { params: IdParam, body: EvHallSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_hall_save', { ...req.body, id: req.params.id })));
  r.get('/ev/menus', { preHandler: em }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, price, items, archived FROM ev_menus ORDER BY archived, price')).rows));
  r.post('/ev/menus', { preHandler: em, schema: { body: EvMenuSave.required({ name: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_menu_save', req.body))));
  r.patch('/ev/menus/:id', { preHandler: em, schema: { params: IdParam, body: EvMenuSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_menu_save', { ...req.body, id: req.params.id })));
  // Kalendar: oy bo'yicha bronlar (bekor qilinganlarsiz)
  r.get('/ev/bookings', { preHandler: em, schema: { querystring: z.object({ from: IsoDate, to: IsoDate }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT b.id, b.number, b.hall_id, h.name AS hall, b.event_on, b.shift, b.kind, b.customer_name, b.phone, b.guests, b.total, b.status, ev_paid(b.id) AS paid
     FROM ev_bookings b JOIN ev_halls h ON h.tenant_id = b.tenant_id AND h.id = b.hall_id
     WHERE b.event_on BETWEEN $1 AND $2 AND b.status <> 'cancelled' ORDER BY b.event_on, b.shift DESC, h.name LIMIT 1000`, [req.query.from, req.query.to])).rows));
  r.get('/ev/bookings/:id', { preHandler: em, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const b = (await tx.query(`SELECT b.*, h.name AS hall, h.capacity, m.name AS menu, m.items AS menu_items, ev_paid(b.id) AS paid FROM ev_bookings b
      JOIN ev_halls h ON h.tenant_id = b.tenant_id AND h.id = b.hall_id LEFT JOIN ev_menus m ON m.tenant_id = b.tenant_id AND m.id = b.menu_id WHERE b.id = $1`, [req.params.id])).rows[0];
    if (!b) throw new AppError(404, 'event_not_found');
    const payments = (await tx.query(`SELECT id, amount, payment_type, paid_on, cancelled_at IS NOT NULL AS cancelled FROM ev_payments WHERE booking_id = $1
      ORDER BY paid_on DESC, created_at DESC`, [req.params.id])).rows;
    return { ...b, payments };
  }));
  r.post('/ev/bookings', { preHandler: em, schema: { body: EvBook.required({ hall_id: true, event_on: true, customer_name: true, phone: true, guests: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_book', req.body))));
  r.patch('/ev/bookings/:id', { preHandler: em, schema: { params: IdParam, body: EvBook } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_book', { ...req.body, id: req.params.id })));
  r.post('/ev/bookings/:id/status', { preHandler: em, schema: { params: IdParam, body: z.object({ status: z.enum(['reserved', 'confirmed', 'done', 'cancelled']) }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_status', { ...req.body, id: req.params.id })));
  r.post('/ev/bookings/:id/payments', { preHandler: em, schema: { params: IdParam, body: Pay } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'ev_pay', { ...req.body, booking_id: req.params.id, idempotency_key: key })));
  });
  r.post('/ev/payments/:id/cancel', { preHandler: em, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT ev_pay_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- turizm
  const tm = app.needsModule('travel', 'travel.manage');
  r.get('/tr/stats', { preHandler: tm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM tr_tours WHERE status = 'open' AND start_on >= tr_today()) AS open_tours,
            (SELECT coalesce(sum(b.persons), 0)::int FROM tr_bookings b JOIN tr_tours t ON t.tenant_id = b.tenant_id AND t.id = b.tour_id
              WHERE b.status = 'booked' AND t.start_on >= tr_today()) AS tourists,
            (SELECT coalesce(sum(amount), 0) FROM tr_payments WHERE cancelled_at IS NULL AND paid_on >= date_trunc('month', tr_today())::date) AS paid_month,
            (SELECT coalesce(sum(greatest(total - tr_paid(id), 0)), 0) FROM tr_bookings WHERE status = 'booked') AS debt`)).rows[0]));
  // Turlar: joylar, sotilgan, kutilgan foyda
  r.get('/tr/tours', { preHandler: tm, schema: { querystring: z.object({ past: z.enum(['1']).optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT t.id, t.name, t.destination, t.start_on, t.end_on, t.seats, t.price, t.cost, t.includes, t.status, tr_sold(t.id) AS sold,
            (SELECT coalesce(sum(b.total), 0) FROM tr_bookings b WHERE b.tenant_id = t.tenant_id AND b.tour_id = t.id AND b.status = 'booked') AS revenue,
            (SELECT coalesce(sum(tr_paid(b.id)), 0) FROM tr_bookings b WHERE b.tenant_id = t.tenant_id AND b.tour_id = t.id AND b.status = 'booked') AS paid
     FROM tr_tours t WHERE (t.end_on < tr_today() OR t.status = 'cancelled') = $1 ORDER BY t.start_on ${req.query.past ? 'DESC' : 'ASC'} LIMIT 300`,
    [req.query.past === '1'])).rows));
  r.get('/tr/tours/:id', { preHandler: tm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const t = (await tx.query('SELECT t.*, tr_sold(t.id) AS sold FROM tr_tours t WHERE t.id = $1', [req.params.id])).rows[0];
    if (!t) throw new AppError(404, 'tour_not_found');
    const bookings = (await tx.query(`SELECT b.id, b.number, b.customer_name, b.phone, b.passport, b.persons, b.price, b.total, b.status, b.note, tr_paid(b.id) AS paid,
        (SELECT coalesce(json_agg(json_build_object('id', p.id, 'amount', p.amount, 'payment_type', p.payment_type, 'paid_on', p.paid_on, 'cancelled', p.cancelled_at IS NOT NULL)
          ORDER BY p.created_at DESC), '[]') FROM tr_payments p WHERE p.tenant_id = b.tenant_id AND p.booking_id = b.id) AS payments
      FROM tr_bookings b WHERE b.tour_id = $1 ORDER BY b.status, b.number`, [req.params.id])).rows;
    return { ...t, bookings };
  }));
  r.post('/tr/tours', { preHandler: tm, schema: { body: TrTourSave.required({ name: true, destination: true, start_on: true, end_on: true, seats: true, price: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tr_tour_save', req.body))));
  r.patch('/tr/tours/:id', { preHandler: tm, schema: { params: IdParam, body: TrTourSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tr_tour_save', { ...req.body, id: req.params.id })));
  r.post('/tr/bookings', { preHandler: tm, schema: { body: TrBook } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tr_book', req.body))));
  r.post('/tr/bookings/:id/cancel', { preHandler: tm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT tr_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.post('/tr/bookings/:id/payments', { preHandler: tm, schema: { params: IdParam, body: Pay } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'tr_pay', { ...req.body, booking_id: req.params.id, idempotency_key: key })));
  });
  r.post('/tr/payments/:id/cancel', { preHandler: tm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT tr_pay_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- texnik xizmat
  // Boshqaruv (maintenance.manage): hammasi. Usta (maintenance.work): o'z tashriflari — bajardi/o'tkazdi, hisobot; pulni ko'rmaydi.
  const mAny = app.needsModule('maintenance');
  const mm = app.needsModule('maintenance', 'maintenance.manage');
  const mtManage = (req: FastifyRequest) => can(req, 'maintenance.manage');
  r.get('/mt/stats', { preHandler: mm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM mt_contracts WHERE status = 'active') AS contracts,
            (SELECT count(*)::int FROM mt_visits WHERE status = 'planned' AND planned_on BETWEEN mt_today() AND mt_today() + 7) AS week,
            (SELECT count(*)::int FROM mt_visits WHERE status = 'planned' AND planned_on < mt_today()) AS overdue,
            (SELECT coalesce(sum(greatest((mt_balance(id)->>'debt')::bigint, 0)), 0) FROM mt_contracts) AS debt`)).rows[0]));
  r.get('/mt/technicians', { preHandler: mm }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT id, name, phone FROM users WHERE status = 'active' AND (role IN ('technician', 'master', 'owner', 'manager') OR 'maintenance.work' = ANY (extra_perms))
      ORDER BY role = 'technician' DESC, name`)).rows));
  r.get('/mt/clients', { preHandler: mm }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, phone, address FROM mt_clients ORDER BY name')).rows));
  r.post('/mt/clients', { preHandler: mm, schema: { body: MtClientSave.required({ name: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'mt_client_save', req.body))));
  r.get('/mt/contracts', { preHandler: mm, schema: { querystring: z.object({ ended: z.enum(['1']).optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT c.id, c.number, c.object, c.every_months, c.fee, c.start_on, c.end_on, c.status, c.technician_id, u.name AS technician,
            cl.name AS client, cl.phone, cl.address, mt_balance(c.id) AS balance,
            (SELECT min(v.planned_on) FROM mt_visits v WHERE v.tenant_id = c.tenant_id AND v.contract_id = c.id AND v.status = 'planned') AS next_visit
     FROM mt_contracts c JOIN mt_clients cl ON cl.tenant_id = c.tenant_id AND cl.id = c.client_id LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.technician_id
     WHERE (c.status = 'ended') = $1 ORDER BY next_visit NULLS LAST, c.number LIMIT 500`, [req.query.ended === '1'])).rows));
  r.get('/mt/contracts/:id', { preHandler: mm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const c = (await tx.query(`SELECT c.*, cl.name AS client, cl.phone, cl.address, u.name AS technician, mt_balance(c.id) AS balance FROM mt_contracts c
      JOIN mt_clients cl ON cl.tenant_id = c.tenant_id AND cl.id = c.client_id LEFT JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.technician_id WHERE c.id = $1`, [req.params.id])).rows[0];
    if (!c) throw new AppError(404, 'contract_not_found');
    const visits = (await tx.query(`SELECT v.id, v.planned_on, v.status, v.amount, v.report, v.done_on, u.name AS technician FROM mt_visits v
      LEFT JOIN users u ON u.tenant_id = v.tenant_id AND u.id = v.technician_id WHERE v.contract_id = $1 ORDER BY v.planned_on DESC LIMIT 100`, [req.params.id])).rows;
    const payments = (await tx.query(`SELECT id, amount, payment_type, paid_on, cancelled_at IS NOT NULL AS cancelled FROM mt_payments WHERE contract_id = $1
      ORDER BY paid_on DESC, created_at DESC LIMIT 100`, [req.params.id])).rows;
    return { ...c, visits, payments };
  }));
  r.post('/mt/contracts', { preHandler: mm, schema: { body: MtContractCreate } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'mt_contract_create', req.body))));
  r.patch('/mt/contracts/:id', { preHandler: mm, schema: { params: IdParam, body: z.object({
    technician_id: Uuid.nullable().optional(), fee: z.number().int().min(0).max(1_000_000_000_000).optional(), note: z.string().trim().max(300).optional(), end_on: IsoDate.optional(),
  }) } }, async (req) => withTenant(db, ctxOf(req), (tx) => callFn(tx, 'mt_contract_update', { ...req.body, id: req.params.id })));
  r.post('/mt/generate', { preHandler: mm, schema: { body: z.object({ until: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT mt_generate($1) AS r', [req.body.until])).rows[0].r));
  // Tashriflar: kun oralig'i (standart — o'tgan rejadagilar va keyingi 14 kun); usta — faqat o'ziniki, pulsiz
  r.get('/mt/visits', { preHandler: mAny, schema: { querystring: z.object({ technician_id: Uuid.optional(), done: z.enum(['1']).optional() }) } }, async (req) => {
    need(mtManage(req) || can(req, 'maintenance.work'));
    const tech = mtManage(req) ? (req.query.technician_id ?? null) : me(req);
    const rows = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT v.id, v.planned_on, v.status, v.amount, v.report, v.done_on, v.technician_id, u.name AS technician, c.id AS contract_id, c.number, c.object, c.fee,
              cl.name AS client, cl.phone, cl.address
       FROM mt_visits v JOIN mt_contracts c ON c.tenant_id = v.tenant_id AND c.id = v.contract_id JOIN mt_clients cl ON cl.tenant_id = c.tenant_id AND cl.id = c.client_id
       LEFT JOIN users u ON u.tenant_id = v.tenant_id AND u.id = v.technician_id
       WHERE ($1::uuid IS NULL OR v.technician_id = $1)
         AND CASE WHEN $2 THEN v.status = 'done' AND v.done_on >= mt_today() - 31 ELSE v.status = 'planned' AND v.planned_on <= mt_today() + 14 END
       ORDER BY ${req.query.done ? 'v.done_on DESC' : 'v.planned_on'}, cl.name LIMIT 500`, [tech, req.query.done === '1'])).rows);
    return mtManage(req) ? rows : rows.map(({ amount: _a, fee: _f, ...v }) => v);
  });
  r.post('/mt/visits/:id/status', { preHandler: mAny, schema: { params: IdParam, body: z.object({
    status: z.enum(['done', 'missed', 'cancelled', 'planned']), report: z.string().trim().max(2000).optional(), amount: z.number().int().min(0).max(1_000_000_000_000).optional(),
    planned_on: IsoDate.optional(),
  }) } }, async (req) => {
    need(mtManage(req) || can(req, 'maintenance.work'));
    return withTenant(db, ctxOf(req), async (tx) => {
      if (!mtManage(req)) {
        // Usta: o'z tashrifi; summani o'zgartira olmaydi, bekor qila olmaydi
        const v = (await tx.query('SELECT technician_id FROM mt_visits WHERE id = $1', [req.params.id])).rows[0];
        if (!v) throw new AppError(404, 'visit_not_found');
        need(v.technician_id === me(req) && req.body.amount === undefined && req.body.status !== 'cancelled');
      }
      return callFn(tx, 'mt_visit_status', { ...req.body, id: req.params.id });
    });
  });
  r.post('/mt/contracts/:id/payments', { preHandler: mm, schema: { params: IdParam, body: Pay.required({ amount: true }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'mt_pay', { ...req.body, contract_id: req.params.id, idempotency_key: key })));
  });
  r.post('/mt/payments/:id/cancel', { preHandler: mm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT mt_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
}
