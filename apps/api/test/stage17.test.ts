// Moliya-buxgalteriya (023): sotuvdan avtomatik provodka, qo'lda yozuv (idempotent), oborot-saldo, balans muvozanati,
// foyda-zarar, hisob kartochkasi, storno, davrni yopish (orqaga — faqat egasi), hisobchi roli.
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

describe('moliya-buxgalteriya', () => {
  const slug = `s17-${run}`;
  let owner = '';
  let accountant = '';
  let cashier = '';
  let today = '';
  let entry = '';

  beforeAll(async () => {
    const phone = '+998901770001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Hisob', modules: ['shop', 'accounting'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (ph: string, role: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: role, phone: ph, role, pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      const dev = crypto.randomUUID();
      await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
      await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
      return (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token as string;
    };
    accountant = await mk('+998901770002', 'accountant');
    cashier = await mk('+998901770003', 'cashier');
    const p = await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code: 'A1', name: 'Shakar', sell_price: 15000, buy_price: 10000, initial_stock: 10 } });
    expect(p.statusCode, p.body).toBe(201);
    const s = await app.inject({ method: 'POST', url: '/v1/sales', headers: idem(cashier, `s17-sale-${run}`),
      payload: { payment_type: 'naqd', items: [{ product_id: p.json().id, qty: 4 }] } });
    expect(s.statusCode, s.body).toBe(201);
    today = s.json().created_at ? new Date(s.json().created_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' })
      : new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
  });

  it("hisobchi: qo'lda yozuv, oborot-saldo, balans va foyda-zarar", async () => {
    const post = () => app.inject({ method: 'POST', url: '/v1/acc/entries', headers: idem(accountant, `s17-e-${run}`),
      payload: { day: today, memo: "Ta'sischi kassaga pul qo'ydi", lines: [{ dt: '5010', ct: '8330', amount: 1000000 }] } });
    const e1 = await post();
    expect(e1.statusCode, e1.body).toBe(201);
    expect((await post()).json().id).toBe(e1.json().id);
    entry = e1.json().id;
    const bad = await app.inject({ method: 'POST', url: '/v1/acc/entries', headers: idem(accountant, `s17-bad-${run}`),
      payload: { day: today, memo: 'x', lines: [{ dt: '5010', ct: '5010', amount: 1 }] } });
    expect(bad.json().code).toBe('same_account');

    const tv = (await app.inject({ method: 'GET', url: `/v1/acc/turnover?from=${today}&to=${today}`, headers: bearer(accountant) })).json();
    const row = (code: string) => tv.find((x: { code: string }) => x.code === code);
    expect(row('5010')).toMatchObject({ turn_dt: 1060000, closing: 1060000 });
    expect(row('9020').turn_ct).toBe(60000);
    expect(row('2910').closing).toBe(60000);   // 10 × 10 000 − 4 × 10 000
    expect(tv.reduce((s: number, x: { closing: number }) => s + x.closing, 0)).toBe(0);

    const pnl = (await app.inject({ method: 'GET', url: `/v1/acc/pnl?from=${today}&to=${today}`, headers: bearer(accountant) })).json();
    expect(pnl).toMatchObject({ gross: 20000, net: 20000 });
    const bal = (await app.inject({ method: 'GET', url: `/v1/acc/balance?on=${today}`, headers: bearer(accountant) })).json();
    expect(bal.assets).toBe(1120000);
    expect(bal.passive).toBe(bal.assets);
    expect(bal.equity.find((l: { name: string }) => l.name.startsWith('Hisobot davri')).amount).toBe(20000);

    const card = (await app.inject({ method: 'GET', url: `/v1/acc/card?code=5010&from=${today}&to=${today}`, headers: bearer(accountant) })).json();
    expect(card).toMatchObject({ opening: 0, debit: 1060000, credit: 0, closing: 1060000 });
    expect(card.lines.map((l: { corr: string }) => l.corr).sort()).toEqual(['8330', '9020']);
    const j = (await app.inject({ method: 'GET', url: `/v1/acc/journal?from=${today}&to=${today}`, headers: bearer(accountant) })).json();
    expect(j.entries).toHaveLength(1);
    expect(j.auto.find((a: { source: string }) => a.source === 'sotuv')).toMatchObject({ dt: '5010', ct: '9020', amount: 60000, label: 'Sotuv' });
  });

  it('storno, davrni yopish va ruxsatlar', async () => {
    const rv = await app.inject({ method: 'POST', url: `/v1/acc/entries/${entry}/reverse`, headers: bearer(accountant), payload: { day: today } });
    expect(rv.statusCode, rv.body).toBe(200);
    const tv = (await app.inject({ method: 'GET', url: `/v1/acc/turnover?from=${today}&to=${today}`, headers: bearer(accountant) })).json();
    expect(tv.find((x: { code: string }) => x.code === '5010').closing).toBe(60000);

    const prev = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    expect((await app.inject({ method: 'POST', url: '/v1/acc/lock', headers: bearer(accountant), payload: { until: prev } })).statusCode).toBe(200);
    const locked = await app.inject({ method: 'POST', url: '/v1/acc/entries', headers: idem(accountant, `s17-l-${run}`),
      payload: { day: prev, memo: 'x', lines: [{ dt: '5010', ct: '8330', amount: 1 }] } });
    expect(locked.json().code).toBe('period_locked');
    expect((await app.inject({ method: 'POST', url: '/v1/acc/lock', headers: bearer(accountant), payload: { until: null } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/acc/lock', headers: bearer(owner), payload: { until: null } })).statusCode).toBe(200);

    expect((await app.inject({ method: 'GET', url: `/v1/acc/turnover?from=${today}&to=${today}`, headers: bearer(cashier) })).statusCode).toBe(403);
    const acc = await app.inject({ method: 'POST', url: '/v1/acc/accounts', headers: bearer(accountant), payload: { code: '5011', name: 'Kassa 2', kind: 'A' } });
    expect(acc.statusCode, acc.body).toBe(201);
    const list = (await app.inject({ method: 'GET', url: '/v1/acc/accounts', headers: bearer(accountant) })).json();
    expect(list.find((a: { code: string }) => a.code === '5011')).toMatchObject({ std: false, balance: 0 });
    expect(list.find((a: { code: string }) => a.code === '5010')).toMatchObject({ std: true, balance: 60000 });
  });
});
