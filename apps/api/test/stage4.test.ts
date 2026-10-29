// 4-bosqich API testlari: import (tovarlar, qarzlar), ruxsatlar.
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

describe('import', () => {
  const slug = `s4-${run}`;
  let owner = '';
  beforeAll(async () => {
    const phone = '+998901250001';
    const t = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'S4', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(t.statusCode, t.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
  });

  it('tovarlar: tekshirish yozmaydi, yuklash yozadi, xato qatorlar ro\'yxati', async () => {
    const rows = [
      { code: 'A1', name: 'Shakar', sell_price: 14000, buy_price: 12000, stock: 30, unit: 'kg' },
      { code: 'A2', name: 'Un', sell_price: 9000 },
      { code: 'A3', name: 'Narxsiz' },
      { code: 'A4', name: 'Birlik', sell_price: 1, unit: 'tonna' },
    ];
    const dry = await app.inject({ method: 'POST', url: '/v1/import/products', headers: bearer(owner), payload: { rows, dry_run: true } });
    expect(dry.statusCode, dry.body).toBe(200);
    expect(dry.json()).toMatchObject({ dry_run: true, created: 2, total: 4 });
    expect(dry.json().errors.map((e: { error: string }) => e.error)).toEqual(['price_required', 'validation']);
    expect((await app.inject({ method: 'GET', url: '/v1/products', headers: bearer(owner) })).json().items).toHaveLength(0);

    const real = await app.inject({ method: 'POST', url: '/v1/import/products', headers: bearer(owner), payload: { rows } });
    expect(real.json().created).toBe(2);
    const list = (await app.inject({ method: 'GET', url: '/v1/products', headers: bearer(owner) })).json().items;
    expect(list.find((p: { code: string }) => p.code === 'A1').stock).toBe(30);
  });

  it('qarzlar: boshlang\'ich qarz Qarzlar ro\'yxatida', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/import/debts', headers: bearer(owner),
      payload: { rows: [{ name: 'Karim aka', phone: '+998901250002', amount: 250000, due_date: '2026-12-31' }] } });
    expect(r.json()).toMatchObject({ created: 1, amount: 250000 });
    const debts = (await app.inject({ method: 'GET', url: '/v1/debts', headers: bearer(owner) })).json();
    expect(debts[0]).toMatchObject({ name: 'Karim aka', balance: 250000 });
    const card = (await app.inject({ method: 'GET', url: `/v1/customers/${debts[0].customer_id}`, headers: bearer(owner) })).json();
    expect(card.sales[0].kind).toBe('opening');
  });

  it('kassir import qila olmaydi; 2000 dan ortiq qator — 400', async () => {
    const phone = '+998901250003';
    await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: 'K', phone, role: 'cashier', pin: '5555' } });
    const dev = '01900000-0000-7000-8000-0000000000f4';
    await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5555', device_id: dev } });
    await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner) });
    const cashier = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '5555', device_id: dev } })).json().access_token;
    const r = await app.inject({ method: 'POST', url: '/v1/import/products', headers: bearer(cashier), payload: { rows: [{ code: 'X' }] } });
    expect(r.statusCode).toBe(403);
    const big = Array.from({ length: 2001 }, (_, i) => ({ code: `B${i}`, name: 'x', sell_price: 1 }));
    expect((await app.inject({ method: 'POST', url: '/v1/import/products', headers: bearer(owner), payload: { rows: big } })).statusCode).toBe(400);
  });
});
