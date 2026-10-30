// Tarozida sotiladigan tovar (kg, litr, metr): miqdor kichik birlikda (gramm, ml, sm) kiritiladi,
// summa kiritilsa miqdor avtomatik hisoblanadi va aksincha. Bazada miqdor asosiy birlikda, 3 xonagacha.

export interface SubUnit { label: string; factor: number; chips: number[]; step: number }
export const SUB: Record<string, SubUnit> = {
  kg: { label: 'gramm', factor: 1000, chips: [100, 200, 250, 500, 1000], step: 0.1 },
  litr: { label: 'ml', factor: 1000, chips: [250, 500, 1000, 1500], step: 0.5 },
  metr: { label: 'sm', factor: 100, chips: [50, 100, 150, 200], step: 0.5 },
};

export const isWeighed = (unit: string) => unit in SUB;

// Chip yozuvi: 1000 g → "1 kg", 250 g → "250 g"
export function chipLabel(unit: string, sub: number): string {
  const s = SUB[unit]!;
  const short = { kg: 'g', litr: 'ml', metr: 'sm' }[unit as 'kg' | 'litr' | 'metr'];
  return sub % s.factor === 0 ? `${sub / s.factor} ${unit}` : `${sub} ${short}`;
}

// Savatchadagi yozuv: 0.5 kg → "500 g", 1.25 kg → "1,25 kg"
export function weighedLabel(unit: string, qty: number): string {
  const short = { kg: 'g', litr: 'ml', metr: 'sm' }[unit as 'kg' | 'litr' | 'metr'];
  if (qty < 1) return `${Math.round(qty * SUB[unit]!.factor)} ${short}`;
  return `${String(Math.round(qty * 1000) / 1000).replace('.', ',')} ${unit}`;
}

// Kichik birlikdan asosiy birlikka: 500 g → 0.5 kg (3 xonagacha)
export const fromSub = (unit: string, sub: number) => Math.round((sub / SUB[unit]!.factor) * 1000) / 1000;
export const toSub = (unit: string, qty: number) => Math.round(qty * SUB[unit]!.factor);

// Summadan miqdor: 5000 so'm, 14000 so'm/kg → 0.357 kg. Bazadagi summa round(qty × narx) bo'ladi,
// shuning uchun haqiqiy summa kiritilganidan bir necha so'mga farq qilishi mumkin.
export function qtyFromSum(sum: number, price: number): number {
  if (!(price > 0) || !(sum > 0)) return 0;
  return Math.round((sum / price) * 1000) / 1000;
}
export const sumOf = (qty: number, price: number) => Math.round(qty * price);

// "1,5" / "1 500" / "500g" kabi yozuvni songa
export const parseNum = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.').replace(/[^\d.]/g, ''));
