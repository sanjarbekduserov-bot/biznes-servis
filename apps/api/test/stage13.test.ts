// Ishlab chiqarish (019): texnologik karta, buyurtma va xom ashyo yetarliligi, bajarish va tannarx, ruxsatlar.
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

describe('ishlab chiqarish', () => {
  const slug = `s13-${run}`;
  let owner = '';
  let flour = '';
  let bread = '';
  let order = '';

  beforeAll(async () => {
    const phone = '+998901340001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Nonvoyxona', industry: 'production', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    flour = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'F1', name: 'Un', unit: 'kg', sell_price: 9000, buy_price: 8000, initial_stock: 20 } })).json().id;
    bread = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'B1', name: 'Non', sell_price: 4000, buy_price: 0 } })).json().id;
  });

  it('karta va buyurtma: yetmaydigan xom ashyo ko\'rinadi', async () => {
    const b = await app.inject({ method: 'PUT', url: `/v1/prod/bom/${bread}`, headers: bearer(owner), payload: { items: [{ ingredient_id: flour, qty: 0.25 }] } });
    expect(b.statusCode, b.body).toBe(200);
    expect(b.json().unit_cost).toBe(2000);
    order = (await app.inject({ method: 'POST', url: '/v1/prod/orders', headers: bearer(owner), payload: { product_id: bread, qty: 100 } })).json().id;
    const list = (await app.inject({ method: 'GET', url: '/v1/prod/orders', headers: bearer(owner) })).json();
    expect(list[0].materials[0].need).toBe(25);
    expect(list[0].materials[0].short).toBe(true);
    const fail = await app.inject({ method: 'POST', url: `/v1/prod/orders/${order}/complete`, headers: bearer(owner), payload: { produced_qty: 100 } });
    expect(fail.json().code).toBe('insufficient_stock');
  });

  it('bajarildi: tannarx va ombor', async () => {
    const ok = await app.inject({ method: 'POST', url: `/v1/prod/orders/${order}/complete`, headers: bearer(owner), payload: { produced_qty: 80, extra_cost: 16000 } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().unit_cost).toBe(2200);
    const prods = (await app.inject({ method: 'GET', url: '/v1/prod/products', headers: bearer(owner) })).json();
    expect(prods[0].stock).toBe(80);
    const un = (await app.inject({ method: 'GET', url: '/v1/products?q=Un', headers: bearer(owner) })).json().items[0];
    expect(un.stock).toBe(0);
  });
});
