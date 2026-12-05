// Ombor aniqligi (014): o'rtacha tannarx, qadoq va uning shtrix-kodi, yaroqlilik muddati.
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
const key = () => `k8-${run}-${String(++n).padStart(4, '0')}`;

describe('ombor aniqligi: tannarx, qadoq, muddat', () => {
  const slug = `s8-${run}`;
  let owner = '';
  let pid = '';

  beforeAll(async () => {
    const phone = '+998901290001';
    await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'S8', owner: { name: 'Egasi', phone, pin: '1234' } } });
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
  });

  it('qadoq bilan tovar, qadoq shtrix-kodi', async () => {
    const c = await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'C1', name: 'Cola', sell_price: 10000, buy_price: 8000, initial_stock: 24, pack_unit: 'quti', pack_size: 12, pack_barcode: 'BOX-0001' } });
    expect(c.statusCode, c.body).toBe(201);
    pid = c.json().id;
    const b = (await app.inject({ method: 'GET', url: '/v1/products/by-barcode/BOX-0001', headers: bearer(owner) })).json();
    expect(b.id).toBe(pid);
    expect(b.scanned_pack).toBe(true);
    expect(b.pack_size).toBe(12);
    const u = await app.inject({ method: 'PATCH', url: `/v1/products/${pid}`, headers: bearer(owner),
      payload: { pack_unit: 'blok', pack_size: 6, pack_barcode: 'BOX-0002' } });
    expect(u.statusCode, u.body).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/products/by-barcode/BOX-0001', headers: bearer(owner) })).statusCode).toBe(404);
  });

  it("kirim: o'rtacha tannarx va muddat", async () => {
    const exp = new Date(Date.now() + 2 * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    const p = await app.inject({ method: 'POST', url: '/v1/purchases', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', items: [{ product_id: pid, qty: 24, buy_price: 9000, expiry_date: exp }] } });
    expect(p.statusCode, p.body).toBe(201);
    const list = (await app.inject({ method: 'GET', url: '/v1/products?q=Cola', headers: bearer(owner) })).json();
    expect(list.items[0].buy_price).toBe(8500);
    expect(list.items[0].last_buy_price).toBe(9000);
    const e = (await app.inject({ method: 'GET', url: '/v1/products/expiring?days=7', headers: bearer(owner) })).json();
    expect(e).toHaveLength(1);
    expect(e[0].qty).toBe(24);
    expect(e[0].days_left).toBe(2);
  });
});
