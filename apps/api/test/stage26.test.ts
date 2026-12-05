// Muddatli to'lov (044), lombard (045), fermer (046): API oqimlari va ruxsatlar (kassir — faqat to'lov qabul qiladi).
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
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

describe("muddatli to'lov, lombard, fermer", () => {
  const slug = `s26-${run}`;
  let owner = '';
  let cashier = '';

  beforeAll(async () => {
    const phone = '+998902600001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Savdo va lombard', modules: ['shop', 'installment', 'pawn', 'farm', 'staff'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998902600002';
    const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Kassir', phone: ph, role: 'cashier', pin: '5678' } });
    expect(u.statusCode, u.body).toBe(201);
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;
  });

  it("muddatli to'lov: shartnoma (boshqaruv), jadval, kassir to'lovi, yopilish", async () => {
    const p = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'TV1', name: 'Televizor', sell_price: 5000000, buy_price: 4000000, initial_stock: 2 } })).json().id;
    const body = { customer_name: 'Anvar', phone: '+998901118800', passport: 'aa1112233', product_id: p, markup_pct: 20, down_payment: 1000000, months: 5, payment_type: 'naqd' };
    expect((await app.inject({ method: 'POST', url: '/v1/in/contracts', headers: idem(cashier, `s26-inx-${run}`), payload: body })).statusCode).toBe(403);
    const c = await app.inject({ method: 'POST', url: '/v1/in/contracts', headers: idem(owner, `s26-in-${run}`), payload: body });
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json()).toMatchObject({ total: 6000000, monthly: 1000000 });
    const full = (await app.inject({ method: 'GET', url: `/v1/in/contracts/${c.json().id}`, headers: bearer(cashier) })).json();
    expect(full.schedule).toHaveLength(5);
    expect(full.schedule[0].due_on > today()).toBe(true);
    expect(full.balance).toMatchObject({ paid: 1000000, debt: 5000000, overdue: 0 });
    const found = (await app.inject({ method: 'GET', url: '/v1/in/contracts?q=8800', headers: bearer(cashier) })).json();
    expect(found).toHaveLength(1);
    const pay = await app.inject({ method: 'POST', url: `/v1/in/contracts/${c.json().id}/payments`, headers: idem(cashier, `s26-inp-${run}`), payload: { amount: 5000000, payment_type: 'karta' } });
    expect(pay.statusCode, pay.body).toBe(201);
    expect(pay.json().balance.debt).toBe(0);
    expect((await app.inject({ method: 'GET', url: `/v1/in/contracts/${c.json().id}`, headers: bearer(owner) })).json().status).toBe('closed');
  });

  it("lombard: garov, foiz to'lovi, qaytarib olish", async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/pw/stats', headers: bearer(cashier) })).statusCode).toBe(403);
    const l = await app.inject({ method: 'POST', url: '/v1/pw/loans', headers: bearer(owner),
      payload: { customer_name: 'Dilnoza', phone: '+998901119900', passport: 'ab7654321', item: 'Oltin uzuk 585, 3.4 g', weight_g: 3.4, appraised: 5000000, amount: 4000000, rate_pct: 6 } });
    expect(l.statusCode, l.body).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/v1/pw/loans', headers: bearer(owner),
      payload: { customer_name: 'X', phone: '+998901119901', passport: 'ab7654322', item: 'x', appraised: 100, amount: 200, rate_pct: 6 } })).statusCode).toBe(400);
    const list = (await app.inject({ method: 'GET', url: '/v1/pw/loans', headers: bearer(owner) })).json();
    expect(list[0]).toMatchObject({ amount: 4000000, interest: 8000, due_on: plus(today(), 30) });
    const red = await app.inject({ method: 'POST', url: `/v1/pw/loans/${l.json().id}/payments`, headers: idem(owner, `s26-pw-${run}`), payload: { kind: 'qaytarish', payment_type: 'naqd' } });
    expect(red.json()).toMatchObject({ principal: 4000000, interest: 8000 });
    const one = (await app.inject({ method: 'GET', url: `/v1/pw/loans/${l.json().id}`, headers: bearer(owner) })).json();
    expect(one.status).toBe('redeemed');
    expect(one.payments).toHaveLength(1);
  });

  it('fermer: dala, mavsum, xarajat, hosil, sotuv, hisobot', async () => {
    const f = (await app.inject({ method: 'POST', url: '/v1/fm/fields', headers: bearer(owner), payload: { name: 'Bog\'', area_ha: 5 } })).json().id;
    const s = (await app.inject({ method: 'POST', url: '/v1/fm/seasons', headers: bearer(owner), payload: { field_id: f, crop: 'Bug\'doy', year: 2026 } })).json().id;
    await app.inject({ method: 'POST', url: '/v1/fm/costs', headers: idem(owner, `s26-fmc-${run}`), payload: { season_id: s, kind: 'ogit', amount: 5000000, method: 'naqd' } });
    await app.inject({ method: 'POST', url: '/v1/fm/harvests', headers: bearer(owner), payload: { season_id: s, qty_kg: 25000 } });
    const sale = await app.inject({ method: 'POST', url: '/v1/fm/sales', headers: idem(owner, `s26-fms-${run}`), payload: { season_id: s, buyer: 'Don kombinati', qty_kg: 20000, price: 3000, payment_type: 'otkazma' } });
    expect(sale.statusCode, sale.body).toBe(201);
    expect(sale.json().summary).toMatchObject({ sales: 60000000, profit: 55000000, stock_kg: 5000, yield_per_ha: 5000, cost_per_kg: 200 });
    const fields = (await app.inject({ method: 'GET', url: '/v1/fm/fields', headers: bearer(owner) })).json();
    expect(fields[0].seasons[0]).toMatchObject({ crop: "Bug'doy", status: 'active' });
    expect((await app.inject({ method: 'GET', url: '/v1/fm/fields', headers: bearer(cashier) })).statusCode).toBe(403);
  });
});
