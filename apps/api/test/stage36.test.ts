// 059–061: soatlik klub, avtoturargoh, bog'cha — oqim, ruxsatlar (kassir chegirma bermaydi, tarbiyachi faqat o'z guruhi).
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

const login = async (slug: string, phone: string, pin: string, owner: string) => {
  const dev = crypto.randomUUID();
  await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin, device_id: dev } });
  await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
  return (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin, device_id: dev } })).json().access_token as string;
};

describe("soatlik klub, avtoturargoh, bog'cha", () => {
  let owner = '';
  let cashier = '';
  let teacher = '';
  const slug = `s36-${run}`;

  beforeAll(async () => {
    const phone = '+998903600001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Markaz', modules: ['timeclub', 'parking', 'kindergarten'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    for (const [n, ph, role] of [['Kassir', '+998903600002', 'cashier'], ['Tarbiyachi', '+998903600003', 'teacher']] as const) {
      expect((await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name: n, phone: ph, role, pin: '5678' } })).statusCode).toBe(201);
    }
    cashier = await login(slug, '+998903600002', '5678', owner);
    teacher = await login(slug, '+998903600003', '5678', owner);
  });

  it("klub: joy, seans, bar, to'lov, ruxsat", async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/tc/stations', headers: bearer(cashier), payload: { name: 'PS', hour_price: 1 } })).statusCode).toBe(403);
    const st = await app.inject({ method: 'POST', url: '/v1/tc/stations', headers: bearer(owner), payload: { name: 'PS-1', hour_price: 30000 } });
    expect(st.statusCode, st.body).toBe(201);
    const item = (await app.inject({ method: 'POST', url: '/v1/tc/items', headers: bearer(owner), payload: { name: 'Cola', price: 8000 } })).json().id;
    const s = await app.inject({ method: 'POST', url: '/v1/tc/sessions', headers: idem(cashier, `s36-tc-${run}`), payload: { station_id: st.json().id, planned_min: 60 } });
    expect(s.statusCode, s.body).toBe(201);
    const id = s.json().id;
    const busy = await app.inject({ method: 'POST', url: '/v1/tc/sessions', headers: idem(cashier, `s36-tc2-${run}`), payload: { station_id: st.json().id } });
    expect(busy.json().code).toBe('station_busy');
    expect((await app.inject({ method: 'POST', url: `/v1/tc/sessions/${id}/extras`, headers: bearer(cashier), payload: { item_id: item, qty: 2 } })).statusCode).toBe(201);
    const board = (await app.inject({ method: 'GET', url: '/v1/tc/board', headers: bearer(cashier) })).json();
    expect(board.stations[0]).toMatchObject({ name: 'PS-1', session_id: id, extras_amount: 16000 });
    expect(board.stations[0].extras[0]).toMatchObject({ name: 'Cola', qty: 2 });
    // Kassir chegirma bera olmaydi
    expect((await app.inject({ method: 'POST', url: `/v1/tc/sessions/${id}/pay`, headers: bearer(cashier), payload: { payment_type: 'naqd', discount: 100 } })).statusCode).toBe(403);
    const pay = await app.inject({ method: 'POST', url: `/v1/tc/sessions/${id}/pay`, headers: bearer(cashier), payload: { payment_type: 'naqd' } });
    expect(pay.statusCode, pay.body).toBe(200);
    expect(pay.json().extras).toBe(16000);
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    const rep = (await app.inject({ method: 'GET', url: `/v1/tc/report?from=${today}&to=${today}`, headers: bearer(owner) })).json();
    expect(rep[0].sessions).toBe(1);
    expect((await app.inject({ method: 'GET', url: `/v1/tc/report?from=${today}&to=${today}`, headers: bearer(cashier) })).statusCode).toBe(403);
  });

  it('turargoh: kirish, chiqish, abonent, tarif', async () => {
    const set = await app.inject({ method: 'PUT', url: '/v1/pk/settings', headers: bearer(owner), payload: { capacity: 2, free_min: 15, hour_price: 5000, day_price: 40000, sub_price: 300000 } });
    expect(set.statusCode, set.body).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/v1/pk/settings', headers: bearer(cashier), payload: { capacity: 5 } })).statusCode).toBe(403);
    const e = await app.inject({ method: 'POST', url: '/v1/pk/enter', headers: idem(cashier, `s36-pk-${run}`), payload: { plate: '01 a 123 bc' } });
    expect(e.statusCode, e.body).toBe(201);
    expect(e.json()).toMatchObject({ plate: '01A123BC', free_places: 1 });
    const again = await app.inject({ method: 'POST', url: '/v1/pk/enter', headers: idem(cashier, `s36-pk2-${run}`), payload: { plate: '01A123BC' } });
    expect(again.json().code).toBe('car_inside');
    const b = (await app.inject({ method: 'GET', url: '/v1/pk/board', headers: bearer(cashier) })).json();
    expect(b.inside[0]).toMatchObject({ plate: '01A123BC', amount: 0 });
    expect(b.settings.capacity).toBe(2);
    const ex = await app.inject({ method: 'POST', url: `/v1/pk/entries/${e.json().id}/exit`, headers: bearer(cashier), payload: {} });
    expect(ex.statusCode, ex.body).toBe(200);
    expect(ex.json().amount).toBe(0);
    const sub = await app.inject({ method: 'POST', url: '/v1/pk/subs', headers: idem(cashier, `s36-sub-${run}`), payload: { plate: '01A123BC', months: 2, payment_type: 'naqd' } });
    expect(sub.statusCode, sub.body).toBe(201);
    expect(sub.json().amount).toBe(600000);
    expect((await app.inject({ method: 'GET', url: '/v1/pk/subs', headers: bearer(cashier) })).json()[0]).toMatchObject({ plate: '01A123BC', active: true });
    expect((await app.inject({ method: 'GET', url: '/v1/pk/history?plate=01a', headers: bearer(cashier) })).json()).toHaveLength(1);
  });

  it("bog'cha: guruh, bola, hisob, davomat, to'lov; tarbiyachi faqat o'z guruhi, pulsiz", async () => {
    const me = (await app.inject({ method: 'GET', url: '/v1/kg/teachers', headers: bearer(owner) })).json().find((u: { name: string }) => u.name === 'Tarbiyachi');
    const g1 = (await app.inject({ method: 'POST', url: '/v1/kg/groups', headers: bearer(owner), payload: { name: 'Quyoncha', teacher_id: me.id, price: 1000000, meal_refund: 20000 } })).json().id;
    const g2 = (await app.inject({ method: 'POST', url: '/v1/kg/groups', headers: bearer(owner), payload: { name: 'Lolacha', price: 1000000 } })).json().id;
    const ch = await app.inject({ method: 'POST', url: '/v1/kg/children', headers: bearer(owner), payload: { name: 'Ali Valiyev', parent_phone: '+998903600010', group_id: g1, discount_pct: 10 } });
    expect(ch.statusCode, ch.body).toBe(201);
    const id = ch.json().id;
    const other = (await app.inject({ method: 'POST', url: '/v1/kg/children', headers: bearer(owner), payload: { name: 'Vali Aliyev', parent_phone: '+998903600011', group_id: g2 } })).json().id;
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
    const gen = (await app.inject({ method: 'POST', url: '/v1/kg/generate', headers: bearer(owner), payload: { month: `${today.slice(0, 8)}01` } })).json();
    expect(gen).toMatchObject({ charges: 2, sum: 1900000 });
    // Tarbiyachi: o'z guruhi — ha; boshqa guruh va pul — yo'q
    const groups = (await app.inject({ method: 'GET', url: '/v1/kg/groups', headers: bearer(teacher) })).json();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ name: 'Quyoncha', price: 0 });
    expect((await app.inject({ method: 'GET', url: `/v1/kg/attendance?group_id=${g2}&day=${today}`, headers: bearer(teacher) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/kg/children', headers: bearer(teacher) })).statusCode).toBe(403);
    const mark = await app.inject({ method: 'POST', url: '/v1/kg/attendance', headers: bearer(teacher), payload: { group_id: g1, marks: [{ child_id: id, present: false }] } });
    expect(mark.statusCode, mark.body).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/v1/kg/attendance', headers: bearer(teacher), payload: { group_id: g2, marks: [{ child_id: other, present: false }] } })).statusCode).toBe(403);
    // Kassir: to'lov qabul qiladi, bekor qila olmaydi
    const p = await app.inject({ method: 'POST', url: '/v1/kg/payments', headers: idem(cashier, `s36-kg-${run}`), payload: { child_id: id, amount: 500000, payment_type: 'naqd' } });
    expect(p.statusCode, p.body).toBe(201);
    expect(p.json().balance).toBe(380000);   // 900 000 − 20 000 − 500 000
    expect((await app.inject({ method: 'POST', url: `/v1/kg/payments/${p.json().id}/cancel`, headers: bearer(cashier), payload: {} })).statusCode).toBe(403);
    const card = (await app.inject({ method: 'GET', url: `/v1/kg/children/${id}`, headers: bearer(cashier) })).json();
    expect(card).toMatchObject({ name: 'Ali Valiyev', balance: 380000 });
    expect(card.absent[0].refund).toBe(20000);
    expect((await app.inject({ method: 'GET', url: '/v1/kg/stats', headers: bearer(owner) })).json()).toMatchObject({ children: 2, debtors: 2 });
    expect((await app.inject({ method: 'GET', url: '/v1/kg/children?debt=1', headers: bearer(owner) })).json()).toHaveLength(2);
  });
});
