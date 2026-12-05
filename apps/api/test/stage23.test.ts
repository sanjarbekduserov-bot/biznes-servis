// Mehmonxona (035), klinika (036), ijara (037): API oqimlari va ruxsatlar (shifokor faqat o'z qabuli, qabul tibbiy yozuvni ko'rmaydi).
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
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

describe('mehmonxona, klinika, ijara', () => {
  const slug = `s23-${run}`;
  let owner = '';
  let desk = '';
  let doc = '';
  let docId = '';
  let doc2 = '';

  beforeAll(async () => {
    const phone = '+998902300001';
    const c = await app.inject({ method: 'POST', url: '/v1/admin/tenants', headers: { 'x-admin-key': ADMIN },
      payload: { slug, name: 'Kompleks', modules: ['hotel', 'clinic', 'rental', 'staff'], owner: { name: 'Egasi', phone, pin: '1234' } } });
    expect(c.statusCode, c.body).toBe(201);
    owner = (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone, pin: '1234' } })).json().access_token;
    const mk = async (ph: string, role: string, name: string) => {
      const u = await app.inject({ method: 'POST', url: '/v1/users', headers: bearer(owner), payload: { name, phone: ph, role, pin: '5678' } });
      expect(u.statusCode, u.body).toBe(201);
      const dev = crypto.randomUUID();
      await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } });
      await app.inject({ method: 'POST', url: `/v1/devices/${dev}/approve`, headers: bearer(owner), payload: {} });
      return { id: u.json().id as string, token: (await app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { tenant: slug, phone: ph, pin: '5678', device_id: dev } })).json().access_token as string };
    };
    desk = (await mk('+998902300002', 'receptionist', 'Qabul')).token;
    const d = await mk('+998902300003', 'doctor', 'Dr. Karimov');
    doc = d.token; docId = d.id;
    doc2 = (await mk('+998902300004', 'doctor', 'Dr. Aliyeva')).token;
  });

  it('mehmonxona: xona (boshqaruv), bron, taxta, joylashish, to\'lov, chiqish', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/hb/rooms', headers: bearer(desk), payload: { number: '1', price: 1 } })).statusCode).toBe(403);
    const room = (await app.inject({ method: 'POST', url: '/v1/hb/rooms', headers: bearer(owner), payload: { number: '201', kind: 'Lyuks', price: 700000 } })).json().id;
    const b = await app.inject({ method: 'POST', url: '/v1/hb/bookings', headers: bearer(desk),
      payload: { room_id: room, guest_name: 'John Smith', check_in: today(), check_out: plus(today(), 2) } });
    expect(b.statusCode, b.body).toBe(201);
    expect(b.json().total).toBe(1400000);
    const board = (await app.inject({ method: 'GET', url: `/v1/hb/board?from=${today()}&days=7`, headers: bearer(desk) })).json();
    expect(board[0]).toMatchObject({ room_id: room, guest_name: 'John Smith', paid: 0 });
    await app.inject({ method: 'POST', url: `/v1/hb/bookings/${b.json().id}/status`, headers: bearer(desk), payload: { status: 'checked_in' } });
    const pay = () => app.inject({ method: 'POST', url: `/v1/hb/bookings/${b.json().id}/payments`, headers: idem(desk, `s23-hb-${run}`), payload: { amount: 1400000, payment_type: 'karta' } });
    expect((await pay()).json().debt).toBe(0);
    expect((await pay()).json().replayed).toBe(true);
    const out = await app.inject({ method: 'POST', url: `/v1/hb/bookings/${b.json().id}/status`, headers: bearer(desk), payload: { status: 'checked_out' } });
    expect(out.statusCode, out.body).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/v1/hb/rooms/${room}`, headers: bearer(desk), payload: { state: 'clean' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/v1/hb/rooms/${room}`, headers: bearer(desk), payload: { price: 1 } })).statusCode).toBe(403);
  });

  it('klinika: navbat (qabul), shifokor yozuvi, maxfiylik', async () => {
    const sv = (await app.inject({ method: 'POST', url: '/v1/cl/services', headers: bearer(owner), payload: { name: 'Stomatolog ko\'rigi', price: 200000, duration_min: 30 } })).json().id;
    const pt = (await app.inject({ method: 'POST', url: '/v1/cl/patients', headers: bearer(desk), payload: { name: 'Sevara', phone: '+998935551122', gender: 'f' } })).json().id;
    expect((await app.inject({ method: 'POST', url: '/v1/cl/patients', headers: bearer(doc), payload: { name: 'X' } })).statusCode).toBe(403);
    const start = new Date(Date.now() + 2 * 3600000).toISOString();
    const ap = await app.inject({ method: 'POST', url: '/v1/cl/appointments', headers: bearer(desk), payload: { patient_id: pt, doctor_id: docId, service_id: sv, start_at: start } });
    expect(ap.statusCode, ap.body).toBe(201);
    const id = ap.json().id;
    // Qabul tibbiy yozuv qila olmaydi, boshqa shifokor ham
    expect((await app.inject({ method: 'POST', url: `/v1/cl/appointments/${id}/status`, headers: bearer(desk), payload: { status: 'done', diagnosis: 'X' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/cl/appointments/${id}/status`, headers: bearer(doc2), payload: { status: 'done' } })).statusCode).toBe(403);
    await app.inject({ method: 'POST', url: `/v1/cl/appointments/${id}/status`, headers: bearer(desk), payload: { status: 'arrived' } });
    const done = await app.inject({ method: 'POST', url: `/v1/cl/appointments/${id}/status`, headers: bearer(doc), payload: { status: 'done', complaint: 'Tish og\'rig\'i', diagnosis: 'Karies 36', prescription: 'Plomba' } });
    expect(done.statusCode, done.body).toBe(200);
    const mine = (await app.inject({ method: 'GET', url: `/v1/cl/appointments?day=${new Date(start).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' })}`, headers: bearer(doc2) })).json();
    expect(mine).toEqual([]);   // boshqa shifokor bu qabulni ko'rmaydi
    const hDoc = (await app.inject({ method: 'GET', url: `/v1/cl/patients/${pt}`, headers: bearer(doc) })).json();
    expect(hDoc.visits[0]).toMatchObject({ diagnosis: 'Karies 36', status: 'done' });
    const hDesk = (await app.inject({ method: 'GET', url: `/v1/cl/patients/${pt}`, headers: bearer(desk) })).json();
    expect(hDesk.visits[0].diagnosis).toBeNull();   // qabul tashxisni ko'rmaydi
    const pay = await app.inject({ method: 'POST', url: `/v1/cl/appointments/${id}/payments`, headers: idem(desk, `s23-cl-${run}`), payload: { payment_type: 'naqd' } });
    expect(pay.json()).toMatchObject({ paid: 200000, debt: 0 });
  });

  it('ijara: obyekt, ijarachi, shartnoma, hisob, to\'lov, qarz', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/rt/units', headers: bearer(desk) })).statusCode).toBe(403);
    const u = (await app.inject({ method: 'POST', url: '/v1/rt/units', headers: bearer(owner), payload: { name: 'B-5', kind: 'ofis', area: 40, rent: 5000000 } })).json().id;
    const rn = (await app.inject({ method: 'POST', url: '/v1/rt/renters', headers: bearer(owner), payload: { name: '"IT Soft" MChJ', inn: '305556667' } })).json().id;
    const l = await app.inject({ method: 'POST', url: '/v1/rt/leases', headers: bearer(owner), payload: { unit_id: u, renter_id: rn, start_on: today(), rent: 5000000, due_day: 10 } });
    expect(l.statusCode, l.body).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/v1/rt/generate', headers: bearer(owner), payload: { month: today().slice(0, 8) + '01' } })).json().charges).toBe(1);
    const p = await app.inject({ method: 'POST', url: `/v1/rt/leases/${l.json().id}/payments`, headers: idem(owner, `s23-rt-${run}`), payload: { amount: 3000000, payment_type: 'otkazma' } });
    expect(p.json().balance).toMatchObject({ charged: 5000000, paid: 3000000, debt: 2000000 });
    const st = (await app.inject({ method: 'GET', url: '/v1/rt/stats', headers: bearer(owner) })).json();
    expect(st).toMatchObject({ units: 1, occupied: 1, monthly: 5000000, debt: 2000000 });
    const units = (await app.inject({ method: 'GET', url: '/v1/rt/units', headers: bearer(owner) })).json();
    expect(units[0]).toMatchObject({ name: 'B-5', renter: '"IT Soft" MChJ' });
  });
});
