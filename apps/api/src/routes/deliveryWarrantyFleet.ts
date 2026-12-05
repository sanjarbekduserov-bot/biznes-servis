import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DlOrderCreate, DlZoneSave, FlCostAdd, FlTripSave, FlVehicleSave, IsoDate, SnReceive, SnSell, Uuid, WcStatus } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Yetkazib berish (038), IMEI va kafolat (039), transport (040).
export async function deliveryWarrantyFleetRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const can = (req: FastifyRequest, p: string) => (req.auth!.perms as string[]).includes(p);
  const me = (req: FastifyRequest) => req.auth!.sub;
  const need = (ok: boolean) => { if (!ok) throw new AppError(403, 'forbidden'); };

  // ---------------------------------------------------------------- yetkazib berish
  // Dispetcher (delivery.manage): buyurtma, kuryerga berish, pulni qabul qilish. Kuryer (delivery.courier): o'z buyurtmalari va holati.
  const dAny = app.needsModule('delivery');
  const dm = app.needsModule('delivery', 'delivery.manage');
  const dlManage = (req: FastifyRequest) => can(req, 'delivery.manage');
  const dlAny = (req: FastifyRequest) => dlManage(req) || can(req, 'delivery.courier');
  r.get('/dl/stats', { preHandler: dm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM dl_orders WHERE deliver_on = dl_today() AND status <> 'cancelled') AS today,
            (SELECT count(*)::int FROM dl_orders WHERE status = 'new') AS unassigned,
            (SELECT count(*)::int FROM dl_orders WHERE status IN ('assigned', 'on_way')) AS active,
            (SELECT count(*)::int FROM dl_orders WHERE status = 'delivered' AND closed_at >= date_trunc('day', now())) AS delivered_today,
            (SELECT coalesce(sum(collected), 0) FROM dl_orders WHERE status = 'delivered')
              - (SELECT coalesce(sum(amount), 0) FROM dl_handovers WHERE cancelled_at IS NULL) AS couriers_cash`)).rows[0]));
  r.get('/dl/zones', { preHandler: dAny }, async (req) => { need(dlAny(req)); return withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query('SELECT id, name, fee, courier_fee, archived FROM dl_zones ORDER BY archived, name')).rows); });
  r.post('/dl/zones', { preHandler: dm, schema: { body: DlZoneSave.required({ name: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'dl_zone_save', req.body))));
  r.patch('/dl/zones/:id', { preHandler: dm, schema: { params: IdParam, body: DlZoneSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'dl_zone_save', { ...req.body, id: req.params.id })));
  // Kuryerlar: qo'lidagi pul, bugun yetkazgani, shu oy haqi
  r.get('/dl/couriers', { preHandler: dm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT u.id, u.name, u.phone, dl_courier_cash(u.id) AS cash,
            (SELECT count(*)::int FROM dl_orders o WHERE o.courier_id = u.id AND o.status IN ('assigned', 'on_way')) AS active,
            (SELECT count(*)::int FROM dl_orders o WHERE o.courier_id = u.id AND o.status = 'delivered' AND o.closed_at >= date_trunc('day', now())) AS delivered_today,
            (SELECT coalesce(sum(o.courier_fee), 0) FROM dl_orders o WHERE o.courier_id = u.id AND o.status = 'delivered' AND o.closed_at >= date_trunc('month', now())) AS fee_month
     FROM users u WHERE u.status = 'active' AND (u.role = 'courier' OR 'delivery.courier' = ANY (u.extra_perms)
       OR EXISTS (SELECT 1 FROM dl_orders o WHERE o.courier_id = u.id AND o.status IN ('assigned', 'on_way', 'delivered')))
     ORDER BY u.name`)).rows));
  r.get('/dl/couriers/:id/handovers', { preHandler: dm, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT h.id, h.amount, h.created_at, h.cancelled_at IS NOT NULL AS cancelled, u.name AS received_by FROM dl_handovers h
       JOIN users u ON u.tenant_id = h.tenant_id AND u.id = h.user_id WHERE h.courier_id = $1 ORDER BY h.created_at DESC LIMIT 50`, [req.params.id])).rows));
  // Kuryer o'zi: qo'lidagi pul va bugungi natija
  r.get('/dl/me', { preHandler: dAny }, async (req) => { need(dlAny(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT dl_courier_cash($1) AS cash,
            (SELECT count(*)::int FROM dl_orders WHERE courier_id = $1 AND status = 'delivered' AND closed_at >= date_trunc('day', now())) AS delivered_today,
            (SELECT coalesce(sum(courier_fee), 0) FROM dl_orders WHERE courier_id = $1 AND status = 'delivered' AND closed_at >= date_trunc('month', now())) AS fee_month`,
    [me(req)])).rows[0]); });
  // Ro'yxat: kun bo'yicha (ochiqlari har doim ko'rinadi); kuryer — faqat o'ziniki
  r.get('/dl/orders', { preHandler: dAny, schema: { querystring: z.object({ day: IsoDate.optional(), courier_id: Uuid.optional() }) } }, async (req) => {
    need(dlAny(req));
    const mine = dlManage(req) ? (req.query.courier_id ?? null) : me(req);
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT o.id, o.number, o.customer_name, o.phone, o.address, o.amount, o.fee, o.courier_fee, o.pay_mode, o.status, o.collected, o.reason, o.note,
              o.deliver_on, o.created_at, o.closed_at, o.courier_id, u.name AS courier, z.name AS zone
       FROM dl_orders o LEFT JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.courier_id LEFT JOIN dl_zones z ON z.tenant_id = o.tenant_id AND z.id = o.zone_id
       WHERE ($2::uuid IS NULL OR o.courier_id = $2)
         AND (o.deliver_on = coalesce($1::date, dl_today()) OR (o.status IN ('new', 'assigned', 'on_way') AND $1::date IS NULL))
       ORDER BY CASE o.status WHEN 'on_way' THEN 0 WHEN 'assigned' THEN 1 WHEN 'new' THEN 2 ELSE 3 END, o.number DESC LIMIT 500`,
      [req.query.day ?? null, mine])).rows);
  });
  r.post('/dl/orders', { preHandler: dm, schema: { body: DlOrderCreate } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'dl_order_create', req.body))));
  r.post('/dl/orders/:id/assign', { preHandler: dm, schema: { params: IdParam, body: z.object({ courier_id: Uuid }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'dl_assign', { ...req.body, id: req.params.id })));
  r.post('/dl/orders/:id/status', { preHandler: dAny, schema: { params: IdParam, body: z.object({
    status: z.enum(['on_way', 'delivered', 'returned', 'cancelled']), collected: z.number().int().min(0).max(1_000_000_000_000).optional(), reason: z.string().trim().max(300).optional(),
  }) } }, async (req) => {
    need(dlAny(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      if (!dlManage(req)) {
        // Kuryer: faqat o'z buyurtmasi, bekor qila olmaydi
        const o = (await tx.query('SELECT courier_id FROM dl_orders WHERE id = $1', [req.params.id])).rows[0];
        if (!o) throw new AppError(404, 'dl_order_not_found');
        need(o.courier_id === me(req) && req.body.status !== 'cancelled');
      }
      return callFn(tx, 'dl_status', { ...req.body, id: req.params.id });
    });
  });
  r.post('/dl/handovers', { preHandler: dm, schema: { body: z.object({ courier_id: Uuid, amount: z.number().int().positive().max(1_000_000_000_000).optional() }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'dl_handover', { ...req.body, idempotency_key: key })));
  });
  r.post('/dl/handovers/:id/cancel', { preHandler: dm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT dl_handover_cancel($1) AS r', [req.params.id])).rows[0].r));

  // ---------------------------------------------------------------- IMEI va kafolat
  // Kassir (warranty.desk): qidirish, sotish, kafolat murojaati. Boshqaruv (warranty.manage): ro'yxatga olish, nuqsonli deb belgilash.
  const wAny = app.needsModule('warranty');
  const wDesk = (req: FastifyRequest) => can(req, 'warranty.desk') || can(req, 'warranty.manage');
  const wm = app.needsModule('warranty', 'warranty.manage');
  r.get('/sn/stats', { preHandler: wAny }, async (req) => { need(wDesk(req)); return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT (SELECT count(*)::int FROM sn_units WHERE status = 'in_stock') AS in_stock,
            (SELECT count(*)::int FROM sn_units WHERE status = 'sold' AND sold_on >= date_trunc('month', sn_today())::date) AS sold_month,
            (SELECT count(*)::int FROM sn_units WHERE status = 'sold' AND sn_warranty_until(sold_on, warranty_months) >= sn_today()) AS under_warranty,
            (SELECT count(*)::int FROM wc_claims WHERE status <> 'closed') AS open_claims,
            (SELECT count(*)::int FROM sn_units WHERE status = 'defective') AS defective`)).rows[0]); });
  // Tovarlar: omborda nechta IMEI bor (ro'yxatga olish va sotish uchun)
  r.get('/sn/products', { preHandler: wAny, schema: { querystring: z.object({ q: z.string().trim().max(60).optional() }) } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT p.id, p.name, p.code, p.sell_price, p.stock::float8 AS stock,
              (SELECT count(*)::int FROM sn_units u WHERE u.tenant_id = p.tenant_id AND u.product_id = p.id AND u.status = 'in_stock') AS serials
       FROM products p WHERE NOT p.archived AND ($1::text IS NULL OR lower(p.name) LIKE '%' || lower($1) || '%' OR p.code = $1)
       ORDER BY serials DESC, p.name LIMIT 50`, [req.query.q || null])).rows);
  });
  // Qidiruv: IMEI (oxirgi raqamlari ham), tovar nomi yoki mijoz telefoni
  r.get('/sn/units', { preHandler: wAny, schema: { querystring: z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['in_stock', 'sold', 'defective']).optional() }) } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT u.id, u.serial, u.status, u.warranty_months, u.received_on, u.sold_on, u.price, u.customer_name, u.customer_phone, u.note,
              sn_warranty_until(u.sold_on, u.warranty_months) AS warranty_until, p.id AS product_id, p.name AS product,
              EXISTS (SELECT 1 FROM wc_claims c WHERE c.tenant_id = u.tenant_id AND c.unit_id = u.id AND c.status <> 'closed') AS open_claim
       FROM sn_units u JOIN products p ON p.tenant_id = u.tenant_id AND p.id = u.product_id
       WHERE ($2::text IS NULL OR u.status = $2)
         AND ($1::text IS NULL OR u.serial LIKE '%' || upper($1) || '%' OR lower(p.name) LIKE '%' || lower($1) || '%' OR u.customer_phone LIKE '%' || $1 || '%')
       ORDER BY coalesce(u.sold_on, u.received_on) DESC, u.serial LIMIT 200`, [req.query.q || null, req.query.status ?? null])).rows);
  });
  r.get('/sn/units/:id', { preHandler: wAny, schema: { params: IdParam } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      const u = (await tx.query(`SELECT u.*, sn_warranty_until(u.sold_on, u.warranty_months) AS warranty_until, p.name AS product,
          sn_warranty_until(u.sold_on, u.warranty_months) >= sn_today() AS in_warranty
        FROM sn_units u JOIN products p ON p.tenant_id = u.tenant_id AND p.id = u.product_id WHERE u.id = $1`, [req.params.id])).rows[0];
      if (!u) throw new AppError(404, 'serial_not_found');
      const claims = (await tx.query(`SELECT c.id, c.number, c.complaint, c.in_warranty, c.status, c.outcome, c.resolution, c.cost, c.payment_type, c.created_at, c.closed_at,
          n.serial AS new_serial FROM wc_claims c LEFT JOIN sn_units n ON n.tenant_id = c.tenant_id AND n.id = c.new_unit_id
        WHERE c.unit_id = $1 OR c.new_unit_id = $1 ORDER BY c.created_at DESC`, [req.params.id])).rows;
      return { ...u, claims };
    });
  });
  r.post('/sn/receive', { preHandler: wm, schema: { body: SnReceive } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'sn_receive', req.body))));
  r.post('/sn/sell', { preHandler: wAny, schema: { body: SnSell } }, async (req, reply) => {
    need(wDesk(req) && can(req, 'sale.create'));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'sn_sell', { ...req.body, idempotency_key: key })));
  });
  r.post('/sn/units/:id/status', { preHandler: wm, schema: { params: IdParam, body: z.object({ status: z.enum(['in_stock', 'defective']), note: z.string().trim().max(300).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'sn_set_status', { ...req.body, id: req.params.id })));
  r.get('/wc/claims', { preHandler: wAny, schema: { querystring: z.object({ closed: z.enum(['1']).optional() }) } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT c.id, c.number, c.complaint, c.in_warranty, c.status, c.outcome, c.resolution, c.cost, c.created_at, c.closed_at,
              u.id AS unit_id, u.serial, u.customer_name, u.customer_phone, p.name AS product, n.serial AS new_serial
       FROM wc_claims c JOIN sn_units u ON u.tenant_id = c.tenant_id AND u.id = c.unit_id JOIN products p ON p.tenant_id = u.tenant_id AND p.id = u.product_id
       LEFT JOIN sn_units n ON n.tenant_id = c.tenant_id AND n.id = c.new_unit_id
       WHERE (c.status = 'closed') = $1 ORDER BY c.created_at DESC LIMIT 300`, [req.query.closed === '1'])).rows);
  });
  r.post('/wc/claims', { preHandler: wAny, schema: { body: z.object({ serial: z.string().trim().min(3).max(40), complaint: z.string().trim().min(1).max(1000) }) } }, async (req, reply) => {
    need(wDesk(req));
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wc_claim_create', req.body)));
  });
  r.post('/wc/claims/:id/status', { preHandler: wAny, schema: { params: IdParam, body: WcStatus } }, async (req) => {
    need(wDesk(req));
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'wc_status', { ...req.body, id: req.params.id }));
  });

  // ---------------------------------------------------------------- transport
  // Boshqaruv (fleet.manage): hammasi. Haydovchi (fleet.driver): o'z reyslari (holat, km, izoh) va o'z mashinasi xarajati, pulni ko'rmaydi.
  const fAny = app.needsModule('fleet');
  const fm = app.needsModule('fleet', 'fleet.manage');
  const flManage = (req: FastifyRequest) => can(req, 'fleet.manage');
  const flAny = (req: FastifyRequest) => flManage(req) || can(req, 'fleet.driver');
  r.get('/fl/stats', { preHandler: fm }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `WITH m AS (SELECT date_trunc('month', fl_today())::date AS a)
     SELECT (SELECT count(*)::int FROM fl_vehicles WHERE NOT archived) AS vehicles,
            (SELECT count(*)::int FROM fl_trips WHERE status = 'on_way') AS on_way,
            (SELECT coalesce(sum(price), 0) FROM fl_trips, m WHERE status = 'done' AND trip_on >= m.a) AS revenue_month,
            (SELECT coalesce(sum(amount), 0) FROM fl_costs, m WHERE cancelled_at IS NULL AND spent_on >= m.a) AS costs_month,
            (SELECT coalesce(sum(greatest(price - fl_paid(id), 0)), 0) FROM fl_trips WHERE status = 'done') AS debt`)).rows[0]));
  // Mashinalar: shu oy tushum, xarajat, foyda (haydovchiga — faqat o'zi haydaydigani, pulsiz)
  r.get('/fl/vehicles', { preHandler: fAny }, async (req) => {
    need(flAny(req));
    const rows = await withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `WITH m AS (SELECT date_trunc('month', fl_today())::date AS a)
       SELECT v.id, v.plate, v.model, v.kind, v.capacity::float8 AS capacity, v.driver_id, v.archived, u.name AS driver,
              (SELECT t.route_to FROM fl_trips t WHERE t.tenant_id = v.tenant_id AND t.vehicle_id = v.id AND t.status = 'on_way' LIMIT 1) AS on_way_to,
              (SELECT coalesce(sum(price), 0) FROM fl_trips t, m WHERE t.tenant_id = v.tenant_id AND t.vehicle_id = v.id AND t.status = 'done' AND t.trip_on >= m.a) AS revenue_month,
              (SELECT coalesce(sum(amount), 0) FROM fl_costs c, m WHERE c.tenant_id = v.tenant_id AND c.vehicle_id = v.id AND c.cancelled_at IS NULL AND c.spent_on >= m.a) AS costs_month,
              (SELECT count(*)::int FROM fl_trips t, m WHERE t.tenant_id = v.tenant_id AND t.vehicle_id = v.id AND t.status = 'done' AND t.trip_on >= m.a) AS trips_month
       FROM fl_vehicles v LEFT JOIN users u ON u.tenant_id = v.tenant_id AND u.id = v.driver_id
       WHERE ($1::uuid IS NULL OR v.driver_id = $1) ORDER BY v.archived, v.plate`, [flManage(req) ? null : me(req)])).rows);
    return flManage(req) ? rows : rows.map(({ revenue_month: _r, costs_month: _c, ...v }) => v);
  });
  r.post('/fl/vehicles', { preHandler: fm, schema: { body: FlVehicleSave.required({ plate: true }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fl_vehicle_save', req.body))));
  r.patch('/fl/vehicles/:id', { preHandler: fm, schema: { params: IdParam, body: FlVehicleSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fl_vehicle_save', { ...req.body, id: req.params.id })));
  r.get('/fl/drivers', { preHandler: fm }, async (req) => withTenant(db, ctxOf(req), async (tx) =>
    (await tx.query(`SELECT id, name, phone FROM users WHERE status = 'active' AND (role IN ('driver', 'owner', 'manager') OR 'fleet.driver' = ANY (extra_perms)) ORDER BY role = 'driver' DESC, name`)).rows));
  r.get('/fl/trips', { preHandler: fAny, schema: { querystring: z.object({ vehicle_id: Uuid.optional(), status: z.enum(['open', 'done', 'cancelled']).optional() }) } }, async (req) => {
    need(flAny(req));
    const money = flManage(req);
    return withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT t.id, t.number, t.vehicle_id, v.plate, t.driver_id, u.name AS driver, t.customer_name, t.customer_phone, t.route_from, t.route_to, t.cargo,
              t.trip_on, t.km, t.status, t.note, ${money ? 't.price, fl_paid(t.id) AS paid' : 'NULL::bigint AS price, NULL::bigint AS paid'}
       FROM fl_trips t JOIN fl_vehicles v ON v.tenant_id = t.tenant_id AND v.id = t.vehicle_id LEFT JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.driver_id
       WHERE ($1::uuid IS NULL OR t.vehicle_id = $1) AND ($2::uuid IS NULL OR t.driver_id = $2)
         AND (CASE coalesce($3, 'open') WHEN 'open' THEN t.status IN ('planned', 'on_way') ELSE t.status = $3 END)
       ORDER BY CASE t.status WHEN 'on_way' THEN 0 ELSE 1 END, t.trip_on ${req.query.status && req.query.status !== 'open' ? 'DESC' : 'ASC'}, t.number DESC LIMIT 300`,
      [req.query.vehicle_id ?? null, money ? null : me(req), req.query.status ?? null])).rows);
  });
  r.get('/fl/trips/:id', { preHandler: fAny, schema: { params: IdParam } }, async (req) => {
    need(flAny(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      const t = (await tx.query(`SELECT t.*, v.plate, v.model, u.name AS driver, fl_paid(t.id) AS paid FROM fl_trips t
        JOIN fl_vehicles v ON v.tenant_id = t.tenant_id AND v.id = t.vehicle_id LEFT JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.driver_id WHERE t.id = $1`, [req.params.id])).rows[0];
      if (!t) throw new AppError(404, 'trip_not_found');
      if (!flManage(req)) need(t.driver_id === me(req));
      const costs = (await tx.query(`SELECT id, kind, amount, liters::float8 AS liters, method, spent_on, note, cancelled_at IS NOT NULL AS cancelled
        FROM fl_costs WHERE trip_id = $1 ORDER BY spent_on DESC, created_at DESC`, [req.params.id])).rows;
      if (!flManage(req)) return { ...t, price: null, paid: null, costs, payments: [] };
      const payments = (await tx.query(`SELECT id, amount, payment_type, paid_on, cancelled_at IS NOT NULL AS cancelled FROM fl_payments WHERE trip_id = $1
        ORDER BY paid_on DESC, created_at DESC`, [req.params.id])).rows;
      return { ...t, costs, payments };
    });
  });
  r.post('/fl/trips', { preHandler: fm, schema: { body: FlTripSave.required({ vehicle_id: true, customer_name: true, route_from: true, route_to: true, trip_on: true, price: true }) } },
    async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fl_trip_save', req.body))));
  r.patch('/fl/trips/:id', { preHandler: fAny, schema: { params: IdParam, body: FlTripSave } }, async (req) => {
    need(flAny(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      if (!flManage(req)) {
        const t = (await tx.query('SELECT driver_id FROM fl_trips WHERE id = $1', [req.params.id])).rows[0];
        if (!t) throw new AppError(404, 'trip_not_found');
        need(t.driver_id === me(req) && Object.keys(req.body).every((k) => k === 'km' || k === 'note'));
      }
      return callFn(tx, 'fl_trip_save', { ...req.body, id: req.params.id });
    });
  });
  r.post('/fl/trips/:id/status', { preHandler: fAny, schema: { params: IdParam, body: z.object({ status: z.enum(['on_way', 'done', 'planned', 'cancelled']), km: z.number().int().min(0).max(100000).optional() }) } }, async (req) => {
    need(flAny(req));
    return withTenant(db, ctxOf(req), async (tx) => {
      if (!flManage(req)) {
        const t = (await tx.query('SELECT driver_id FROM fl_trips WHERE id = $1', [req.params.id])).rows[0];
        if (!t) throw new AppError(404, 'trip_not_found');
        need(t.driver_id === me(req) && req.body.status !== 'cancelled');
      }
      return callFn(tx, 'fl_trip_status', { ...req.body, id: req.params.id });
    });
  });
  r.get('/fl/costs', { preHandler: fm, schema: { querystring: z.object({ vehicle_id: Uuid.optional() }) } }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT c.id, c.vehicle_id, v.plate, c.trip_id, t.number AS trip_number, c.kind, c.amount, c.liters::float8 AS liters, c.odometer, c.method, c.spent_on, c.note,
            c.cancelled_at IS NOT NULL AS cancelled, u.name AS user_name
     FROM fl_costs c JOIN fl_vehicles v ON v.tenant_id = c.tenant_id AND v.id = c.vehicle_id LEFT JOIN fl_trips t ON t.tenant_id = c.tenant_id AND t.id = c.trip_id
     JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
     WHERE ($1::uuid IS NULL OR c.vehicle_id = $1) ORDER BY c.spent_on DESC, c.created_at DESC LIMIT 300`, [req.query.vehicle_id ?? null])).rows));
  r.post('/fl/costs', { preHandler: fAny, schema: { body: FlCostAdd } }, async (req, reply) => {
    need(flAny(req));
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), async (tx) => {
      if (!flManage(req)) {
        // Haydovchi: o'z mashinasi yoki o'z reysi
        const ok = (await tx.query(`SELECT EXISTS (SELECT 1 FROM fl_vehicles WHERE id = $1 AND driver_id = $3)
          OR EXISTS (SELECT 1 FROM fl_trips WHERE id = $2 AND vehicle_id = $1 AND driver_id = $3) AS ok`, [req.body.vehicle_id, req.body.trip_id ?? null, me(req)])).rows[0].ok;
        need(ok);
      }
      return callFn(tx, 'fl_cost_add', { ...req.body, idempotency_key: key });
    }));
  });
  r.post('/fl/costs/:id/cancel', { preHandler: fm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT fl_cost_cancel($1) AS r', [req.params.id])).rows[0].r));
  r.post('/fl/trips/:id/payments', { preHandler: fm, schema: { params: IdParam, body: z.object({
    amount: z.number().int().positive().max(1_000_000_000_000).optional(), payment_type: z.enum(['naqd', 'karta', 'click_payme', 'otkazma']), paid_on: IsoDate.optional(),
  }) } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fl_pay', { ...req.body, trip_id: req.params.id, idempotency_key: key })));
  });
  r.post('/fl/payments/:id/cancel', { preHandler: fm, schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT fl_pay_cancel($1) AS r', [req.params.id])).rows[0].r));
}
