// Dorixona (018): dori ma'lumoti, analoglar, retseptli dori faqat retsept bilan, jurnal.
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
const key = () => `k12-${run}-${String(++n).padStart(4, '0')}`;

describe('dorixona', () => {
  const slug = `s12-${run}`;
  let owner = '';
  let para = '';
  let amox = '';
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });

  beforeAll(async () => {
    const phone = '+998901330001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Dorixona', industry: 'pharmacy', owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (code: string, name: string, price: number) => (await app.inject({ method: 'POST', url: '/v1/products', headers: bearer(owner),
      payload: { code, name, sell_price: price, buy_price: Math.round(price * 0.7), initial_stock: 20 } })).json().id as string;
    para = await mk('D1', 'Paratsetamol', 5000);
    const panadol = await mk('D2', 'Panadol', 18000);
    amox = await mk('D3', 'Amoksitsillin', 25000);
    for (const [id, body] of [[para, { inn: 'Paracetamol', manufacturer: 'Uzpharm' }], [panadol, { inn: 'Paracetamol', manufacturer: 'GSK' }],
      [amox, { inn: 'Amoxicillin', rx: true }]] as const) {
      expect((await app.inject({ method: 'PUT', url: `/v1/products/${id}/drug`, headers: bearer(owner), payload: body })).statusCode).toBe(200);
    }
  });

  it('analoglar va qidiruv xalqaro nom bo\'yicha', async () => {
    const a = (await app.inject({ method: 'GET', url: '/v1/pharm/analogs?q=Panadol', headers: bearer(owner) })).json();
    expect(a[0].items.map((i: { name: string }) => i.name)).toEqual(['Paratsetamol', 'Panadol']);
    const s = (await app.inject({ method: 'GET', url: '/v1/products?q=amoxi', headers: bearer(owner) })).json();
    expect(s.items[0].rx).toBe(true);
  });

  it('retseptli dori: retseptsiz rad, retsept bilan — jurnalga', async () => {
    const no = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', items: [{ product_id: amox, qty: 1 }] } });
    expect(no.statusCode).toBe(409);
    expect(no.json().code).toBe('prescription_required');
    const ok = await app.inject({ method: 'POST', url: '/v1/sales', headers: { ...bearer(owner), 'idempotency-key': key() },
      payload: { payment_type: 'naqd', prescription: { number: 'R-77', doctor: 'Aliyev A.', issued_on: today }, items: [{ product_id: amox, qty: 1 }, { product_id: para, qty: 2 }] } });
    expect(ok.statusCode, ok.body).toBe(201);
    const j = (await app.inject({ method: 'GET', url: `/v1/pharm/prescriptions?from=${today}&to=${today}`, headers: bearer(owner) })).json();
    expect(j).toHaveLength(1);
    expect(j[0].number).toBe('R-77');
    expect(j[0].items).toHaveLength(2);
  });
});
