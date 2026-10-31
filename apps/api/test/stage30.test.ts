// 052: tovar variantlari (rang/o'lcham), shablon sotilmaydi, dollar narx va kurs (qayta narxlash).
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

describe('variantlar va dollar narx', () => {
  let owner = '';
  let template = '';

  beforeAll(async () => {
    const slug = `s30-${run}`;
    const phone = '+998903000001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Kiyim', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const p = await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'FT', name: 'Futbolka', sell_price: 120000, buy_price: 70000 } });
    expect(p.statusCode, p.body).toBe(201);
    template = p.json().id;
  });

  it('variantlar: yaratish, ro\'yxat, kassada shablon yo\'q, shablonni sotib bo\'lmaydi', async () => {
    const v = await app.inject({ method: 'POST', url: `/v1/products/${template}/variants`, headers: bearer(owner),
      payload: { attributes: { Rang: ['Oq', 'Qora'], "O'lcham": ['M', 'L'] } } });
    expect(v.statusCode, v.body).toBe(200);
    expect(v.json()).toMatchObject({ created: 4, variants: 4 });
    const list = (await app.inject({ method: 'GET', url: `/v1/products/${template}/variants`, headers: bearer(owner) })).json();
    expect(list.map((x: { name: string }) => x.name)).toContain('Futbolka — M / Oq');
    expect(list[0]).toMatchObject({ variant_of: template, has_variants: false, sell_price: 120000 });
    const all = (await app.inject({ method: 'GET', url: '/v1/products?q=Futbolka', headers: bearer(owner) })).json().items;
    expect(all.find((x: { id: string }) => x.id === template).has_variants).toBe(true);
    const sellable = (await app.inject({ method: 'GET', url: '/v1/products?q=Futbolka&sellable=1', headers: bearer(owner) })).json().items;
    expect(sellable).toHaveLength(4);
    const bad = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(owner, `s30-bad-${run}`),
      payload: { payment_type: 'naqd', items: [{ product_id: template, qty: 1 }] } });
    expect(bad.statusCode).toBe(409);
    expect(bad.json().code).toBe('variant_required');
    const bad2 = await app.inject({ method: 'POST', url: `/v1/products/${list[0].id}/variants`, headers: bearer(owner), payload: { attributes: { Rang: ['Oq'] } } });
    expect(bad2.json().code).toBe('variant_of_variant');
  });

  it('dollar narx: kurssiz yo\'q, kurs kiritilsa qayta narxlanadi', async () => {
    const noRate = await app.inject({ method: 'POST', url: `/v1/products/${template}/usd`, headers: bearer(owner), payload: { usd_price: 10 } });
    expect(noRate.json().code).toBe('rate_missing');
    const r1 = await app.inject({ method: 'POST', url: '/v1/currency/usd', headers: bearer(owner), payload: { rate: 12700 } });
    expect(r1.statusCode, r1.body).toBe(200);
    const u = (await app.inject({ method: 'POST', url: `/v1/products/${template}/usd`, headers: bearer(owner), payload: { usd_price: 10 } })).json();
    expect(u.sell_price).toBe(127000);
    const r2 = (await app.inject({ method: 'POST', url: '/v1/currency/usd', headers: bearer(owner), payload: { rate: 12850, round_to: 500 } })).json();
    expect(r2.repriced).toBe(5);
    const list = (await app.inject({ method: 'GET', url: `/v1/products/${template}/variants`, headers: bearer(owner) })).json();
    expect(list.every((x: { sell_price: number; usd_price: number }) => x.sell_price === 128500 && x.usd_price === 10)).toBe(true);
    const cur = (await app.inject({ method: 'GET', url: '/v1/currency/usd', headers: bearer(owner) })).json();
    expect(cur).toMatchObject({ current: { rate: 12850, round_to: 500 }, priced: 5 });
    expect((await app.inject({ method: 'POST', url: '/v1/currency/usd', headers: bearer(owner), payload: { rate: -1 } })).statusCode).toBe(400);
  });
});
