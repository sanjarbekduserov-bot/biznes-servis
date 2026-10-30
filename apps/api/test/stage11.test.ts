// Ulgurji savdo (017): narx turi, mijoz shartlari, qarz limiti, buyurtma (agent) → yetkazish (kassir), ruxsatlar.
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
const key = () => `k11-${run}-${String(++n).padStart(4, '0')}`;

async function user(owner: string, slug: string, name: string, phone: string, role: string): Promise<string> {
  await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name, phone, role, pin: '5678' } });
  const dev = crypto.randomUUID();
  await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5678', device_id: dev } });
  await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
  return (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5678', device_id: dev } })).json().access_token;
}

describe('ulgurji savdo', () => {
  const slug = `s11-${run}`;
  let owner = '';
  let agent = '';
  let cashier = '';
  let flour = '';
  let list = '';
  let cust = '';
  let orderId = '';

  beforeAll(async () => {
    const phone = '+998901320001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Ulgurji', industry: 'wholesale', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    agent = await user(owner, slug, 'Agent', '+998901320002', 'agent');
    cashier = await user(owner, slug, 'Kassir', '+998901320003', 'cashier');
    flour = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'U1', name: 'Un 50 kg', sell_price: 400000, buy_price: 330000, initial_stock: 50 } })).json().id;
  });

  it("narx turi va mijoz shartlari", async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/ws/price-lists', headers: bearer(agent), payload: { name: 'X' } })).statusCode).toBe(403);
    list = (await app.inject({ method: 'POST', url: '/v1/ws/price-lists', headers: bearer(owner), payload: { name: 'Ulgurji' } })).json().id;
    expect((await app.inject({ method: 'PUT', url: `/v1/ws/price-lists/${list}/prices`, headers: bearer(owner),
      payload: { items: [{ product_id: flour, price: 370000 }] } })).statusCode).toBe(200);
    const prices = (await app.inject({ method: 'GET', url: `/v1/ws/price-lists/${list}/prices`, headers: bearer(agent) })).json();
    expect(prices[0].price).toBe(370000);
    const s = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', customer: { name: 'Baraka', phone: '+998901234599' }, items: [{ product_id: flour, qty: 1 }] } });
    cust = s.json().customer_id;
    expect((await app.inject({ method: 'PUT', url: `/v1/ws/customers/${cust}/terms`, headers: bearer(owner),
      payload: { price_list_id: list, credit_limit: 1000000 } })).statusCode).toBe(200);
    const cs = (await app.inject({ method: 'GET', url: '/v1/ws/customers?q=Baraka', headers: bearer(agent) })).json();
    expect(cs[0].price_list_name).toBe('Ulgurji');
    expect(cs[0].credit_limit).toBe(1000000);
  });

  it('buyurtma: agent → yig\'ish → yetkazish; qarz limiti', async () => {
    const o = await app.inject({ method: 'POST', url: '/v1/ws/orders', headers: bearer(agent),
      payload: { customer: { id: cust }, address: 'Chilonzor', items: [{ product_id: flour, qty: 3 }] } });
    expect(o.statusCode, o.body).toBe(201);
    orderId = o.json().id;
    const got = (await app.inject({ method: 'GET', url: `/v1/ws/orders/${orderId}`, headers: bearer(agent) })).json();
    expect(got.total).toBe(1110000);
    // Agent yetkazishni yozolmaydi (sotuv huquqi yo'q)
    expect((await app.inject({ method: 'POST', url: `/v1/ws/orders/${orderId}/deliver`, headers: { ...bearer(agent), 'idempotency-key': key() },
      payload: { payment_type: 'nasiya' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/ws/orders/${orderId}/status`, headers: bearer(cashier), payload: { status: 'packing' } })).statusCode).toBe(200);
    // Nasiya 1.11 mln > limit 1 mln
    const over = await app.inject({ method: 'POST', url: `/v1/ws/orders/${orderId}/deliver`, headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { payment_type: 'nasiya' } });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('credit_limit');
    const ok = await app.inject({ method: 'POST', url: `/v1/ws/orders/${orderId}/deliver`, headers: { ...bearer(cashier), 'idempotency-key': key() },
      payload: { payment_type: 'naqd' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().total).toBe(1110000);
    const p = (await app.inject({ method: 'GET', url: '/v1/products?q=Un', headers: bearer(owner) })).json().items[0];
    expect(p.stock).toBe(46);
  });

  it("agent faqat o'z buyurtmalarini ko'radi", async () => {
    await app.inject({ method: 'POST', url: '/v1/ws/orders', headers: bearer(owner), payload: { customer: { id: cust }, items: [{ product_id: flour, qty: 1 }] } });
    const mine = (await app.inject({ method: 'GET', url: '/v1/ws/orders', headers: bearer(agent) })).json();
    const all = (await app.inject({ method: 'GET', url: '/v1/ws/orders', headers: bearer(owner) })).json();
    expect(mine.every((o: { agent_name: string }) => o.agent_name === 'Agent')).toBe(true);
    expect(all.length).toBeGreaterThan(mine.length);
  });
});
