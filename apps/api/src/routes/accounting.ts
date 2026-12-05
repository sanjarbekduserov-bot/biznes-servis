import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AccAccountSave, AccEntryPost, FaDispose, FaSave, IsoDate, Uuid } from '@biznes/schemas';
import { callFn, withTenant, type Tx } from '../lib/db.js';
import { ctxOf, idemKey } from '../lib/ctx.js';
import { AppError } from '../lib/errors.js';

// Moliya-buxgalteriya (023): hisoblar rejasi, jurnal (qo'lda + amallardan avtomatik), oborot-saldo, balans, foyda-zarar.
interface TurnRow { code: string; name: string; kind: 'A' | 'P' | 'AP'; opening: number; turn_dt: number; turn_ct: number; closing: number }
interface Line { code: string; name: string; amount: number }

const SOURCES: Record<string, string> = {
  sotuv: 'Sotuv', tannarx: 'Sotilgan tovar tannarxi', mijoz_tolovi: "Mijozdan to'lov", kirim: 'Tovar kirimi',
  taminotchi_tolovi: "Ta'minotchiga to'lov", xarajat: 'Xarajatlar', oylik: 'Oylik maosh', oquv_tolovi: "O'quv to'lovlari",
  loyiha_tolovi: "Loyiha to'lovlari", loyiha_xarajati: 'Loyiha xarajatlari', abonent_tolovi: "Abonent to'lovlari",
  boshlangich: "Boshlang'ich qoldiq (ombor)", ombor_tuzatish: 'Ombor tuzatishi',
  ishlab_chiqarish: 'Xom ashyo ishlab chiqarishga', ishlab_chiqarish_xarajati: "Qo'shimcha xarajat tannarxga",
  ishlab_chiqarish_mahsulot: 'Tayyor mahsulot omborga',
  asosiy_vosita: 'Asosiy vosita olindi', eskirish: 'Asosiy vositalar eskirishi', vosita_chiqarish: 'Asosiy vosita chiqarildi',
  vosita_sotuvi: 'Asosiy vosita sotuvi',
};

// Foyda-zarar: 9xxx hisoblar ikki xonasi bo'yicha (BHMS 21: 90 daromad, 91 tannarx, 93 boshqa daromad, 94 davr xarajatlari,
// 95 moliyaviy daromad, 96 moliyaviy xarajat, 98 foyda solig'i)
export function profitAndLoss(rows: TurnRow[]) {
  const pick = (prefix: string, credit: boolean): Line[] => rows.filter((r) => r.code.startsWith(prefix))
    .map((r) => ({ code: r.code, name: r.name, amount: credit ? r.turn_ct - r.turn_dt : r.turn_dt - r.turn_ct })).filter((l) => l.amount !== 0);
  const sum = (ls: Line[]) => ls.reduce((s, l) => s + l.amount, 0);
  const revenue = pick('90', true), cost = pick('91', false), otherIncome = pick('93', true), expenses = pick('94', false);
  const finIncome = pick('95', true), finExpense = pick('96', false), tax = pick('98', false);
  const gross = sum(revenue) - sum(cost);
  const operating = gross + sum(otherIncome) - sum(expenses);
  const beforeTax = operating + sum(finIncome) - sum(finExpense);
  return { revenue, cost, gross, other_income: otherIncome, expenses, operating, fin_income: finIncome, fin_expense: finExpense,
    before_tax: beforeTax, tax, net: beforeTax - sum(tax) };
}

// Balans: 0–5 — aktiv (qoldiq debet), 6–8 — passiv (qoldiq kredit); aktiv-passiv hisobning teskari qoldig'i narigi tomonga o'tadi.
// 9xxx hali yopilmagan — ularning natijasi "Hisobot davri foydasi" sifatida o'z mablag'lariga qo'shiladi.
export function balanceSheet(rows: TurnRow[]) {
  const assetsLong: Line[] = [], assetsCur: Line[] = [], equity: Line[] = [], liab: Line[] = [];
  let profit = 0;
  for (const r of rows) {
    if (r.closing === 0) continue;
    const c = r.code[0]!;
    if (c === '9') { profit -= r.closing; continue; }
    const assetSide = c <= '5' ? !(r.kind === 'AP' && r.closing < 0) : r.kind === 'AP' && r.closing > 0;
    const line = { code: r.code, name: r.name, amount: assetSide ? r.closing : -r.closing };
    if (assetSide) (c === '0' ? assetsLong : assetsCur).push(line);
    else (c === '8' ? equity : liab).push(line);
  }
  if (profit !== 0) equity.push({ code: '', name: 'Hisobot davri foydasi (zarari)', amount: profit });
  const sum = (ls: Line[]) => ls.reduce((s, l) => s + l.amount, 0);
  return { assets_long: assetsLong, assets_current: assetsCur, assets: sum(assetsLong) + sum(assetsCur),
    equity, liabilities: liab, passive: sum(equity) + sum(liab) };
}

