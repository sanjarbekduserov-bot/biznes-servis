import { describe, expect, it } from 'vitest';
import { dayShort, phoneFmt, somShort } from './format';

describe('formatlash', () => {
  it('telefon: +998 90 123 45 67', () => {
    expect(phoneFmt('+998901234567')).toBe('+998 90 123 45 67');
    expect(phoneFmt(null)).toBe('—');
    expect(phoneFmt('+7 999 1234567')).toBe('+7 999 1234567');   // boshqa davlat — o'zgarishsiz
  });
  it('grafik kuni: 23-okt', () => {
    expect(dayShort('2026-10-23')).toBe('23-okt');
    expect(dayShort('2026-01-05')).toBe('5-yan');
  });
  it('qisqa summa', () => {
    expect(somShort(1_930_000)).toBe('1,93 mln');
    expect(somShort(10_000_000)).toBe('10 mln');
    expect(somShort(367_400)).toBe('367 ming');
  });
});
