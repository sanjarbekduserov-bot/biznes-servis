import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { BonusAdjust, Phone, PromoSave, Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Aksiyalar va bonus ball (025). Ro'yxatni kassa ham oladi (oflaynda chegirmani ko'rsatish uchun), o'zgartirish — promo.manage.
export async function promotionRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const IdParam = z.object({ id: Uuid });
  const COLS = `id, name, kind, percent, buy_qty, free_qty, min_total, product_ids, category, starts_on, ends_on, active`;

  r.get('/promotions', { preHandler: app.needsModule('shop', 'product.read') }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT ${COLS}, (SELECT count(*)::int FROM sales s WHERE s.status = 'done' AND s.promo IS NOT NULL AND s.created_at > now() - interval '30 days'
         AND (s.promo->'threshold'->>'promo_id' = p.id::text OR s.promo->'lines' @> jsonb_build_array(jsonb_build_object('promo_id', p.id)))) AS used_30d
       FROM promotions p ORDER BY active DESC, created_at DESC LIMIT 200`)).rows));

  const body = PromoSave.superRefine((v, ctx) => {
    if (v.kind === 'percent' && !v.percent) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Foizni kiriting' });
    if (v.kind === 'bundle' && (!v.buy_qty || !v.free_qty)) ctx.addIssue({ code: 'custom', path: ['buy_qty'], message: "Nechta olsa va nechta bepulni kiriting" });
    if (v.kind === 'threshold' && (!v.percent || !v.min_total)) ctx.addIssue({ code: 'custom', path: ['min_total'], message: 'Summa va foizni kiriting' });
  });
  r.post('/promotions', { preHandler: app.needsModule('shop', 'promo.manage'), schema: { body } }, async (req, reply) => {
    if (!req.body.name || !req.body.kind) throw new AppError(400, 'validation');
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'promo_save', req.body)));
  });
  r.patch('/promotions/:id', { preHandler: app.needsModule('shop', 'promo.manage'), schema: { params: IdParam, body: PromoSave.omit({ kind: true }) } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'promo_save', { ...req.body, id: req.params.id })));

  // Kassa: telefon bo'yicha mijoz va uning bonusi
  r.get('/customers/lookup', { preHandler: app.needs('sale.create'), schema: { querystring: z.object({ phone: Phone }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const c = (await tx.query('SELECT id, name, phone, bonus_balance(id) AS bonus FROM customers WHERE phone = $1', [req.query.phone])).rows[0];
      if (!c) throw new AppError(404, 'customer_not_found');
      return c;
    }));

  r.get('/customers/:id/bonus', { preHandler: app.needs('debt.read'), schema: { params: IdParam } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const c = (await tx.query('SELECT id, name, phone, bonus_balance(id) AS balance FROM customers WHERE id = $1', [req.params.id])).rows[0];
      if (!c) throw new AppError(404, 'customer_not_found');
      const moves = (await tx.query(
        `SELECT m.kind, m.amount, m.note, m.created_at, m.sale_id, u.name AS user_name FROM bonus_moves m
         LEFT JOIN users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id WHERE m.customer_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 100`, [req.params.id])).rows;
      return { ...c, moves };
    }));
  r.post('/customers/:id/bonus', { preHandler: app.needs('promo.manage'), schema: { params: IdParam, body: BonusAdjust } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'bonus_adjust', { ...req.body, customer_id: req.params.id })));
}
