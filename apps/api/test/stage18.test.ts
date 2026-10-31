// Aksiyalar va bonus (025): aksiya yaratish (faqat promo.manage), kassada chegirma serverda hisoblanadi va promoCalc bilan bir xil,
// telefon bo'yicha mijoz, bonus yig'ish va to'lash, qo'lda ball.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { promoCalc, type Promotion } from '@biznes/schemas';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';

const ADMIN = 'test-admin-key-0123456789abcdef0123456789';
const run = Date.now().toString(36);
let app: FastifyInstance;

beforeAll(async () => {
  const config = loadConfig({
    ...process.env, NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', ADMIN_API_KEY: ADMIN,
    AUTH_RATE_MAX: '1000', DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes',
  });
  app = await buildApp({ config, db: createPool(config.DATABASE_URL, 5), sysDb: createPool(config.DATABASE_SYSTEM_URL, 2),
    tokens: new TokenService(config.JWT_SECRET, 900) });
});
afterAll(async () => {
  await app.deps.db.end();
  await app.deps.sysDb.end();
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const idem = (t: string, k: string) => ({ ...bearer(t), 'idempotency-key': k });

describe('aksiyalar va bonus', () => {
  const slug = `s18-${run}`;
  let owner = '';
  let cashier = '';
  let juice = '';
  let bread = '';

  beforeAll(async () => {
    const phone = '+998901880001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Market', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998901880002';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Kassir', phone: ph, role: 'cashier', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;
    const mk = async (code: string, name: string, category: string, price: number) => (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code, name, category, sell_price: price, buy_price: Math.round(price * 0.7), initial_stock: 100 } })).json().id as string;
    juice = await mk('J1', 'Sharbat', 'Ichimlik', 12000);
    bread = await mk('B1', 'Non', 'Non', 4000);
  });

  it('aksiya: faqat promo.manage yaratadi, kassada server hisoblaydi va promoCalc bilan bir xil', async () => {
    const deny = await app.inject({ method: 'POST', url: '/v1/promotions', headers: bearer(cashier), payload: { name: 'X', kind: 'percent', percent: 5 } });
    expect(deny.statusCode).toBe(403);
    const bad = await app.inject({ method: 'POST', url: '/v1/promotions', headers: bearer(owner), payload: { name: 'X', kind: 'bundle', buy_qty: 2 } });
    expect(bad.statusCode).toBe(400);
    for (const payload of [
      { name: 'Sharbat 3+1', kind: 'bundle', buy_qty: 3, free_qty: 1, product_ids: [juice] },
      { name: 'Ichimliklar −15%', kind: 'percent', percent: 15, category: 'Ichimlik' },
      { name: '100 ming dan −3%', kind: 'threshold', percent: 3, min_total: 100000 },
    ]) expect((await app.inject({ method: 'POST', url: '/v1/promotions', headers: bearer(owner), payload })).statusCode).toBe(201);
    const promos = (await app.inject({ method: 'GET', url: '/v1/promotions', headers: bearer(cashier) })).json() as Promotion[];
    expect(promos).toHaveLength(3);

    // 9 sharbat: 3+1 → 2 bepul (24 000) > 15% (16 200); 12 non; 108 000 + 48 000 − 24 000 = 132 000 → −3% = 3 960
    const items = [{ product_id: juice, qty: 9, price: 12000, category: 'Ichimlik' }, { product_id: bread, qty: 12, price: 4000, category: 'Non' }];
    const local = promoCalc(items, promos, new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' }));
    expect(local.discount).toBe(24000 + 3960);
    const s = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(cashier, `s18-1-${run}`),
      payload: { promo: true, payment_type: 'naqd', items: items.map((i) => ({ product_id: i.product_id, qty: i.qty })) } });
    expect(s.statusCode, s.body).toBe(201);
    expect(s.json()).toMatchObject({ promo_discount: local.discount, total: 156000 - local.discount });
    const used = (await app.inject({ method: 'GET', url: '/v1/promotions', headers: bearer(owner) })).json();
    expect(used.find((p: { name: string }) => p.name === 'Sharbat 3+1').used_30d).toBe(1);
  });

  it("bonus: sozlama, telefon bo'yicha mijoz, yig'ish va to'lash", async () => {
    expect((await app.inject({ method: 'PATCH', url: '/v1/settings', headers: bearer(owner), payload: { bonus_pct: 3, bonus_max_pct: 30 } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/customers/lookup?phone=%2B998977770001', headers: bearer(cashier) })).statusCode).toBe(404);
    const s1 = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(cashier, `s18-b1-${run}`),
      payload: { payment_type: 'karta', customer: { name: 'Sardor', phone: '+998977770001' }, items: [{ product_id: bread, qty: 24 }] } });   // 96 000 — chek aksiyasidan past
    expect(s1.statusCode, s1.body).toBe(201);
    expect(s1.json()).toMatchObject({ total: 96000, bonus_earned: 2880, bonus_balance: 2880 });
    const c = (await app.inject({ method: 'GET', url: '/v1/customers/lookup?phone=%2B998977770001', headers: bearer(cashier) })).json();
    expect(c).toMatchObject({ name: 'Sardor', bonus: 2880 });
    const tooBig = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(cashier, `s18-b2-${run}`),
      payload: { payment_type: 'naqd', customer: { id: c.id }, bonus_use: 2000, items: [{ product_id: bread, qty: 1 }] } });
    expect(tooBig.json().code).toBe('bonus_too_big');   // 4 000 ning 30% = 1 200
    const s2 = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(cashier, `s18-b3-${run}`),
      payload: { payment_type: 'naqd', customer: { id: c.id }, bonus_use: 2880, items: [{ product_id: bread, qty: 5 }] } });
    expect(s2.statusCode, s2.body).toBe(201);
    expect(s2.json()).toMatchObject({ total: 17120, bonus_used: 2880, bonus_earned: 513, bonus_balance: 513 });
    expect((await app.inject({ method: 'POST', url: `/v1/customers/${c.id}/bonus`, headers: bearer(cashier), payload: { amount: 100 } })).statusCode).toBe(403);
    const adj = await app.inject({ method: 'POST', url: `/v1/customers/${c.id}/bonus`, headers: bearer(owner), payload: { amount: 1000, note: 'Sovg\'a' } });
    expect(adj.json().balance).toBe(1513);
    const hist = (await app.inject({ method: 'GET', url: `/v1/customers/${c.id}/bonus`, headers: bearer(owner) })).json();
    expect(hist.moves[0].kind).toBe('manual');
    expect(hist.moves.map((m: { kind: string }) => m.kind).sort()).toEqual(['earn', 'earn', 'manual', 'spend']);   // bir tranzaksiyadagilar tartibi aniq emas
  });
});
