// Migratsiyalarni ketma-ket qo'llaydi (har biri alohida tranzaksiyada) va schema_migrations'ga yozadi.
// Ishlatish: DATABASE_OWNER_URL=... pnpm --filter @biznes/api migrate
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL kerak');
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../db/migrations');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // Bir vaqtda ikki deploy migratsiya qilmasin
  await client.query('SELECT pg_advisory_lock(727274)');
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
  const files = (await readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(join(dir, f), 'utf8');
    process.stdout.write(`migratsiya ${f} ... `);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [f]);
      await client.query('COMMIT');
      console.log('ok');
    } catch (e) {
      await client.query('ROLLBACK');
      console.log('XATO');
      throw e;
    }
  }
} finally {
  await client.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
  await client.end();
}
