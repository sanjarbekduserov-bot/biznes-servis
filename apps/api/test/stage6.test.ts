// Kassa tuzatishlari: chegirma, sotuv tafsiloti, qisman qaytarish, bekor qilish, ro'yxat kursori, ruxsatlar.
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
const key = () => `k6-${run}-${String(++n).padStart(4, '0')}`;

describe('sotuv: chegirma, qaytarish, ro\'yxat', () => {
  const slug = `s6-${run}`;
  let owner = '';
  let cashier = '';
  let pid = '';
  let pid2 = '';
  let sale = '';

  beforeAll(async () => {
    const phone = '+998901270001';
    await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'S6', owner: { name: 'Egasi', phone, pin: '1234' } } });
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    pid = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'Q1', name: 'Sovun', sell_price: 5000, buy_price: 4000, initial_stock: 50 } })).json().id;
    pid2 = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'Q2', name: 'Shakar', unit: 'kg', sell_price: 14000, buy_price: 12000, initial_stock: 50 } })).json().id;
    const cphone = '+998901270002';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner),
      payload: { name: 'Kassir', phone: cphone, role: 'cashier', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: cphone, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: cphone, pin: '5678', device_id: dev } }))
      .json().access_token;
  });

  it('chegirma bilan sotuv; kassir chegarasi', async () => {
    const s = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', discount: 3000, items: [{ product_id: pid, qty: 4 }, { product_id: pid2, qty: 1 }] } });
    expect(s.statusCode, s.body).toBe(201);
    expect(s.json().total).toBe(31000);
    sale = s.json().id;
    const big = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', discount: 2000, items: [{ product_id: pid, qty: 2 }] } });
    expect(big.statusCode).toBe(403);
    expect(big.json().code).toBe('discount_too_big');
    const half = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', items: [{ product_id: pid, qty: 0.5 }] } });
    expect(half.json().code).toBe('qty_whole');
  });

  it('sotuv tafsiloti va qisman qaytarish', async () => {
    const d = (await app.inject({ method: 'GET', url: `/v1/sales/${sale}`, headers: bearer(owner) })).json();
    expect(d.items).toHaveLength(2);
    expect(d.discount).toBe(3000);
    expect(d.tenant_name).toBe('S6');
    // Kassir qaytara olmaydi
    const denied = await app.inject({ method: 'POST', url: `/v1/sales/${sale}/return`, headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { reason: 'Yaroqsiz', items: [{ product_id: pid, qty: 1 }] } });
    expect(denied.statusCode).toBe(403);
    const r = await app.inject({ method: 'POST', url: `/v1/sales/${sale}/return`, headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { reason: 'Yaroqsiz', items: [{ product_id: pid, qty: 1 }] } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().refund).toBe(Math.round(5000 * 31000 / 34000));
    const after = (await app.inject({ method: 'GET', url: `/v1/sales/${sale}`, headers: bearer(owner) })).json();
    expect(after.items.find((i: { product_id: string }) => i.product_id === pid).returned_qty).toBe(1);
    const all = await app.inject({ method: 'POST', url: `/v1/sales/${sale}/return`, headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { reason: 'Hammasi', items: [{ product_id: pid, qty: 3 }, { product_id: pid2, qty: 1 }] } });
    expect(all.json().code).toBe('return_all');
    const c = await app.inject({ method: 'POST', url: `/v1/sales/${sale}/cancel`, headers: bearer(owner), payload: { reason: 'Bekor' } });
    expect(c.statusCode, c.body).toBe(200);
  });

  it('ro\'yxat: kassir faqat o\'zinikini, kursor bilan sahifalash', async () => {
    const mine = (await app.inject({ method: 'GET', url: '/v1/sales', headers: bearer(cashier) })).json();
    expect(mine.every((s: { cashier_name: string }) => s.cashier_name === 'Kassir')).toBe(true);
    expect((await app.inject({ method: 'GET', url: `/v1/sales/${sale}`, headers: bearer(cashier) })).statusCode).toBe(404);
    await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'karta', items: [{ product_id: pid, qty: 1 }] } });
    const first = (await app.inject({ method: 'GET', url: '/v1/sales?limit=1', headers: bearer(owner) })).json();
    expect(first).toHaveLength(1);
    const next = (await app.inject({ method: 'GET', url: `/v1/sales?limit=100&before=${first[0].id}`, headers: bearer(owner) })).json();
    expect(next.some((s: { id: string }) => s.id === first[0].id)).toBe(false);
    expect(next.length).toBeGreaterThan(0);
  });
});
