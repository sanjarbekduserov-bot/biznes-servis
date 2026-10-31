import { describe, expect, it } from 'vitest';
import { promoCalc, type Promotion } from '@biznes/schemas';

// Kassadagi aksiya hisobi — bazadagi promo_calc bilan bir xil bo'lishi kerak (db/tests/26_promotions.sql bilan bir xil holatlar)
const base: Omit<Promotion, 'id' | 'name' | 'kind'> = {
  percent: null, buy_qty: null, free_qty: null, min_total: null, product_ids: [], category: '', starts_on: null, ends_on: null, active: true,
};
const promos: Promotion[] = [
  { ...base, id: 'a', name: 'Cola 2+1', kind: 'bundle', buy_qty: 2, free_qty: 1, product_ids: ['cola'] },
  { ...base, id: 'b', name: 'Non −10%', kind: 'percent', percent: 10, category: 'Non' },
  { ...base, id: 'c', name: '50 000 dan −5%', kind: 'threshold', percent: 5, min_total: 50000 },
  { ...base, id: 'd', name: 'Eski', kind: 'percent', percent: 90, ends_on: '2026-01-01' },
  { ...base, id: 'e', name: "O'chiq", kind: 'percent', percent: 80, active: false },
];
const cart = (cola: number, bread: number) => [
  { product_id: 'cola', qty: cola, price: 10000, category: 'Ichimlik' },
  { product_id: 'bread', qty: bread, price: 4000, category: 'Non' },
];

describe('promoCalc', () => {
  it("qatorga eng foydalisi, chek summasi yetmasa — threshold yo'q", () => {
    const r = promoCalc(cart(3, 5), promos, '2026-10-31');
    expect(r.discount).toBe(12000);
    expect(r.lines.map((l) => [l.name, l.discount])).toEqual([['Cola 2+1', 10000], ['Non −10%', 2000]]);
    expect(r.threshold).toBeNull();
  });
  it('qolgan summa yetsa — chekdan foiz', () => {
    const r = promoCalc(cart(6, 10), promos, '2026-10-31');
    expect(r.threshold).toEqual({ promo_id: 'c', name: '50 000 dan −5%', discount: 3800 });
    expect(r.discount).toBe(20000 + 4000 + 3800);
  });
  it("2 ta cola — bepul yo'q; muddati o'tgan va o'chiq aksiya ishlamaydi", () => {
    expect(promoCalc(cart(2, 0), promos, '2026-10-31').discount).toBe(0);
    expect(promoCalc(cart(2, 0), promos, '2025-12-31').discount).toBe(18000);   // eski aksiya o'sha kuni hali amalda (90%)
  });
});
