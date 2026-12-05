// Kassa smenasi va xarajatlar: ochish/yopish, kutilgan naqd, xarajat, hisobotda sof foyda, ruxsatlar.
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
let n = 0;
const key = () => `k7-${run}-${String(++n).padStart(4, '0')}`;

describe('kassa smenasi va xarajatlar', () => {
  const slug = `s7-${run}`;
  let owner = '';
  let cashier = '';
  let pid = '';
  let shift = '';

  beforeAll(async () => {
    const phone = '+998901280001';
    await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'S7', owner: { name: 'Egasi', phone, pin: '1234' } } });
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    pid = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'S1', name: 'Choy', sell_price: 10000, buy_price: 7000, initial_stock: 50 } })).json().id;
    const cphone = '+998901280002';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Kassir', phone: cphone, role: 'cashier', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: cphone, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: cphone, pin: '5678', device_id: dev } }))
      .json().access_token;
  });

  it('smena: ochish, sotuv, xarajat, yopish', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/shifts/current', headers: bearer(cashier) })).json().shift).toBeNull();
    const o = await app.inject({ method: 'POST', url: '/v1/shifts/open', headers: bearer(cashier), payload: { opening_cash: 100000 } });
    expect(o.statusCode, o.body).toBe(201);
    shift = o.json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/shifts/open', headers: bearer(cashier), payload: { opening_cash: 1 } })).json().code)
      .toBe('shift_already_open');
    await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', items: [{ product_id: pid, qty: 3 }] } });
    await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { payment_type: 'karta', items: [{ product_id: pid, qty: 1 }] } });
    const ex = await app.inject({ method: 'POST', url: '/v1/expenses', headers: bearer(cashier),
      payload: { category: 'transport', amount: 15000, method: 'naqd', note: 'Taksi' } });
    expect(ex.statusCode, ex.body).toBe(201);
    const cur = (await app.inject({ method: 'GET', url: '/v1/shifts/current', headers: bearer(cashier) })).json().shift;
    expect(cur.summary.expected_cash).toBe(100000 + 30000 - 15000);
    expect(cur.summary.sales.karta).toBe(10000);
    const c = await app.inject({ method: 'POST', url: `/v1/shifts/${shift}/close`, headers: bearer(cashier), payload: { closing_cash: 114000 } });
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().difference).toBe(-1000);
  });

  it('smenalar tarixi faqat hisobot huquqi bilan', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/shifts', headers: bearer(cashier) })).statusCode).toBe(403);
    const list = (await app.inject({ method: 'GET', url: '/v1/shifts', headers: bearer(owner) })).json();
    expect(list[0].id).toBe(shift);
    expect(list[0].user_name).toBe('Kassir');
    expect(list[0].difference).toBe(-1000);
  });

  it('xarajatlar: ro\'yxat, hisobotda sof foyda, bekor qilish', async () => {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    await app.inject({ method: 'POST', url: '/v1/expenses', headers: bearer(owner), payload: { category: 'ijara', amount: 5000, method: 'karta' } });
    const mine = (await app.inject({ method: 'GET', url: `/v1/expenses?from=${today}&to=${today}`, headers: bearer(cashier) })).json();
    expect(mine.items).toHaveLength(1);
    expect(mine.totals).toBeNull();
    const all = (await app.inject({ method: 'GET', url: `/v1/expenses?from=${today}&to=${today}`, headers: bearer(owner) })).json();
    expect(all.items).toHaveLength(2);
    expect(all.totals.total).toBe(20000);
    const rep = (await app.inject({ method: 'GET', url: `/v1/reports?from=${today}&to=${today}`, headers: bearer(owner) })).json();
    expect(rep.expenses.total).toBe(20000);
    expect(rep.totals.net_profit).toBe(rep.totals.profit - 20000);
    const ownerExp = all.items.find((e: { category: string }) => e.category === 'ijara').id;
    expect((await app.inject({ method: 'POST', url: `/v1/expenses/${ownerExp}/cancel`, headers: bearer(cashier) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/expenses/${ownerExp}/cancel`, headers: bearer(owner) })).statusCode).toBe(200);
    const bad = await app.inject({ method: 'POST', url: '/v1/expenses', headers: bearer(owner), payload: { category: 'kino', amount: 1 } });
    expect(bad.statusCode).toBe(400);
  });
});
