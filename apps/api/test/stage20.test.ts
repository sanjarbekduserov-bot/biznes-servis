// Yorliq (027): ichki shtrix-kod yaratish (faqat product.write), kirim tovarlari yorliq uchun.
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

describe('yorliq', () => {
  it("ichki kod va kirim tovarlari", async () => {
    const slug = `s20-${run}`;
    const phone = '+998902000001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Market', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    const owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const ph = '+998902000002';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'Kassir', phone: ph, role: 'cashier', pin: '5678' } });
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    const cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token;

    const p = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'O1', name: 'Olma', unit: 'kg', sell_price: 12000 } })).json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/products/barcodes/generate', headers: bearer(cashier), payload: { product_ids: [p] } })).statusCode).toBe(403);
    const g = await app.inject({ method: 'POST', url: '/v1/products/barcodes/generate', headers: bearer(owner), payload: { product_ids: [p] } });
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json()).toEqual([{ product_id: p, code: '2000000000015' }]);
    expect((await app.inject({ method: 'GET', url: '/v1/products/by-barcode/2000000000015', headers: bearer(cashier) })).json().id).toBe(p);

    const pur = await app.inject({ method: 'POST', url: '/v1/purchases', headers: idem(owner, `s20-p-${run}`),
      payload: { payment_type: 'naqd', supplier: 'Bog\'', items: [{ product_id: p, qty: 25, buy_price: 8000 }] } });
    expect(pur.statusCode, pur.body).toBe(201);
    const l = (await app.inject({ method: 'GET', url: `/v1/labels/purchase/${pur.json().id}`, headers: bearer(cashier) })).json();
    expect(l.items).toEqual([expect.objectContaining({ product_id: p, name: 'Olma', qty: 25, sell_price: 12000, barcodes: ['2000000000015'] })]);
  });
});
