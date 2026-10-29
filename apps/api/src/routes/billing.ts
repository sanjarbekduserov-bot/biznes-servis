import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Uuid } from '@biznes/schemas';
import { callFn, withTenant } from '../lib/db.js';
import { ctxOf } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';
import { invalidateModules } from '../lib/modules.js';

// Obuna va onlayn to'lov (TZ 2.3, 3.5): tariflar, to'lov hisobi, Payme Merchant API, Click SHOP API.
// Payme va Click so'rovlarida JWT yo'q — Payme Basic auth, Click md5 imzosi bilan tekshiriladi.
export const PLANS = [
  { id: 'start', name: 'Start', price: 150_000, features: ['1 modul', '3 foydalanuvchi', 'Telegram hisobot'] },
  { id: 'biznes', name: 'Biznes', price: 300_000, features: ['Do\'kon + Xodimlar + CRM', '10 foydalanuvchi', 'Telegram bot to\'liq', 'Shtrix-kod'] },
] as const;

const safeEqual = (a: string, b: string) => {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const PARSE_ERROR = '__json_parse_error';

export async function billingRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db, sysDb, config } = app.deps;

  // JSON parser shu plagin ichida: noto'g'ri JSON Payme'ga HTTP 200 + -32700 bilan qaytishi kerak
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 100_000 }, (_req, body, done) => {
    try { done(null, body === '' ? {} : JSON.parse(body as string)); } catch { done(null, { [PARSE_ERROR]: true }); }
  });

  // Click so'rovlari application/x-www-form-urlencoded (faqat shu plagin ichida)
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 10_000 },
    (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));

  // ---- mijoz tomoni
  r.get('/billing', { preHandler: app.authenticate }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const t = (await tx.query(
      `SELECT plan, status, modules, subscription_until::text,
              (subscription_until - (now() AT TIME ZONE timezone)::date) AS days_left FROM tenants`)).rows[0];
    const invoices = req.auth!.perms.includes('billing.manage') ? (await tx.query(
      `SELECT id, number, plan, months, amount, status, provider, created_at, paid_at
       FROM billing_invoices ORDER BY created_at DESC LIMIT 24`)).rows : [];
    return {
      ...t, plans: PLANS, invoices,
      providers: { payme: Boolean(config.PAYME_MERCHANT_ID && config.PAYME_KEY), click: Boolean(config.CLICK_SERVICE_ID && config.CLICK_SECRET_KEY) },
    };
  }));

  r.post('/billing/invoices', {
    preHandler: [app.needs('billing.manage'), async (req) => {
      if ((req.body as Record<string, unknown> | undefined)?.[PARSE_ERROR]) throw new AppError(400, 'validation');
    }],
    schema: { body: z.object({ plan: z.enum(['start', 'biznes']), months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]) }) },
  }, async (req, reply) => reply.status(201).send(
    await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'billing_create_invoice', req.body))));

  // To'lov sahifasiga havola (mijoz brauzeri o'sha yerga o'tadi)
  r.get('/billing/invoices/:id/pay', {
    preHandler: app.needs('billing.manage'),
    schema: { params: z.object({ id: Uuid }), querystring: z.object({ provider: z.enum(['payme', 'click']) }) },
  }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const inv = (await tx.query('SELECT number, amount, status FROM billing_invoices WHERE id = $1', [req.params.id])).rows[0];
    if (!inv) throw new AppError(404, 'invoice_not_found');
    if (inv.status !== 'pending') throw new AppError(409, 'invoice_not_found', "Bu hisob to'langan yoki bekor qilingan");
    const back = `${config.APP_URL}/#/obuna`;
    if (req.query.provider === 'payme') {
      if (!config.PAYME_MERCHANT_ID) throw new AppError(503, 'billing_disabled');
      const params = `m=${config.PAYME_MERCHANT_ID};ac.invoice=${inv.number};a=${Number(inv.amount) * 100};c=${back}`;
      return { url: `${config.PAYME_CHECKOUT_URL}/${Buffer.from(params).toString('base64')}` };
    }
    if (!config.CLICK_SERVICE_ID) throw new AppError(503, 'billing_disabled');
    const q = new URLSearchParams({
      service_id: config.CLICK_SERVICE_ID, merchant_id: config.CLICK_MERCHANT_ID,
      amount: String(inv.amount), transaction_param: String(inv.number), return_url: back,
    });
    return { url: `https://my.click.uz/services/pay?${q}` };
  }));

  // ---- Payme Merchant API (JSON-RPC 2.0). Javob har doim HTTP 200.
  const paymeAuthOk = (req: FastifyRequest) => {
    const h = req.headers.authorization ?? '';
    if (!config.PAYME_KEY || !h.startsWith('Basic ')) return false;
    const decoded = Buffer.from(h.slice(6), 'base64').toString();
    const pass = decoded.slice(decoded.indexOf(':') + 1);
    return decoded.startsWith('Paycom:') && safeEqual(pass, config.PAYME_KEY);
  };
  const rpcError = (id: unknown, code: number, en: string) =>
    ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: { uz: en, ru: en, en } } });

  app.post('/billing/payme', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const body = req.body as { id?: unknown; method?: unknown; params?: unknown; [PARSE_ERROR]?: true } | undefined;
    if (!paymeAuthOk(req)) return rpcError(body?.id, -32504, 'Insufficient privileges');
    if (body?.[PARSE_ERROR]) return rpcError(null, -32700, 'Parse error');
    if (!body || typeof body.method !== 'string' || typeof body.params !== 'object' || body.params === null) {
      return rpcError(body?.id, -32600, 'Invalid request');
    }
    try {
      const { rows } = await sysDb.query('SELECT payme_rpc($1, $2::jsonb) AS r', [body.method, JSON.stringify(body.params)]);
      return { jsonrpc: '2.0', id: body.id ?? null, ...rows[0].r };
    } catch (e) {
      req.log.error({ err: e, method: body.method }, 'payme');
      return rpcError(body.id, -32400, 'System error');
    }
  });

  // ---- Click SHOP API: prepare (action=0) va complete (action=1)
  const ClickBody = z.object({
    click_trans_id: z.string().regex(/^\d{1,19}$/),
    service_id: z.string(),
    click_paydoc_id: z.string().optional(),
    merchant_trans_id: z.string().max(40),
    merchant_prepare_id: z.string().regex(/^\d{1,19}$/).optional(),
    amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
    action: z.string(),
    error: z.string().regex(/^-?\d+$/).default('0'),
    error_note: z.string().optional(),
    sign_time: z.string(),
    sign_string: z.string().regex(/^[0-9a-f]{32}$/i),
  });
  const click = (action: '0' | '1') => async (req: FastifyRequest) => {
    const raw = (req.body ?? {}) as Record<string, string | undefined>;
    const idNum = (v: string | undefined) => (v && /^\d{1,15}$/.test(v) ? Number(v) : v ?? null);
    const parsed = ClickBody.safeParse(raw);
    if (!parsed.success) {
      return { click_trans_id: idNum(raw.click_trans_id), merchant_trans_id: raw.merchant_trans_id ?? null,
        error: -8, error_note: 'Error in request from click' };
    }
    const b = parsed.data;
    const base = { click_trans_id: idNum(b.click_trans_id), merchant_trans_id: b.merchant_trans_id };
    if (!config.CLICK_SECRET_KEY) return { ...base, error: -8, error_note: 'Billing disabled' };
    const sign = md5(b.click_trans_id + b.service_id + config.CLICK_SECRET_KEY + b.merchant_trans_id
      + (action === '1' ? (b.merchant_prepare_id ?? '') : '') + b.amount + b.action + b.sign_time);
    if (b.service_id !== config.CLICK_SERVICE_ID || !safeEqual(sign, b.sign_string.toLowerCase())) {
      return { ...base, error: -1, error_note: 'SIGN CHECK FAILED!' };
    }
    if (b.action !== action) return { ...base, error: -3, error_note: 'Action not found' };
    if (action === '1' && !b.merchant_prepare_id) return { ...base, error: -6, error_note: 'Transaction not found' };
    const fn = action === '0' ? 'click_prepare' : 'click_complete';
    const { rows } = await sysDb.query(`SELECT ${fn}($1::jsonb) AS r`, [JSON.stringify(b)]);
    return { ...base, ...rows[0].r };
  };
  app.post('/billing/click/prepare', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, click('0'));
  app.post('/billing/click/complete', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, click('1'));

  // Obuna o'zgarsa (to'lovdan keyin) modullar keshi yangilansin
  app.addHook('onResponse', async (req) => {
    if (req.url.startsWith('/v1/billing/payme') || req.url.startsWith('/v1/billing/click')) invalidateModules();
  });
}
