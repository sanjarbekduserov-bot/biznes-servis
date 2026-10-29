import pg from 'pg';
import { Redis } from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { relayOnce } from './relay.js';
import { handle, type EventJob } from './handlers.js';
import { TelegramClient } from './telegram.js';
import { runTelegramSchedule } from './scheduler.js';
import { SheetsClient, runSheetsSync } from './sheets.js';
import { runBillingDaily } from './billing.js';

const DATABASE_URL = process.env.DATABASE_WORKER_URL;
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
if (!DATABASE_URL) throw new Error('DATABASE_WORKER_URL kerak');

const db = new pg.Pool({ connectionString: DATABASE_URL, max: 5, application_name: 'biznes-worker' });
const connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const QUEUE = 'events';
const queue = new Queue(QUEUE, { connection });
const tg = new TelegramClient(process.env.TELEGRAM_BOT_TOKEN ?? '');
const APP_URL = process.env.APP_URL ?? 'http://localhost:5173';

// Rejalashtiruvchi: bitta takrorlanuvchi vazifa (bir nechta worker nusxasida ham bir marta ishlaydi).
const SCHED = 'schedule';
const schedQueue = new Queue(SCHED, { connection });
const sheets = new SheetsClient(process.env.GOOGLE_SA_JSON ?? '');
await schedQueue.upsertJobScheduler('telegram-every-5-min', { every: 5 * 60 * 1000 }, { name: 'telegram' });
// Sheets nusxasi: har 2 daqiqada navbatdagi fayllar (TZ 3.2)
await schedQueue.upsertJobScheduler('sheets-every-2-min', { every: 2 * 60 * 1000 }, { name: 'sheets' });
// Obuna: har soatda muddati o'tganlar va ogohlantirishlar (kuniga bir marta yuboriladi)
await schedQueue.upsertJobScheduler('billing-hourly', { every: 60 * 60 * 1000 }, { name: 'billing' });
const scheduler = new Worker(SCHED, async (job) => {
  if (job.name === 'sheets') return runSheetsSync(db, sheets);
  if (job.name === 'billing') return runBillingDaily(db, tg, APP_URL);
  return runTelegramSchedule(db, tg, APP_URL);
}, { connection, concurrency: 1 });
scheduler.on('failed', (_job, err) => console.error('rejalashtiruvchi xatosi:', err.message));

const worker = new Worker<EventJob>(QUEUE, async (job) => handle(db, job.name, job.data, tg), {
  connection,
  concurrency: 20,
});
worker.on('failed', (job, err) => console.error(`hodisa xatosi ${job?.name} #${job?.id}:`, err.message));

let stopping = false;
async function relayLoop() {
  while (!stopping) {
    try {
      const n = await relayOnce(db, queue);
      if (n === 0) await new Promise((r) => setTimeout(r, 500));
    } catch (e) {
      console.error('outbox relay xatosi', e);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
void relayLoop();
console.log('worker ishga tushdi');

async function shutdown() {
  stopping = true;
  await worker.close();
  await scheduler.close();
  await schedQueue.close();
  await queue.close();
  await db.end();
  connection.disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
