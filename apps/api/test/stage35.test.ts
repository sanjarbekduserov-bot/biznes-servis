// 058: kirim xarajati — ko'rsatish, saqlash (tannarx), idempotent, bekor qilish, ro'yxatda summa.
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

describe('kirim xarajati', () => {
  it("ko'rsatish, saqlash, takror, bekor qilish", async () => {
    const slug = `s35-${run}`;
    const phone = '+998903500001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Import', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    const owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const a = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'A', name: 'Choynak', sell_price: 105000, buy_price: 0 } })).json().id;
    const b = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner), payload: { code: 'B', name: 'Piyola', sell_price: 30000, buy_price: 0 } })).json().id;
    const pu = await app.inject({ method: 'POST', url: '/v1/purchases', headers: idem(owner, `s35-p-${run}`),
      payload: { payment_type: 'naqd', items: [{ product_id: a, qty: 10, buy_price: 100000 }, { product_id: b, qty: 100, buy_price: 10000 }] } });
    expect(pu.statusCode, pu.body).toBe(201);
    const id = pu.json().id;
    const pv = (await app.inject({ method: 'GET', url: `/v1/purchases/${id}/landed/preview?amount=400000`, headers: bearer(owner) })).json();
    expect(pv.find((x: { name: string }) => x.name === 'Choynak')).toMatchObject({ share: 200000, prev_price: 100000, new_price: 120000, sell_price: 105000 });
    // Ko'rsatish hech narsani o'zgartirmaydi
    const before = (await app.inject({ method: 'GET', url: '/v1/products?q=Choynak', headers: bearer(owner) })).json().items[0];
    expect(before.buy_price).toBe(100000);
    const body = { kind: 'transport', amount: 400000, method: 'naqd', split: 'amount' };
    const l = await app.inject({ method: 'POST', url: `/v1/purchases/${id}/landed`, headers: idem(owner, `s35-l-${run}`), payload: body });
    expect(l.statusCode, l.body).toBe(201);
    const again = await app.inject({ method: 'POST', url: `/v1/purchases/${id}/landed`, headers: idem(owner, `s35-l-${run}`), payload: body });
    expect(again.statusCode, again.body).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/products?q=Choynak', headers: bearer(owner) })).json().items[0].buy_price).toBe(120000);
    const list = (await app.inject({ method: 'GET', url: '/v1/purchases', headers: bearer(owner) })).json();
    expect(list[0].landed).toBe(400000);
    const hist = (await app.inject({ method: 'GET', url: `/v1/purchases/${id}/landed`, headers: bearer(owner) })).json();
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ kind: 'transport', amount: 400000, to_stock: 400000, user_name: 'Egasi' });
    const cn = await app.inject({ method: 'POST', url: `/v1/landed/${l.json().id}/cancel`, headers: bearer(owner), payload: {} });
    expect(cn.statusCode, cn.body).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/products?q=Choynak', headers: bearer(owner) })).json().items[0].buy_price).toBe(100000);
    expect((await app.inject({ method: 'GET', url: '/v1/purchases', headers: bearer(owner) })).json()[0].landed).toBe(0);
  });
});
