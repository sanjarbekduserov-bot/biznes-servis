import { describe, expect, it } from 'vitest';
import { DEBT_FIELDS, PRODUCT_FIELDS, buildRows, guessMapping, parseTable, toDate, toNumber, toPhone } from './parse';

describe('jadvalni o\'qish', () => {
  it('CSV: nuqta-vergul, qo\'shtirnoq, BOM', () => {
    const t = parseTable('﻿Kod;Nomi\r\nT1;"Shakar; 1 kg"\r\nT2;"Un ""oliy"""\r\n');
    expect(t).toEqual([['Kod', 'Nomi'], ['T1', 'Shakar; 1 kg'], ['T2', 'Un "oliy"']]);
  });
  it('Sheets\'dan nusxa: tab', () => {
    expect(parseTable('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('bo\'sh qatorlar tashlanadi', () => {
    expect(parseTable('a,b\n\n1,2\n,\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('qiymatlar', () => {
  it('son: bo\'shliq, minglik vergul, o\'nlik vergul, so\'m', () => {
    expect(toNumber('14 000')).toBe(14000);
    expect(toNumber('1,250,000')).toBe(1250000);
    expect(toNumber('12,5')).toBe(12.5);
    expect(toNumber("9000 so'm")).toBe(9000);
    expect(toNumber('')).toBeNull();
    expect(toNumber('abc')).toBeNaN();
  });
  it('sana va telefon', () => {
    expect(toDate('30.11.2026')).toBe('2026-11-30');
    expect(toDate('2026-11-30')).toBe('2026-11-30');
    expect(toPhone('90 123 45 67')).toBe('+998901234567');
    expect(toPhone('+998 (90) 123-45-67')).toBe('+998901234567');
  });
});

describe('ustunlarni moslash', () => {
  it('o\'zbek va rus sarlavhalari', () => {
    const m = guessMapping(['Артикул', 'Наименование', 'Цена', 'Остаток', 'Ед.изм', 'Штрих-код'], PRODUCT_FIELDS);
    expect(m).toEqual({ code: 0, name: 1, sell_price: 2, stock: 3, unit: 4, barcode: 5 });
    const d = guessMapping(['Mijoz', 'Telefon raqami', 'Qarz summasi', 'Muddati'], DEBT_FIELDS);
    expect(d).toEqual({ name: 0, phone: 1, amount: 2, due_date: 3 });
  });
  it('kirim narxi sotuv narxi bilan adashmaydi', () => {
    const m = guessMapping(['Kod', 'Nomi', 'Kirim narxi', 'Sotuv narxi'], PRODUCT_FIELDS);
    expect(m.buy_price).toBe(2);
    expect(m.sell_price).toBe(3);
  });
  it('qatorlar: birlik, pul butun so\'mga, bo\'sh maydon yuborilmaydi', () => {
    const rows = buildRows([['T1', 'Shakar', '12 500,6', 'кг', '']], { code: 0, name: 1, sell_price: 2, unit: 3, stock: 4 }, PRODUCT_FIELDS);
    expect(rows).toEqual([{ code: 'T1', name: 'Shakar', sell_price: 12501, unit: 'kg' }]);
  });
});
