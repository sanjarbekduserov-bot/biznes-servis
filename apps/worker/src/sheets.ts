import type pg from 'pg';
import { JWT } from 'google-auth-library';

// Google Sheets nusxasi (TZ 2.0, 3.2): bazadan mijoz fayliga, bir tomonlama.
// Kirish — servis akkaunti (GOOGLE_SA_JSON). Mijoz o'z faylini shu akkaunt email'iga "Muharrir" sifatida ulashadi.
// Har yangilash: kerakli varaqlar yaratiladi, eski qiymatlar tozalanadi, yangilari RAW rejimda yoziladi
// (RAW — matn formula sifatida bajarilmaydi). Kvota: loyiha bo'yicha daqiqasiga 300 so'rov —
// bir aylanishda cheklangan miqdordagi fayl olinadi.

const API = 'https://sheets.googleapis.com/v4/spreadsheets';
const MAX_ROWS = 50_000;          // bitta varaqqa (10 mln katak chegarasidan ancha past)
type Rows = (string | number | null)[][];

export class SheetsClient {
  private jwt: JWT | null = null;
  readonly email: string = '';

  constructor(saJson: string) {
    if (!saJson) return;
    const raw = saJson.trim().startsWith('{') ? saJson : Buffer.from(saJson, 'base64').toString('utf8');
    const key = JSON.parse(raw) as { client_email: string; private_key: string };
    this.email = key.client_email;
    this.jwt = new JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  }

  get enabled() { return this.jwt !== null; }

  private async call<T>(url: string, init: RequestInit = {}): Promise<T> {
    const { token } = await this.jwt!.getAccessToken();
    const res = await fetch(url, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new SheetsError(res.status, body.slice(0, 300));
    }
    return (await res.json()) as T;
  }

  // Varaqlar: {nom: qatorlar}. Mavjud bo'lmaganlari qo'shiladi, "_meta" — yangilangan vaqt va versiya.
  async write(spreadsheetId: string, sheets: Record<string, Rows>): Promise<void> {
    const id = encodeURIComponent(spreadsheetId);
    const meta = await this.call<{ sheets: { properties: { title: string; sheetId: number } }[] }>(
      `${API}/${id}?fields=sheets.properties(title,sheetId)`);
    const have = new Set(meta.sheets.map((s) => s.properties.title));
    const all: Record<string, Rows> = {
      ...sheets,
      _meta: [['Yangilangan', new Date().toISOString()], ['Versiya', '1'], ['Manba', "Biznes ilovasi (o'zgartirmang — keyingi yangilashda qayta yoziladi)"]],
    };
    const missing = Object.keys(all).filter((t) => !have.has(t));
    if (missing.length) {
      await this.call(`${API}/${id}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }),
      });
    }
    const names = Object.keys(all);
    await this.call(`${API}/${id}/values:batchClear`, {
      method: 'POST', body: JSON.stringify({ ranges: names.map((n) => `'${n.replace(/'/g, "''")}'`) }),
    });
    await this.call(`${API}/${id}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: names.map((n) => ({ range: `'${n.replace(/'/g, "''")}'!A1`, values: all[n]!.slice(0, MAX_ROWS) })),
      }),
    });
  }
}

export class SheetsError extends Error {
  constructor(public status: number, body: string) { super(`Sheets ${status}: ${body}`); }
}

// Foydalanuvchiga tushunarli xato matni (Sozlamalarda ko'rsatiladi)
export function friendlyError(e: unknown): string {
  if (e instanceof SheetsError) {
    if (e.status === 403) return "Faylga ruxsat yo'q: faylni servis akkauntiga \"Muharrir\" sifatida ulashing";
    if (e.status === 404) return 'Fayl topilmadi: havolani tekshiring';
    if (e.status === 429) return 'Google limiti: keyinroq avtomatik qayta uriniladi';
    return `Google xatosi (${e.status})`;
  }
  return 'Ulanish xatosi: keyinroq qayta uriniladi';
}

// Bir aylanish: navbatdagi fayllarni oladi va yangilaydi. Har fayl ~3–4 so'rov.
export async function runSheetsSync(db: pg.Pool, client: SheetsClient, limit = 15, log = console): Promise<number> {
  if (!client.enabled) return 0;
  const { rows } = await db.query<{ tenant_id: string; module: string; spreadsheet_id: string }>(
    'SELECT tenant_id, module, spreadsheet_id FROM sheets_claim($1)', [limit]);
  for (const r of rows) {
    const started = new Date();
    try {
      const data = (await db.query('SELECT sheets_rows($1, $2) AS r', [r.tenant_id, r.module])).rows[0].r as Record<string, Rows>;
      await client.write(r.spreadsheet_id, data);
      await db.query('SELECT sheets_done($1, $2, $3, NULL)', [r.tenant_id, r.module, started]);
    } catch (e) {
      log.error(`sheets ${r.tenant_id}/${r.module}:`, (e as Error).message);
      await db.query('SELECT sheets_done($1, $2, $3, $4)', [r.tenant_id, r.module, started, friendlyError(e)]);
      if (e instanceof SheetsError && e.status === 429) break;   // kvota tugadi — bu aylanishni to'xtatamiz
    }
  }
  return rows.length;
}
