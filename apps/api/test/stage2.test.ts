// 2-bosqich API testlari: tovarni tahrirlash, inventarizatsiya, kirim nasiyasi, foydalanuvchi
// va qurilma tasdig'i, sozlamalar, Telegram webhook.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/lib/db.js';
import { TokenService } from '../src/lib/tokens.js';

const ADMIN = 'test-admin-key-0123456789abcdef0123456789';
const HOOK = 'hook-secret-0123456789';
const run = Date.now().toString(36);
let app: FastifyInstance;

beforeAll(async () => {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    ADMIN_API_KEY: ADMIN,
    AUTH_RATE_MAX: '1000',
    TELEGRAM_WEBHOOK_SECRET: HOOK,
    TELEGRAM_BOT_TOKEN: '', // test: xabar yuborilmaydi
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://app_user:user_parol@127.0.0.1:5432/biznes',
  });
  app = await buildApp({ config, db: createPool(config.DATABASE_URL, 5), sysDb: createPool(config.DATABASE_SYSTEM_URL, 2), tokens: new TokenService(config.JWT_SECRET, 900) });
});
afterAll(async () => {
  await app.deps.db.end();
  await app.deps.sysDb.end();
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
let n = 0;
const key = () => `k2-${run}-${String(++n).padStart(4, '0')}`;

describe('2-bosqich', () => {
  const slug = `s2-${run}`;
  const ownerPhone = '+998901230001';
  let owner = '';
  let productId = '';

  beforeAll(async () => {
    const t = await app.inject({
      method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'S2', owner: { name: 'Egasi', phone: ownerPhone, pin: '1234' } },
    });
    expect(t.statusCode, t.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ownerPhone, pin: '1234' } })).json().access_token;
    productId = (await app.inject({
      method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'C1', name: 'Choy', sell_price: 15000, buy_price: 11000, initial_stock: 10 },
    })).json().id;
  });

  it('tovarni tahrirlaydi, qoldiq tahrirda o\'zgarmaydi', async () => {
    const res = await app.inject({ method: 'PATCH', url: `/v1/products/${productId}`, headers: bearer(owner),
      payload: { sell_price: 16000, min_stock: 12 } });
    expect(res.statusCode, res.body).toBe(200);
    const low = await app.inject({ method: 'GET', url: '/v1/products?low=1', headers: bearer(owner) });
    expect(low.json().items.map((p: { id: string }) => p.id)).toContain(productId);
  });

  it('inventarizatsiya: sababsiz — 400, sabab bilan — qoldiq tuzatiladi', async () => {
    const bad = await app.inject({ method: 'POST', url: `/v1/products/${productId}/adjust`, headers: bearer(owner),
      payload: { actual_stock: 8 } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: `/v1/products/${productId}/adjust`, headers: bearer(owner),
      payload: { actual_stock: 8, reason: 'Sanoq' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().delta).toBe(-2);
  });

  it('nasiya kirim: yetkazib beruvchi qarzi va to\'lov', async () => {
    const noSup = await app.inject({ method: 'POST', url: '/v1/purchases', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'nasiya', items: [{ product_id: productId, qty: 5, buy_price: 10000 }] } });
    expect(noSup.statusCode).toBe(400);
    expect(noSup.json().code).toBe('supplier_required');
    const p = await app.inject({ method: 'POST', url: '/v1/purchases', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'nasiya', supplier: 'Choy ombori', items: [{ product_id: productId, qty: 5, buy_price: 10000 }] } });
    expect(p.statusCode, p.body).toBe(201);
    const pay = await app.inject({ method: 'GET', url: '/v1/payables', headers: bearer(owner) });
    const row = pay.json()[0];
    expect(row.balance).toBe(50000);
    const sp = await app.inject({ method: 'POST', url: '/v1/supplier-payments', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { supplier_id: row.supplier_id, amount: 20000, method: 'naqd' } });
    expect(sp.statusCode, sp.body).toBe(201);
    expect(sp.json().balance).toBe(30000);
  });

  it('kassir: yangi qurilma tasdiqlanmaguncha kira olmaydi; tasdiqdan keyin kiradi; tovarni tahrirlay olmaydi', async () => {
    const cPhone = '+998901230002';
    const c = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner),
      payload: { name: 'Kassir', phone: cPhone, role: 'cashier', pin: '5678' } });
    expect(c.statusCode, c.body).toBe(201);

    const device = '01900000-0000-7000-8000-0000000000d1';
    const noDev = await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: cPhone, pin: '5678' } });
    expect(noDev.json().code).toBe('device_required');
    const pending = await app.inject({ method: 'POST', url: '/v1/auth/pin',
      payload: { tenant: slug, phone: cPhone, pin: '5678', device_id: device, device_name: 'Kassa' } });
    expect(pending.statusCode).toBe(403);
    expect(pending.json().code).toBe('device_pending');

    const list = await app.inject({ method: 'GET', url: '/v1/devices?pending=1', headers: bearer(owner) });
    expect(list.json().map((d: { id: string }) => d.id)).toContain(device);
    expect((await app.inject({ method: 'POST', url: `/v1/devices/${device}/approve`, headers: bearer(owner) })).statusCode).toBe(200);

    const ok = await app.inject({ method: 'POST', url: '/v1/auth/pin',
      payload: { tenant: slug, phone: cPhone, pin: '5678', device_id: device } });
    expect(ok.statusCode, ok.body).toBe(200);
    const cashier = ok.json().access_token;
    const edit = await app.inject({ method: 'PATCH', url: `/v1/products/${productId}`, headers: bearer(cashier),
      payload: { sell_price: 1 } });
    expect(edit.statusCode).toBe(403);
    const users = await app.inject({ method: 'GET', url: '/v1/users', headers: bearer(cashier) });
    expect(users.statusCode).toBe(403);
  });

  it('yagona egasini o\'chirib bo\'lmaydi', async () => {
    const me = (await app.inject({ method: 'GET', url: '/v1/auth/me', headers: bearer(owner) })).json();
    const res = await app.inject({ method: 'PATCH', url: `/v1/users/${me.user_id}`, headers: bearer(owner),
      payload: { status: 'disabled' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('last_owner');
  });

  it('sozlamalar: noto\'g\'ri soat — 400, to\'g\'ri — saqlanadi', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/v1/settings', headers: bearer(owner), payload: { report_hour: 30 } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'PATCH', url: '/v1/settings', headers: bearer(owner), payload: { report_hour: 20, nasiya_days: 14 } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().settings.nasiya_days).toBe(14);
  });

  it('Telegram: maxfiy kalitsiz webhook — 403; kod bilan bog\'lash va /bugun', async () => {
    const noSecret = await app.inject({ method: 'POST', url: '/v1/telegram/webhook', payload: {} });
    expect(noSecret.statusCode).toBe(403);

    const code = (await app.inject({ method: 'POST', url: '/v1/telegram/link-code', headers: bearer(owner) })).json().code;
    expect(code).toMatch(/^\d{6}$/);
    const chat = 700000000 + Math.floor(Math.random() * 1000000);
    const hook = (text: string) => app.inject({
      method: 'POST', url: '/v1/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': HOOK },
      payload: { message: { text, chat: { id: chat, first_name: 'Test' } } },
    });
    expect((await hook(`/start ${code}`)).statusCode).toBe(200);
    const chats = await app.inject({ method: 'GET', url: '/v1/telegram/chats', headers: bearer(owner) });
    expect(chats.json().map((c: { chat_id: string }) => c.chat_id)).toContain(String(chat));
    expect((await hook('/bugun')).statusCode).toBe(200);
    expect((await hook('/qoldiq choy')).statusCode).toBe(200);
  });
});
