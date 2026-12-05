// Xizmat ko'rsatish (016): soha shabloni, usta, navbat va bandlik, ish buyurtmasi, to'lov, usta daromadi, ruxsatlar.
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
const key = () => `k10-${run}-${String(++n).padStart(4, '0')}`;

describe("xizmat ko'rsatish", () => {
  const slug = `s10-${run}`;
  let owner = '';
  let master = '';
  let masterId = '';
  let haircut = '';
  let booking = '';
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });

  beforeAll(async () => {
    const phone = '+998901310001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Salon', industry: 'services', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mp = '+998901310002';
    masterId = (await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Usta Ali', phone: mp, role: 'master', pin: '5678' } })).json().id;
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: mp, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    master = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: mp, pin: '5678', device_id: dev } })).json().access_token;
  });

  it('usta va xizmat', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/svc/masters', headers: bearer(master), payload: { user_id: masterId, pct: 90 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/svc/masters', headers: bearer(owner), payload: { user_id: masterId, pct: 40 } })).statusCode).toBe(200);
    haircut = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'H1', name: 'Soch olish', sell_price: 50000, buy_price: 0 } })).json().id;
    expect((await app.inject({ method: 'PUT', url: `/v1/products/${haircut}/service`, headers: bearer(owner),
      payload: { duration_min: 45, track_stock: false } })).statusCode).toBe(200);
    const m = (await app.inject({ method: 'GET', url: '/v1/svc/masters', headers: bearer(master) })).json();
    expect(m[0].pct).toBe(40);
  });

  it("navbat: bandlik, kun ro'yxati, to'lov, daromad", async () => {
    const b = await app.inject({ method: 'POST', url: '/v1/svc/orders', headers: bearer(master), payload: {
      kind: 'booking', customer: { name: 'Bekzod', phone: '+998901119988' }, master_id: masterId,
      start_at: `${today}T10:00:00+05:00`, items: [{ product_id: haircut, qty: 1 }] } });
    expect(b.statusCode, b.body).toBe(201);
    booking = b.json().id;
    const busy = await app.inject({ method: 'POST', url: '/v1/svc/orders', headers: bearer(master), payload: {
      kind: 'booking', customer: { name: 'Olim' }, master_id: masterId, start_at: `${today}T10:30:00+05:00`, items: [{ product_id: haircut, qty: 1 }] } });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().code).toBe('master_busy');
    const list = (await app.inject({ method: 'GET', url: `/v1/svc/orders?kind=booking&day=${today}`, headers: bearer(master) })).json();
    expect(list).toHaveLength(1);
    expect(list[0].customer_name).toBe('Bekzod');
    expect(list[0].items[0].duration_min).toBe(45);
    expect((await app.inject({ method: 'POST', url: `/v1/svc/orders/${booking}/status`, headers: bearer(master), payload: { status: 'in_progress' } })).statusCode).toBe(200);
    const pay = await app.inject({ method: 'POST', url: `/v1/svc/orders/${booking}/pay`, headers: { ...bearer(master), 'idempotency-key': key() },
      payload: { payment_type: 'karta' } });
    expect(pay.statusCode, pay.body).toBe(200);
    expect(pay.json().total).toBe(50000);
    expect((await app.inject({ method: 'GET', url: `/v1/svc/masters/report?from=${today}&to=${today}`, headers: bearer(master) })).statusCode).toBe(403);
    const rep = (await app.inject({ method: 'GET', url: `/v1/svc/masters/report?from=${today}&to=${today}`, headers: bearer(owner) })).json();
    expect(rep[0].earning).toBe(20000);
  });

  it('ish buyurtmasi: qabul → tayyor', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/svc/orders', headers: bearer(owner), payload: {
      kind: 'repair', customer: { name: 'Javlon' }, item: 'Soat', problem: 'Batareya', master_id: masterId } });
    expect(r.statusCode, r.body).toBe(201);
    const id = r.json().id;
    await app.inject({ method: 'POST', url: `/v1/svc/orders/${id}/status`, headers: bearer(master), payload: { status: 'in_progress' } });
    expect((await app.inject({ method: 'POST', url: `/v1/svc/orders/${id}/status`, headers: bearer(master), payload: { status: 'ready' } })).statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/v1/svc/orders?kind=repair', headers: bearer(owner) })).json();
    expect(list[0].status).toBe('ready');
    expect(list[0].item).toBe('Soat');
  });
});
