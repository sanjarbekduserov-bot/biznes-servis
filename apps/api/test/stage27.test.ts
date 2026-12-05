// Avtoyuvish (047), TSJ (048), kir yuvish (049): API oqimlari va ruxsatlar (kassir — qabul va to'lov, chegirma va narxlar — boshqaruv).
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

describe('avtoyuvish, TSJ, kir yuvish', () => {
  const slug = `s27-${run}`;
  let owner = '';
  let cashier = '';

  beforeAll(async () => {
    const phone = '+998902700001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Xizmatlar', modules: ['carwash', 'hoa', 'laundry', 'staff'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998902700002';
    const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Kassir', phone: ph, role: 'cashier', pin: '5678' } });
    expect(u.statusCode, u.body).toBe(201);
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;
  });

  it('avtoyuvish: xizmat (boshqaruv), buyurtma va to\'lov (kassir), mashina kartasi, hisobot', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/cw/services', headers: bearer(cashier), payload: { name: 'X', price: 1 } })).statusCode).toBe(403);
    const box = (await app.inject({ method: 'POST', url: '/v1/cw/boxes', headers: bearer(owner), payload: { name: '1-boks' } })).json().id;
    const s1 = (await app.inject({ method: 'POST', url: '/v1/cw/services', headers: bearer(owner), payload: { name: 'Kompleks', price: 60000 } })).json().id;
    const o = await app.inject({ method: 'POST', url: '/v1/cw/orders', headers: idem(cashier, `s27-cw-${run}`), payload: { plate: '01 a 777 aa', service_ids: [s1], box_id: box } });
    expect(o.statusCode, o.body).toBe(201);
    expect(o.json()).toMatchObject({ total: 60000, visits: 0 });
    expect((await app.inject({ method: 'POST', url: `/v1/cw/orders/${o.json().id}/pay`, headers: bearer(cashier), payload: { payment_type: 'naqd', discount: 5000 } })).statusCode).toBe(403);
    const pay = await app.inject({ method: 'POST', url: `/v1/cw/orders/${o.json().id}/pay`, headers: bearer(cashier), payload: { payment_type: 'karta' } });
    expect(pay.json()).toMatchObject({ status: 'paid', amount: 60000 });
    const car = (await app.inject({ method: 'GET', url: '/v1/cw/cars?plate=777', headers: bearer(cashier) })).json();
    expect(car[0]).toMatchObject({ plate: '01A777AA', visits: 1 });
    expect((await app.inject({ method: 'GET', url: '/v1/cw/stats', headers: bearer(cashier) })).json()).toMatchObject({ cars_today: 1, revenue_today: 60000 });
    const rep = (await app.inject({ method: 'GET', url: `/v1/cw/report?from=${today()}&to=${today()}`, headers: bearer(owner) })).json();
    expect(rep[0]).toMatchObject({ cars: 1, revenue: 60000, share: 18000 });
  });

  it('TSJ: xonadon, tarif, oylik hisob, to\'lov, qarzdorlar', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/hoa/stats', headers: bearer(cashier) })).statusCode).toBe(403);
    const u = (await app.inject({ method: 'POST', url: '/v1/hoa/units', headers: bearer(owner), payload: { number: '12', area_m2: 70, residents: 2, owner_name: 'Aliyev' } })).json().id;
    await app.inject({ method: 'POST', url: '/v1/hoa/tariffs', headers: bearer(owner), payload: { name: 'Fond', basis: 'm2', rate: 1000 } });
    const g = (await app.inject({ method: 'POST', url: '/v1/hoa/generate', headers: bearer(owner), payload: { month: today() } })).json();
    expect(g).toMatchObject({ charges: 1, sum: 70000 });
    expect((await app.inject({ method: 'GET', url: '/v1/hoa/units?debt=1', headers: bearer(owner) })).json()).toHaveLength(1);
    const pay = await app.inject({ method: 'POST', url: `/v1/hoa/units/${u}/payments`, headers: idem(owner, `s27-hoa-${run}`), payload: { amount: 70000, payment_type: 'naqd' } });
    expect(pay.json().balance.debt).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/v1/hoa/units?debt=1', headers: bearer(owner) })).json()).toHaveLength(0);
    const one = (await app.inject({ method: 'GET', url: `/v1/hoa/units/${u}`, headers: bearer(owner) })).json();
    expect(one.charges[0]).toMatchObject({ amount: 70000 });
  });

  it('kir yuvish: qabul (kassir), tayyor, berish faqat to\'langanda', async () => {
    const p = (await app.inject({ method: 'POST', url: '/v1/ld/prices', headers: bearer(owner), payload: { name: 'Palto', unit: 'dona', price: 45000, days: 2 } })).json().id;
    const o = await app.inject({ method: 'POST', url: '/v1/ld/orders', headers: idem(cashier, `s27-ld-${run}`),
      payload: { customer_name: 'Malika', phone: '+998901118800', lines: [{ price_id: p, qty: 2, note: 'Qora' }], prepay: 40000, payment_type: 'naqd' } });
    expect(o.statusCode, o.body).toBe(201);
    expect(o.json()).toMatchObject({ total: 90000, ready_on: plus(today(), 2) });
    await app.inject({ method: 'POST', url: `/v1/ld/orders/${o.json().id}/status`, headers: bearer(cashier), payload: { status: 'ready' } });
    expect((await app.inject({ method: 'POST', url: `/v1/ld/orders/${o.json().id}/status`, headers: bearer(cashier), payload: { status: 'issued' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/v1/ld/orders/${o.json().id}/status`, headers: bearer(cashier), payload: { status: 'issued', force: true } })).statusCode).toBe(403);
    const pay = await app.inject({ method: 'POST', url: `/v1/ld/orders/${o.json().id}/payments`, headers: idem(cashier, `s27-ldp-${run}`), payload: { payment_type: 'karta' } });
    expect(pay.json().debt).toBe(0);
    expect((await app.inject({ method: 'POST', url: `/v1/ld/orders/${o.json().id}/status`, headers: bearer(cashier), payload: { status: 'issued' } })).statusCode).toBe(200);
    const found = (await app.inject({ method: 'GET', url: `/v1/ld/orders?status=issued&q=${o.json().number}`, headers: bearer(cashier) })).json();
    expect(found[0]).toMatchObject({ status: 'issued', paid: 90000, items: 'Palto × 2' });
  });
});
