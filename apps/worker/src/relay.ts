import type pg from 'pg';
import type { Queue } from 'bullmq';

// Outbox → navbat (TZ 9.6, 3-qoida). Bir nechta worker nusxasi bir vaqtda ishlashi mumkin:
// FOR UPDATE SKIP LOCKED har bir hodisani faqat bitta nusxaga beradi.
// jobId = outbox ID — navbatga ikki marta tushsa ham BullMQ bitta deb hisoblaydi.
export async function relayOnce(db: pg.Pool, queue: Queue, batch = 500): Promise<number> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; tenant_id: string; topic: string; payload: unknown }>(
      `SELECT id, tenant_id, topic, payload FROM outbox
       WHERE processed_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [batch],
    );
    if (rows.length === 0) {
      await client.query('COMMIT');
      return 0;
    }
    await queue.addBulk(rows.map((r) => ({
      name: r.topic,
      data: { outbox_id: r.id, tenant_id: r.tenant_id, payload: r.payload },
      opts: {
        jobId: `outbox-${r.id}`,
        attempts: 8,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    })));
    await client.query('UPDATE outbox SET processed_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
    await client.query('COMMIT');
    return rows.length;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
