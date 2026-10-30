// Restoran moduli (015): soha shabloni, retsept, zal → oshxona → to'lov, rollar (ofitsiant, oshpaz).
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
const key = () => `k9-${run}-${String(++n).padStart(4, '0')}`;

// Xodim qo'shish, qurilmasini tasdiqlash va tokenini olish
async function user(owner: string, slug: string, name: string, phone: string, role: string): Promise<string> {
  await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name, phone, role, pin: '5678' } });
  const dev = crypto.randomUUID();
  await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5678', device_id: dev } });
  await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
  return (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5678', device_id: dev } })).json().access_token;
}

describe('restoran', () => {
  const slug = `s9-${run}`;
  let owner = '';
  let waiter = '';
  let cook = '';
  let rice = '';
  let plov = '';
  let table = '';
  let orderId = '';

  beforeAll(async () => {
    const phone = '+998901300001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Choyxona', industry: 'restaurant', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    waiter = await user(owner, slug, 'Ofitsiant', '+998901300002', 'waiter');
    cook = await user(owner, slug, 'Oshpaz', '+998901300003', 'cook');
  });

  it('soha shabloni modullarni yoqadi; retsept', async () => {
    const set = (await app.inject({ method: 'GET', url: '/v1/settings', headers: bearer(owner) })).json();
    expect(set.modules).toEqual(expect.arrayContaining(['shop', 'restaurant', 'staff']));
    rice = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'G1', name: 'Guruch', unit: 'kg', sell_price: 15000, buy_price: 10000, initial_stock: 10 } })).json().id;
    plov = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'P1', name: 'Palov', sell_price: 35000, buy_price: 0 } })).json().id;
    const rc = await app.inject({ method: 'PUT', url: `/v1/products/${plov}/recipe`, headers: bearer(owner),
      payload: { track_stock: false, items: [{ ingredient_id: rice, qty: 0.25 }] } });
    expect(rc.statusCode, rc.body).toBe(200);
    expect(rc.json().cost).toBe(2500);
    const p = (await app.inject({ method: 'GET', url: '/v1/products?q=Palov', headers: bearer(owner) })).json().items[0];
    expect(p.has_recipe).toBe(true);
    expect(p.track_stock).toBe(false);
  });

  it("zal → buyurtma → oshxona → to'lov", async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/rest/tables', headers: bearer(waiter), payload: { name: '1' } })).statusCode).toBe(403);
    table = (await app.inject({ method: 'POST', url: '/v1/rest/tables', headers: bearer(owner), payload: { name: '1-stol', zone: 'Zal' } })).json().id;
    await app.inject({ method: 'PATCH', url: '/v1/settings', headers: bearer(owner), payload: { service_pct: 10 } });
    orderId = (await app.inject({ method: 'POST', url: '/v1/rest/orders', headers: bearer(waiter), payload: { table_id: table, guests: 2 } })).json().id;
    const add = await app.inject({ method: 'POST', url: `/v1/rest/orders/${orderId}/items`, headers: bearer(waiter),
      payload: { items: [{ product_id: plov, qty: 2, note: 'piyozsiz' }] } });
    expect(add.statusCode, add.body).toBe(200);
    const hall = (await app.inject({ method: 'GET', url: '/v1/rest/hall', headers: bearer(waiter) })).json();
    expect(hall.orders[0].total).toBe(70000);
    expect(hall.orders[0].cooking).toBe(1);
    // Ofitsiant oshxona ekranini ko'rmaydi; oshpaz zalni ko'rmaydi
    expect((await app.inject({ method: 'GET', url: '/v1/rest/kitchen', headers: bearer(waiter) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/rest/hall', headers: bearer(cook) })).statusCode).toBe(403);
    const k = (await app.inject({ method: 'GET', url: '/v1/rest/kitchen', headers: bearer(cook) })).json();
    expect(k[0].items[0].note).toBe('piyozsiz');
    const item = k[0].items[0].id;
    expect((await app.inject({ method: 'POST', url: `/v1/rest/items/${item}/status`, headers: bearer(waiter), payload: { status: 'ready' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/rest/items/${item}/status`, headers: bearer(cook), payload: { status: 'ready' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/rest/items/${item}/status`, headers: bearer(waiter), payload: { status: 'served' } })).statusCode).toBe(200);
    const pay = await app.inject({ method: 'POST', url: `/v1/rest/orders/${orderId}/pay`, headers: { ...bearer(waiter), 'idempotency-key': key() },
      payload: { payment_type: 'naqd' } });
    expect(pay.statusCode, pay.body).toBe(200);
    expect(pay.json().total).toBe(77000);
    expect(pay.json().service).toBe(7000);
    const o = (await app.inject({ method: 'GET', url: `/v1/rest/orders/${orderId}`, headers: bearer(owner) })).json();
    expect(o.status).toBe('paid');
    const g = (await app.inject({ method: 'GET', url: '/v1/products?q=Guruch', headers: bearer(owner) })).json().items[0];
    expect(g.stock).toBe(9.5);
  });

  it("modul yoqilmagan do'konda restoran yopiq", async () => {
    const s2 = `s9b-${run}`;
    await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug: s2, name: 'Dokon', industry: 'shop', owner: { name: 'E', phone: '+998901300009', pin: '1234' } } });
    const t = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: s2, phone: '+998901300009', pin: '1234' } })).json().access_token;
    const r = await app.inject({ method: 'GET', url: '/v1/rest/hall', headers: bearer(t) });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('module_disabled');
  });
});
