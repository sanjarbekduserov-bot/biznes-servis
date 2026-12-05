import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Phone, PoReceive, PoSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant, type Tx } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Ta'minotchiga buyurtma (026): tavsiya (kam qolganlar), buyurtma → yuborish (matn) → qabul (kirim).
const STATUS = ['draft', 'sent', 'partial', 'received', 'cancelled'] as const;
const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const fmt = (n: number) => nf.format(n).replace(/[\u00a0\u202f]/g, ' ');   // 18 500; 1,5

// Ta'minotchiga yuboriladigan matn (Telegram, SMS, chop etish)
export function orderText(o: { number: number; tenant_name: string; currency: string; expected_on: string | null; note: string },
  items: { name: string; unit: string; qty: number; pack_size: number; pack_unit: string; price: number }[]) {
  const cur = o.currency === 'USD' ? '$' : "so'm";
  const lines = items.map((i, n) => {
    const packs = i.pack_size > 0 && i.pack_unit && i.qty % i.pack_size === 0 ? ` (${fmt(i.qty / i.pack_size)} ${i.pack_unit})` : '';
    return `${n + 1}. ${i.name} — ${fmt(i.qty)} ${i.unit}${packs}${i.price ? ` × ${fmt(i.price)} ${cur}` : ''}`;
  });
  const total = items.reduce((s, i) => s + i.qty * i.price, 0);
  return [`Buyurtma №${o.number} — ${o.tenant_name}`, '', ...lines, '',
    total ? `Jami: ${fmt(Math.round(total * 100) / 100)} ${cur}` : '', o.expected_on ? `Kerakli sana: ${o.expected_on.split('-').reverse().join('.')}` : '',
    o.note].filter((x, i, a) => x !== '' || (i > 0 && a[i - 1] !== '')).join('\n').trim();
}

export async function purchaseOrderRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const pre = app.needs('purchase.create');
  const IdParam = z.object({ id: Uuid });

  r.get('/po/suggest', { preHandler: pre, schema: { querystring: z.object({ cover_days: z.coerce.number().int().min(1).max(90).default(14) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT * FROM po_suggest($1)', [req.query.cover_days])).rows));

  r.get('/po/orders', { preHandler: pre, schema: { querystring: z.object({ status: z.enum(STATUS).optional(), open: z.enum(['1']).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT o.id, o.number, o.status, o.currency, o.rate, o.expected_on, o.created_at, o.sent_at, o.supplier_id, s.name AS supplier_name, s.phone AS supplier_phone,
              (SELECT count(*)::int FROM po_items i WHERE i.order_id = o.id) AS lines,
              (SELECT coalesce(sum(i.qty * i.price), 0)::float8 FROM po_items i WHERE i.order_id = o.id) AS total,
              (SELECT CASE WHEN sum(i.qty) = 0 THEN 0 ELSE round(100 * sum(least(i.received_qty, i.qty)) / sum(i.qty))::int END FROM po_items i WHERE i.order_id = o.id) AS received_pct
       FROM po_orders o JOIN suppliers s ON s.tenant_id = o.tenant_id AND s.id = o.supplier_id
       WHERE ($1::text IS NULL OR o.status = $1) AND (NOT $2 OR o.status IN ('draft', 'sent', 'partial'))
       ORDER BY o.status IN ('received', 'cancelled'), o.created_at DESC LIMIT 200`, [req.query.status ?? null, req.query.open === '1'])).rows));

  const one = async (tx: Tx, id: string) => {
    const o = (await tx.query(
      `SELECT o.id, o.number, o.status, o.currency, o.rate::float8 AS rate, o.expected_on, o.note, o.created_at, o.sent_at, o.closed_at,
              o.supplier_id, s.name AS supplier_name, s.phone AS supplier_phone, u.name AS created_by_name, tn.name AS tenant_name
       FROM po_orders o JOIN suppliers s ON s.tenant_id = o.tenant_id AND s.id = o.supplier_id
       JOIN users u ON u.tenant_id = o.tenant_id AND u.id = o.created_by JOIN tenants tn ON tn.id = o.tenant_id WHERE o.id = $1`, [id])).rows[0];
    if (!o) throw new AppError(404, 'po_not_found');
    const items = (await tx.query(
      `SELECT i.product_id, p.name, p.code, p.unit, p.stock, p.pack_size, p.pack_unit, i.qty, i.price::float8 AS price, i.received_qty
       FROM po_items i JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id WHERE i.order_id = $1 ORDER BY i.line_no`, [id])).rows;
    const receipts = (await tx.query(
      `SELECT r.purchase_id, r.created_at, pu.total, pu.payment_type FROM po_receipts r
       JOIN purchases pu ON pu.tenant_id = r.tenant_id AND pu.id = r.purchase_id WHERE r.order_id = $1 ORDER BY r.created_at`, [id])).rows;
    return { ...o, items, receipts, text: orderText(o, items) };
  };
  r.get('/po/orders/:id', { preHandler: pre, schema: { params: IdParam } }, async (req) => withTenant(db, ctxOf(req), (tx) => one(tx, req.params.id)));

  r.post('/po/orders', { preHandler: pre, schema: { body: PoSave } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'po_save', req.body))));
  r.put('/po/orders/:id', { preHandler: pre, schema: { params: IdParam, body: PoSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'po_save', { ...req.body, id: req.params.id })));
  r.post('/po/orders/:id/status', { preHandler: pre, schema: { params: IdParam, body: z.object({ status: z.enum(['sent', 'cancelled', 'received']) }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT po_status($1, $2) AS r', [req.params.id, req.body.status])).rows[0].r));
  r.post('/po/orders/:id/receive', { preHandler: pre, schema: { params: IdParam, body: PoReceive } }, async (req) => {
    const key = idemKey(req);
    return withTenant(db, ctxOf(req), (tx) => callFn(tx, 'po_receive', { ...req.body, order_id: req.params.id, idempotency_key: key }));
  });

  r.post('/suppliers', { preHandler: pre, schema: { body: z.object({ name: z.string().trim().min(1).max(120), phone: Phone.optional() }) } }, async (req, reply) =>
    reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'supplier_create', req.body))));
  r.put('/products/:id/supplier', { preHandler: app.needs('product.write'), schema: { params: IdParam, body: z.object({ supplier_id: Uuid.nullable() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      await tx.query('SELECT product_set_supplier($1, $2)', [req.params.id, req.body.supplier_id]);
      return { id: req.params.id, supplier_id: req.body.supplier_id };
    }));
}
