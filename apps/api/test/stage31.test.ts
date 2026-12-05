// 053: dollar kassa — naqd sotuvning dollar qismi, qaytim so'mda, smenada dollar alohida.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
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

describe('dollar kassa', () => {
  let owner = '';
  let product = '';

  beforeAll(async () => {
    const slug = `s31-${run}`;
    const phone = '+998903100001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Texnika', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    product = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'TV', name: 'Televizor', sell_price: 650000, buy_price: 500000, initial_stock: 10 } })).json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/currency/usd', headers: bearer(owner), payload: { rate: 12800 } })).statusCode).toBe(200);
  });

  it("dollar bilan sotuv, takror so'rov, smena", async () => {
    const sh = await app.inject({ method: 'POST', url: '/v1/shifts/open', headers: bearer(owner), payload: { opening_cash: 0, opening_usd: 10 } });
    expect(sh.statusCode, sh.body).toBe(201);
    const body = { payment_type: 'naqd', items: [{ product_id: product, qty: 1 }], usd: { cash: 100, rate: 12800 } };
    const s1 = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(owner, `s31-a-${run}`), payload: body });
    expect(s1.statusCode, s1.body).toBe(201);
    expect(s1.json()).toMatchObject({ total: 650000, usd_cash: 100, usd_rate: 12800, usd_change: 630000 });
    const again = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(owner, `s31-a-${run}`), payload: body });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().usd_cash).toBe(100);
    // Eski (kiritilmagan) kurs — sotuv ham o'tmaydi
    const bad = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(owner, `s31-b-${run}`),
      payload: { ...body, usd: { cash: 50, rate: 11000 } } });
    expect(bad.json().code).toBe('invalid_rate');
    const karta = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(owner, `s31-c-${run}`), payload: { ...body, payment_type: 'karta' } });
    expect(karta.statusCode).toBe(400);
    const sale = (await app.inject({ method: 'GET', url: `/v1/sales/${s1.json().id}`, headers: bearer(owner) })).json();
    expect(sale).toMatchObject({ usd_cash: 100, usd_rate: 12800 });
    const cur = (await app.inject({ method: 'GET', url: '/v1/shifts/current', headers: bearer(owner) })).json().shift;
    expect(cur.summary).toMatchObject({ expected_usd: 110, usd_sales: 100, expected_cash: 650000 - 1280000 });
    expect(cur.opening_usd).toBe(10);
    const cl = (await app.inject({ method: 'POST', url: `/v1/shifts/${cur.id}/close`, headers: bearer(owner), payload: { closing_cash: 0, closing_usd: 110 } })).json();
    expect(cl.difference_usd).toBe(0);
    const hist = (await app.inject({ method: 'GET', url: '/v1/shifts', headers: bearer(owner) })).json();
    expect(hist[0]).toMatchObject({ expected_usd: 110, closing_usd: 110, difference_usd: 0 });
    // stock 9 — sotuv bir marta yozildi
    const items = (await app.inject({ method: 'GET', url: '/v1/products?q=Televizor', headers: bearer(owner) })).json().items;
    expect(items[0].stock).toBe(9);
  });
});
