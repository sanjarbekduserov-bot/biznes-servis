// 051: inventarizatsiya (shtrix-kod bilan sanash, farq, qo'llash), ta'minotchiga qaytarish (qarz kamayadi), qarzdorlik muddati hisoboti.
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

describe('inventarizatsiya, qaytarish, qarzdorlik muddati', () => {
  let owner = '';
  let product = '';

  beforeAll(async () => {
    const slug = `s29-${run}`;
    const phone = '+998902900001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Ombor', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const p = await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'K1', name: 'Kofe', sell_price: 50000, buy_price: 40000, initial_stock: 10, barcodes: ['4780001112223'] } });
    expect(p.statusCode, p.body).toBe(201);
    product = p.json().id;
  });

  it('inventarizatsiya: shtrix-kod bilan sanash, farq va qo\'llash', async () => {
    const c = await app.inject({ method: 'POST', url: '/v1/inv/counts', headers: bearer(owner), payload: { note: 'Sinov' } });
    expect(c.statusCode, c.body).toBe(201);
    const id = c.json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/inv/counts', headers: bearer(owner), payload: {} })).json().code).toBe('count_open');
    for (let i = 0; i < 8; i++) await app.inject({ method: 'POST', url: `/v1/inv/counts/${id}/lines`, headers: bearer(owner), payload: { barcode: '4780001112223', add: 1 } });
    const sheet = (await app.inject({ method: 'GET', url: `/v1/inv/counts/${id}`, headers: bearer(owner) })).json();
    expect(sheet.lines[0]).toMatchObject({ name: 'Kofe', expected: 10, counted: 8, diff: -2, diff_value: -80000 });
    const ap = (await app.inject({ method: 'POST', url: `/v1/inv/counts/${id}/apply`, headers: bearer(owner), payload: {} })).json();
    expect(ap).toMatchObject({ changed: 1, shortage: 80000, surplus: 0 });
    const items = (await app.inject({ method: 'GET', url: '/v1/products?q=Kofe', headers: bearer(owner) })).json().items;
    expect(items.find((x: { id: string }) => x.id === product).stock).toBe(8);
  });

  it("ta'minotchiga qaytarish va qarzdorlik muddati", async () => {
    const sup = (await app.inject({ method: 'POST', url: '/v1/suppliers', headers: bearer(owner), payload: { name: `Ta'minotchi ${run}` } })).json().id;
    const pu = await app.inject({ method: 'POST', url: '/v1/purchases', headers: idem(owner, `s29-pu-${run}`),
      payload: { supplier_id: sup, payment_type: 'nasiya', items: [{ product_id: product, qty: 10, buy_price: 40000 }] } });
    expect(pu.statusCode, pu.body).toBe(201);
    const ret = await app.inject({ method: 'POST', url: '/v1/purchase-returns', headers: idem(owner, `s29-ret-${run}`),
      payload: { supplier_id: sup, purchase_id: pu.json().id, refund_method: 'nasiya', reason: 'Muddati yaqin', items: [{ product_id: product, qty: 3 }] } });
    expect(ret.statusCode, ret.body).toBe(201);
    expect(ret.json()).toMatchObject({ total: 120000, supplier_balance: 280000 });
    const list = (await app.inject({ method: 'GET', url: '/v1/purchase-returns', headers: bearer(owner) })).json();
    expect(list[0]).toMatchObject({ total: 120000, items: 'Kofe × 3' });
    const payables = (await app.inject({ method: 'GET', url: '/v1/payables', headers: bearer(owner) })).json();
    expect(payables.find((x: { supplier_id: string }) => x.supplier_id === sup).balance).toBe(280000);
    const ap = (await app.inject({ method: 'GET', url: '/v1/reports/aging?kind=ap', headers: bearer(owner) })).json();
    expect(ap.rows[0]).toMatchObject({ total: 280000, d0_30: 280000 });
    expect(ap.sum.total).toBe(280000);
    const ar = (await app.inject({ method: 'GET', url: '/v1/reports/aging?kind=ar', headers: bearer(owner) })).json();
    expect(ar.rows).toHaveLength(0);
  });
});