export async function accountingRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const { db } = app.deps;
  const read = app.needsModule('accounting', 'accounting.read');
  const write = app.needsModule('accounting', 'accounting.write');
  const Period = z.object({ from: IsoDate, to: IsoDate }).refine((p) => p.from <= p.to, { message: "Davr noto'g'ri" });
  const turnover = async (tx: Tx, from: string, to: string) =>
    (await tx.query<TurnRow>('SELECT * FROM acc_turnover($1, $2)', [from, to])).rows;

  r.get('/acc/accounts', { preHandler: read }, async (req) => withTenant(db, ctxOf(req), async (tx) => (await tx.query(
    `SELECT a.code, a.name, a.kind, a.archived, a.std, coalesce(t.closing, 0) AS balance
     FROM acc_all_accounts a LEFT JOIN acc_turnover(local_day(now(), (SELECT timezone FROM tenants)), local_day(now(), (SELECT timezone FROM tenants))) t ON t.code = a.code
     ORDER BY a.code`)).rows));
  r.post('/acc/accounts', { preHandler: write, schema: { body: AccAccountSave.extend({ name: z.string().trim().min(1).max(120), kind: z.enum(['A', 'P', 'AP']) }) } },
    async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'acc_account_save', req.body))));
  r.patch('/acc/accounts/:code', { preHandler: write, schema: { params: z.object({ code: z.string().regex(/^\d{4}$/) }), body: AccAccountSave.omit({ code: true }) } },
    async (req) => withTenant(db, ctxOf(req), async (tx) => {
      if (!(await tx.query('SELECT 1 FROM acc_accounts WHERE code = $1', [req.params.code])).rowCount) throw new AppError(404, 'account_not_found');
      return callFn(tx, 'acc_account_save', { ...req.body, code: req.params.code });
    }));

  // Jurnal: qo'lda yozuvlar to'liq, avtomatik provodkalar — kun, manba va hisoblar juftligi bo'yicha yig'ilgan
  r.get('/acc/journal', { preHandler: read, schema: { querystring: Period } }, async (req) => withTenant(db, ctxOf(req), async (tx) => {
    const { from, to } = req.query;
    const entries = (await tx.query(
      `SELECT e.id, e.number, e.day, e.memo, e.reversal_of, e.reversed_by, e.created_at, u.name AS created_by_name,
              (SELECT jsonb_agg(jsonb_build_object('dt', l.dt, 'ct', l.ct, 'amount', l.amount, 'note', l.note) ORDER BY l.line_no)
               FROM acc_lines l WHERE l.entry_id = e.id) AS lines
       FROM acc_entries e JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.created_by
       WHERE e.day BETWEEN $1 AND $2 ORDER BY e.day DESC, e.number DESC LIMIT 300`, [from, to])).rows;
    const auto = (await tx.query(
      `SELECT day, source, dt, ct, sum(amount)::bigint AS amount, count(*)::int AS count
       FROM acc_auto_lines WHERE day BETWEEN $1 AND $2 GROUP BY day, source, dt, ct ORDER BY day DESC, source, dt, ct LIMIT 2000`, [from, to])).rows;
    return { entries, auto: auto.map((a) => ({ ...a, label: SOURCES[a.source] ?? a.source })), locked_until: (await tx.query('SELECT acc_locked_until() AS d')).rows[0].d };
  }));

  r.post('/acc/entries', { preHandler: write, schema: { body: AccEntryPost } }, async (req, reply) => {
    const key = idemKey(req);
    return reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'acc_post', { ...req.body, idempotency_key: key })));
  });
  r.post('/acc/entries/:id/reverse', { preHandler: write, schema: { params: z.object({ id: Uuid }), body: z.object({ day: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query('SELECT acc_reverse($1, $2) AS r', [req.params.id, req.body.day])).rows[0].r));

  // Davrni yopish. Avvalgi sanaga qaytarish yoki ochish — faqat egasi
  r.post('/acc/lock', { preHandler: write, schema: { body: z.object({ until: IsoDate.nullable() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const cur = (await tx.query('SELECT acc_locked_until() AS d')).rows[0].d as string | null;
      const back = cur && (req.body.until === null || req.body.until < cur);
      if (back && !(req.auth!.perms as string[]).includes('tenant.manage')) throw new AppError(403, 'forbidden', undefined, { need: ['tenant.manage'] });
      return (await tx.query('SELECT acc_lock($1) AS r', [req.body.until])).rows[0].r;
    }));

  r.get('/acc/turnover', { preHandler: read, schema: { querystring: Period } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => turnover(tx, req.query.from, req.query.to)));
  r.get('/acc/pnl', { preHandler: read, schema: { querystring: Period } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => profitAndLoss(await turnover(tx, req.query.from, req.query.to))));
  r.get('/acc/balance', { preHandler: read, schema: { querystring: z.object({ on: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => balanceSheet(await turnover(tx, req.query.on, req.query.on))));

  // Hisob kartochkasi: boshlang'ich qoldiq, har bir provodka (qarama-qarshi hisob bilan), oxirgi qoldiq
  r.get('/acc/card', { preHandler: read, schema: { querystring: z.object({ code: z.string().regex(/^\d{4}$/), from: IsoDate, to: IsoDate }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const { code, from, to } = req.query;
      const acc = (await tx.query('SELECT code, name, kind FROM acc_all_accounts WHERE code = $1', [code])).rows[0];
      if (!acc) throw new AppError(404, 'account_not_found');
      const opening = Number((await tx.query(
        `SELECT coalesce(sum(CASE WHEN dt = $1 THEN amount ELSE -amount END), 0) AS s FROM acc_lines_all('1900-01-01', ($2::date - 1)) WHERE dt = $1 OR ct = $1`,
        [code, from])).rows[0].s);
      const lines = (await tx.query(
        `SELECT l.day, l.source, CASE WHEN l.source = 'qolda' THEN l.ref_id END AS entry_id, e.number, e.memo,
                CASE WHEN l.dt = $1 THEN l.ct ELSE l.dt END AS corr, sum(CASE WHEN l.dt = $1 THEN l.amount ELSE 0 END)::bigint AS debit,
                sum(CASE WHEN l.ct = $1 THEN l.amount ELSE 0 END)::bigint AS credit, count(*)::int AS count
         FROM acc_lines_all($2, $3) l LEFT JOIN acc_entries e ON l.source = 'qolda' AND e.id = l.ref_id
         WHERE l.dt = $1 OR l.ct = $1
         GROUP BY l.day, l.source, CASE WHEN l.source = 'qolda' THEN l.ref_id END, e.number, e.memo, CASE WHEN l.dt = $1 THEN l.ct ELSE l.dt END
         ORDER BY l.day, e.number NULLS FIRST, l.source LIMIT 2000`, [code, from, to])).rows
        .map((x) => ({ ...x, label: x.source === 'qolda' ? `№${x.number}: ${x.memo}` : SOURCES[x.source] ?? x.source }));
      const debit = lines.reduce((s, l) => s + Number(l.debit), 0);
      const credit = lines.reduce((s, l) => s + Number(l.credit), 0);
      return { account: acc, opening, lines, debit, credit, closing: opening + debit - credit };
    }));

  // Asosiy vositalar (029): ro'yxat (bugungi to'plangan eskirish, qoldiq qiymat), jadval, qo'shish, chiqarish
  const FA_COLS = `f.id, f.number, f.name, f.category, f.inv_no, f.cost, f.salvage, f.acquired_on, f.useful_months, f.pay_method, f.location,
    f.employee_id, e.name AS employee_name, f.note, f.status, f.disposed_on, f.dispose_kind, f.sale_price, f.sale_method,
    fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, coalesce(f.disposed_on, local_day(now(), tn.timezone))) AS accumulated,
    round((f.cost - f.salvage)::numeric / f.useful_months)::bigint AS monthly`;
  const FA_FROM = `FROM fa_assets f JOIN tenants tn ON tn.id = f.tenant_id LEFT JOIN employees e ON e.tenant_id = f.tenant_id AND e.id = f.employee_id`;
  r.get('/acc/assets', { preHandler: read, schema: { querystring: z.object({ disposed: z.enum(['1']).optional() }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => (await tx.query(
      `SELECT ${FA_COLS} ${FA_FROM} WHERE (f.status = 'disposed') = $1 ORDER BY f.category, f.number LIMIT 500`, [req.query.disposed === '1'])).rows
      .map((a) => ({ ...a, book_value: a.cost - a.accumulated }))));
  r.get('/acc/assets/:id', { preHandler: read, schema: { params: z.object({ id: Uuid }) } }, async (req) =>
    withTenant(db, ctxOf(req), async (tx) => {
      const a = (await tx.query(`SELECT ${FA_COLS} ${FA_FROM} WHERE f.id = $1`, [req.params.id])).rows[0];
      if (!a) throw new AppError(404, 'asset_not_found');
      const schedule = (await tx.query(
        `SELECT s.k, s.day, s.amount, s.day <= coalesce($1::date, local_day(now(), (SELECT timezone FROM tenants))) AS posted
         FROM fa_schedule($2, $3, $4, $5, '9999-12-31') s ORDER BY s.k`, [a.disposed_on, a.cost, a.salvage, a.acquired_on, a.useful_months])).rows;
      return { ...a, book_value: a.cost - a.accumulated, schedule };
    }));
  r.post('/acc/assets', { preHandler: write, schema: { body: FaSave.required({ name: true, category: true, cost: true, acquired_on: true, useful_months: true, pay_method: true }) } },
    async (req, reply) => reply.status(201).send(await withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fa_save', req.body))));
  r.patch('/acc/assets/:id', { preHandler: write, schema: { params: z.object({ id: Uuid }), body: FaSave } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fa_save', { ...req.body, id: req.params.id })));
  r.post('/acc/assets/:id/dispose', { preHandler: write, schema: { params: z.object({ id: Uuid }), body: FaDispose } }, async (req) =>
    withTenant(db, ctxOf(req), (tx) => callFn(tx, 'fa_dispose', { ...req.body, id: req.params.id })));
}
