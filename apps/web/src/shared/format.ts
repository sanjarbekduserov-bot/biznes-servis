// Pul: "1 250 000 so'm"; qisqa: "1,25 mln" (TZ 1.0, 5.2).
const nf = new Intl.NumberFormat('uz-UZ', { maximumFractionDigits: 0 });
export const som = (n: number) => `${nf.format(Math.round(n)).replace(/,/g, ' ')} so'm`;
export function somShort(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace('.', ',').replace(/,?0+$/, '')} mln`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1000)} ming`;
  return String(n);
}
// Telefon: "+998901234567" → "+998 90 123 45 67" (boshqa ko'rinishdagi raqam o'zgarishsiz qoladi)
export const phoneFmt = (p: string | null | undefined) =>
  !p ? '—' : /^\+998\d{9}$/.test(p) ? p.replace(/^(\+998)(\d{2})(\d{3})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5') : p;
// Kun: "2026-10-23" → "23-okt" (grafik o'qlari uchun)
const MON = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
export const dayShort = (d: string) => `${Number(d.slice(8, 10))}-${MON[Number(d.slice(5, 7)) - 1] ?? ''}`;
export const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, ''));
