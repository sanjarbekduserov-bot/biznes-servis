import pg from 'pg';
import { fromDb } from './errors.js';

// numeric (qoldiq, miqdor) va bigint (pul) — JS son sifatida. Pul butun so'mda,
// 2^53 dan katta summa amalda yo'q (9 kvadrillion so'm), shuning uchun xavfsiz.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v); // 'YYYY-MM-DD' satr sifatida qolsin

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(url: string, max: number): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,       // bitta so'rov 10 s dan oshmasin
    application_name: 'biznes-api',
  });
  pool.on('error', (err) => console.error('pg pool xatosi', err));
  return pool;
}

export interface Ctx {
  tenantId: string;
  userId: string;
  /** Ilovada tanlangan filial (X-Branch-Id). Bazada tekshiriladi: begona yoki arxivdagi filial — e'tiborsiz,
   *  filialga biriktirilgan foydalanuvchi uchun — har doim o'z filiali (current_branch()). */
  branchId?: string;
}

// Har biznes so'rovi — bitta tranzaksiya, boshida mijoz konteksti o'rnatiladi.
// RLS shu kontekst bo'yicha boshqa mijozlar qatorini yashiradi (TZ 3.4, 6.1).
export async function withTenant<T>(db: Db, ctx: Ctx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.branch_id', $3, true)",
      [ctx.tenantId, ctx.userId, ctx.branchId ?? ''],
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw fromDb(err);
  } finally {
    client.release();
  }
}

// Bitta jsonb qaytaruvchi baza funksiyasini chaqirish.
export async function callFn<T>(tx: Tx, fn: string, arg: unknown): Promise<T> {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('funksiya nomi xato');
  const { rows } = await tx.query(`SELECT ${fn}($1::jsonb) AS r`, [JSON.stringify(arg)]);
  return rows[0].r as T;
}

// Bitta tranzaksiya ulanishida so'rovlar ketma-ket bo'lishi shart (pg bir ulanishda parallel so'rovni qo'llamaydi).
export async function inSeq<T extends readonly (() => Promise<unknown>)[]>(
  fns: readonly [...T],
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const out: unknown[] = [];
  for (const f of fns) out.push(await f());
  return out as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
}
