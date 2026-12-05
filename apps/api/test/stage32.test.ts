// 054: hujjat faoliyati — izoh, fayl (turi baytlardan), tarix, ruxsat hujjat turiga qarab.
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

describe('izohlar, fayllar, tarix', () => {
  let owner = '';
  let cashier = '';
  let product = '';
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rasm-sinov')]);

  beforeAll(async () => {
    const slug = `s32-${run}`;
    const phone = '+998903200001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Hujjat', modules: ['shop'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner),
      payload: { name: 'Kassir', phone: '+998903200002', role: 'cashier', pin: '5678' } });
    expect(u.statusCode, u.body).toBe(201);
    // Kassir — tasdiqlangan qurilmadan
    const dev = crypto.randomUUID();
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: '+998903200002', pin: '5678', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
    cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: '+998903200002', pin: '5678', device_id: dev } })).json().access_token;
    product = (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'KT', name: 'Kitob', sell_price: 50000, buy_price: 30000 } })).json().id;
  });

  it('izoh, fayl yuklash va yuklab olish, tarix', async () => {
    const c = await app.inject({ method: 'POST', url: `/v1/docs/product/${product}/comments`, headers: bearer(owner), payload: { body: 'Yangi partiya keladi' } });
    expect(c.statusCode, c.body).toBe(201);
    const f = await app.inject({ method: 'POST', url: `/v1/docs/product/${product}/files`, headers: bearer(owner),
      payload: { name: 'muqova.png', data: PNG.toString('base64') } });
    expect(f.statusCode, f.body).toBe(201);
    // Kengaytmasi .png, ichi HTML — qabul qilinmaydi
    const bad = await app.inject({ method: 'POST', url: `/v1/docs/product/${product}/files`, headers: bearer(owner),
      payload: { name: 'x.png', data: Buffer.from('<script>alert(1)</script>').toString('base64') } });
    expect(bad.json().code).toBe('file_type');
    const a = (await app.inject({ method: 'GET', url: `/v1/docs/product/${product}`, headers: bearer(owner) })).json();
    expect(a.comments[0]).toMatchObject({ body: 'Yangi partiya keladi', user_name: 'Egasi' });
    expect(a.files[0]).toMatchObject({ name: 'muqova.png', mime: 'image/png', size: PNG.length });
    expect(a.history.map((h: { action: string }) => h.action)).toEqual(expect.arrayContaining(['product.create', 'doc.file']));
    const dl = await app.inject({ method: 'GET', url: `/v1/docs/product/${product}/files/${f.json().id}`, headers: bearer(owner) });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('image/png');
    expect(String(dl.headers['content-disposition'])).toContain('attachment');
    expect(dl.rawPayload.equals(PNG)).toBe(true);
  });

  it("ruxsat: kassir tovarni ko'radi, mijozlar ro'yxatiga kira olmaydi; boshqaning izohini o'chira olmaydi", async () => {
    const a = (await app.inject({ method: 'GET', url: `/v1/docs/product/${product}`, headers: bearer(cashier) })).json();
    const del = await app.inject({ method: 'DELETE', url: `/v1/docs/product/${product}/comments/${a.comments[0].id}`, headers: bearer(cashier) });
    expect(del.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/v1/docs/employee/${product}`, headers: bearer(cashier) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/v1/docs/hech/${product}`, headers: bearer(owner) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/v1/docs/customer/${product}`, headers: bearer(owner) })).json().code).toBe('not_found');
    const fdel = await app.inject({ method: 'DELETE', url: `/v1/docs/product/${product}/files/${a.files[0].id}`, headers: bearer(owner) });
    expect(fdel.statusCode, fdel.body).toBe(200);
    const after = (await app.inject({ method: 'GET', url: `/v1/docs/product/${product}`, headers: bearer(owner) })).json();
    expect(after.files).toHaveLength(0);
  });
});
