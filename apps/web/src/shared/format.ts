// Pul: "1 250 000 so'm"; qisqa: "1,25 mln" (TZ 1.0, 5.2).
const nf = new Intl.NumberFormat('uz-UZ', { maximumFractionDigits: 0 });
export const som = (n: number) => `${nf.format(Math.round(n)).replace(/,/g, ' ')} so'm`;
export function somShort(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace('.', ',').replace(/,?0+$/, '')} mln`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1000)} ming`;
  return String(n);
}
export const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, ''));
