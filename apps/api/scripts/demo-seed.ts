// Namunaviy "demo" do'konini yaratadi (sinab ko'rish uchun). Migratsiyalardan keyin ishlatiladi:
//   DATABASE_OWNER_URL=... pnpm --filter @biznes/api demo-seed
// Kirish: do'kon kodi "demo"; egasi +998900000001 / 1111, kassir +998900000002 / 2222,
// xodim +998900000003 / 3333, CRM menejer +998900000004 / 4444.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPin } from '../src/lib/pin.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL kerak');
const sql = await readFile(join(dirname(fileURLToPath(import.meta.url)), '../../../db/demo/seed.sql'), 'utf8');

const client = new pg.Client({ connectionString: url });
await client.connect();
client.on('notice', (n) => console.log(n.message));
try {
  const [o, c, s, m] = await Promise.all(['1111', '2222', '3333', '4444'].map(hashPin));
  await client.query(`SELECT set_config('demo.h_owner', $1, false), set_config('demo.h_cashier', $2, false),
                             set_config('demo.h_staff', $3, false), set_config('demo.h_manager', $4, false)`, [o, c, s, m]);
  await client.query(sql);
} finally {
  await client.end();
}
