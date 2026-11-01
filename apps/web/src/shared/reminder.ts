// Qarz eslatmasi (056): shablondan matn va kassir telefonida ochiladigan havolalar (SMS, Telegram, WhatsApp).
// Shablon so'zlari: {ism} {qarz} {muddat} {dokon} {havola} {karta} {telefon}. Bo'sh qiymatli so'z o'rniga hech narsa yozilmaydi.

export const DEFAULT_TEMPLATE =
  "Assalomu alaykum, {ism}! {dokon}: qarzingiz {qarz}{muddat}. Batafsil: {havola}{karta}{telefon}";

export interface ReminderVars { name: string; balance: number; due: string | null; shop: string; link: string; card?: string; phone?: string }

const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU').replace(/[  ,]/g, ' ')} so'm`;
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('.');

export function fillTemplate(tpl: string | undefined, v: ReminderVars): string {
  const map: Record<string, string> = {
    ism: v.name, qarz: money(v.balance), dokon: v.shop, havola: v.link,
    muddat: v.due ? ` (to'lov muddati: ${dmy(v.due)})` : '',
    karta: v.card ? `\nKarta: ${v.card}` : '',
    telefon: v.phone ? `\nTel: ${v.phone}` : '',
  };
  return (tpl?.trim() || DEFAULT_TEMPLATE).replace(/\{(ism|qarz|muddat|dokon|havola|karta|telefon)\}/g, (_, k: string) => map[k] ?? '');
}

// +998 90 123 45 67 → 998901234567 (faqat to'liq O'zbekiston raqami)
export const digits = (phone: string | null | undefined) => {
  const d = (phone ?? '').replace(/\D/g, '');
  return /^998\d{9}$/.test(d) ? d : null;
};

export function smsHref(phone: string | null, text: string): string {
  const d = digits(phone);
  return `sms:${d ? `+${d}` : ''}?body=${encodeURIComponent(text)}`;
}
export function whatsappHref(phone: string | null, text: string): string {
  const d = digits(phone);
  return `https://wa.me/${d ?? ''}?text=${encodeURIComponent(text)}`;
}
// Telegram'da raqam bo'yicha yozib bo'lmaydi — "ulashish" oynasi, kontaktni kassir tanlaydi
export function telegramHref(link: string, text: string): string {
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text.replace(link, '').trim())}`;
}

// Oxirgi eslatma: "bugun", "kecha", "5 kun oldin"
export function agoText(iso: string | null | undefined, now = new Date()): string | null {
  if (!iso) return null;
  const a = new Date(iso); const day = (d: Date) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000);
  const n = day(now) - day(a);
  return n <= 0 ? 'bugun' : n === 1 ? 'kecha' : `${n} kun oldin`;
}
