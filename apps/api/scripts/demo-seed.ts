// Namunaviy "demo" do'konini yaratadi (sinab ko'rish uchun). Migratsiyalardan keyin ishlatiladi:
//   DATABASE_OWNER_URL=... pnpm --filter @biznes/api demo-seed
// Kirish: do'kon kodi "demo"; egasi +998900000001 / 1111, kassir +998900000002 / 2222,
// xodim +998900000003 / 3333, CRM menejer +998900000004 / 4444.
// Kafe: kod "kafe"; egasi +998900000011 / 1111, ofitsiant +998900000012 / 2222, oshpaz +998900000013 / 3333.
// Salon: kod "salon"; egasi +998900000021 / 1111, ustalar +998900000022 / 2222, +998900000023 / 3333.
// Ulgurji: kod "ulgurji"; egasi +998900000031 / 1111, agent +998900000032 / 2222, omborchi +998900000033 / 3333.
// Dorixona: kod "dorixona"; egasi +998900000041 / 1111, farmatsevt +998900000042 / 2222.
// Nonvoyxona: kod "nonvoyxona"; egasi +998900000051 / 1111, sotuvchi +998900000052 / 2222.
// O'quv markazi: kod "oquv"; egasi +998900000061 / 1111, o'qituvchilar +998900000062 / 2222, +998900000063 / 3333, administrator +998900000064 / 2222.
// Qurilish: kod "qurilish"; egasi +998900000071 / 1111, prorablar +998900000072 / 2222, +998900000073 / 3333.
// Buxgalteriya firmasi: kod "buxgalteriya"; egasi +998900000081 / 1111, buxgalterlar +998900000082 / 2222, +998900000083 / 3333.
// Moliya-buxgalteriya: demo do'konda yoqilgan; hisobchi +998900000005 / 2222.
// Sport zali: kod "fitnes"; egasi +998900000091 / 1111, qabul +998900000092 / 2222.
// Mehmonxona: kod "mehmonxona" (+998900000101 / 1111); klinika: kod "klinika" (+998900000111 / 1111, shifokor +998900000113 / 3333); ijara: kod "ijara" (+998900000121 / 1111).
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPin } from '../src/lib/pin.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL kerak');
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../db/demo');
// Do'kon (seed.sql), kafe (seed_cafe.sql, restoran) va salon (seed_salon.sql, xizmat ko'rsatish)
const sqls = await Promise.all(['seed.sql', 'seed_cafe.sql', 'seed_salon.sql', 'seed_wholesale.sql', 'seed_pharmacy.sql', 'seed_production.sql', 'seed_education.sql', 'seed_projects.sql', 'seed_bookkeeping.sql', 'seed_accounting.sql', 'seed_promotions.sql', 'seed_purchase_orders.sql', 'seed_erp_extras.sql', 'seed_fitness.sql', 'seed_hcr.sql', 'seed_dwf.sql', 'seed_etm.sql', 'seed_ipf.sql', 'seed_chl.sql', 'seed_variants.sql', 'seed_docs.sql', 'seed_reminders.sql', 'seed_cpk.sql', 'seed_aaw.sql'].map((f) => readFile(join(dir, f), 'utf8')));

const client = new pg.Client({ connectionString: url });
await client.connect();
client.on('notice', (n) => console.log(n.message));
try {
  const [o, c, s, m] = await Promise.all(['1111', '2222', '3333', '4444'].map(hashPin));
  await client.query(`SELECT set_config('demo.h_owner', $1, false), set_config('demo.h_cashier', $2, false),
                             set_config('demo.h_staff', $3, false), set_config('demo.h_manager', $4, false)`, [o, c, s, m]);
  for (const sql of sqls) await client.query(sql);
} finally {
  await client.end();
}
