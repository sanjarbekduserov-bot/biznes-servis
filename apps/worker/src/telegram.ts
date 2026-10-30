// apps/api/src/lib/telegram.ts nusxasi — o'zgartirsangiz ikkalasini ham yangilang.
// Telegram Bot API klienti va xabar matnlari (TZ 1.0, 6.6). Token faqat serverda.

export function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
export const som = (n: number) => `${nf.format(Math.round(n)).replace(/ /g, ' ')} so'm`;

const PAY: Record<string, string> = { naqd: 'Naqd', karta: 'Karta', click_payme: 'Click/Payme', nasiya: 'Nasiya' };

export interface DayReport {
  tenant_name: string; day: string; revenue: number; profit: number; sales_count: number;
  by_payment: Record<string, number>; top: { name: string; qty: number; amount: number }[];
}

export function dayReportText(r: DayReport): string {
  const lines = [
    `<b>${esc(r.tenant_name)}</b> — ${esc(r.day)}`,
    `Savdo: <b>${som(r.revenue)}</b>`,
    `Foyda: <b>${som(r.profit)}</b>`,
    `Sotuvlar: ${r.sales_count} ta`,
  ];
  const pays = Object.entries(r.by_payment);
  if (pays.length) lines.push('', ...pays.map(([k, v]) => `${PAY[k] ?? esc(k)}: ${som(v)}`));
  if (r.top.length) lines.push('', '<b>Eng ko\'p sotilgan:</b>', ...r.top.map((t, i) => `${i + 1}. ${esc(t.name)} — ${som(t.amount)}`));
  return lines.join('\n');
}

export interface DebtRow { name: string; phone: string | null; balance: number; days_left: number }
export function debtsText(rows: DebtRow[]): string {
  if (!rows.length) return "Muddati o'tgan yoki yaqinlashgan qarz yo'q.";
  return ['<b>Bizga qarzdorlar</b> (muddati o\'tgan yoki 2 kun qoldi):',
    ...rows.slice(0, 30).map((d) => {
      const when = d.days_left < 0 ? `${-d.days_left} kun o'tdi` : d.days_left === 0 ? 'bugun' : `${d.days_left} kun qoldi`;
      return `• ${esc(d.name)}${d.phone ? ` ${esc(d.phone)}` : ''} — <b>${som(d.balance)}</b>, ${when}`;
    })].join('\n');
}

export interface LowRow { name: string; stock: number; min_stock: number; unit: string }
export function lowStockText(rows: LowRow[]): string {
  if (!rows.length) return 'Kam qolgan tovar yo\'q.';
  return ['<b>Kam qolgan tovarlar:</b>',
    ...rows.slice(0, 30).map((p) => `• ${esc(p.name)} — ${p.stock} ${esc(p.unit)} (min ${p.min_stock})`)].join('\n');
}

// Muddati o'tgan va yaqin tovarlar (014): days_left < 0 — o'tgan
export interface ExpRow { name: string; unit: string; qty: number; expiry_date: string; days_left: number }
export function expiringText(rows: ExpRow[]): string {
  return ['<b>Yaroqlilik muddati:</b>',
    ...rows.slice(0, 30).map((p) => `• ${esc(p.name)} — ${p.qty} ${esc(p.unit)}, ${p.days_left < 0 ? `<b>${-p.days_left} kun o'tgan</b>`
      : p.days_left === 0 ? '<b>bugun tugaydi</b>' : `${p.days_left} kun qoldi`}`)].join('\n');
}

export class TelegramClient {
  constructor(private readonly token: string) {}
  get enabled(): boolean { return this.token.length > 0; }

  async send(chatId: number, text: string, buttonUrl?: string): Promise<void> {
    if (!this.enabled) return;
    const body: Record<string, unknown> = { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
    if (buttonUrl) body.reply_markup = { inline_keyboard: [[{ text: 'Ilovani ochish', url: buttonUrl }]] };
    const res = await fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const err = new Error(`telegram ${res.status}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
  }
}
