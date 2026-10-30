import { describe, expect, it } from 'vitest';
import { chipLabel, weighedLabel, fromSub, isWeighed, parseNum, qtyFromSum, sumOf, toSub } from './weight';

describe('tarozi tovari', () => {
  it('gramm ↔ kg', () => {
    expect(fromSub('kg', 100)).toBe(0.1);
    expect(fromSub('kg', 250)).toBe(0.25);
    expect(toSub('kg', 0.357)).toBe(357);
    expect(fromSub('litr', 1500)).toBe(1.5);
    expect(fromSub('metr', 50)).toBe(0.5);
  });
  it('summadan miqdor va qaytadan summa', () => {
    expect(qtyFromSum(7000, 14000)).toBe(0.5);
    expect(qtyFromSum(5000, 14000)).toBe(0.357);
    expect(sumOf(0.357, 14000)).toBe(4998);      // 2 so'm farq — gramm butun
    expect(qtyFromSum(5000, 0)).toBe(0);
  });
  it('100 g va 500 g summasi', () => {
    expect(sumOf(fromSub('kg', 100), 14000)).toBe(1400);
    expect(sumOf(fromSub('kg', 500), 22000)).toBe(11000);
  });
  it('yozuvlar', () => {
    expect(chipLabel('kg', 250)).toBe('250 g');
    expect(chipLabel('kg', 1000)).toBe('1 kg');
    expect(chipLabel('litr', 500)).toBe('500 ml');
    expect(parseNum('1 500')).toBe(1500);
    expect(parseNum('0,5')).toBe(0.5);
    expect(parseNum('500g')).toBe(500);
    expect(isWeighed('kg')).toBe(true);
    expect(isWeighed('dona')).toBe(false);
    expect(weighedLabel('kg', 0.5)).toBe('500 g');
    expect(weighedLabel('kg', 1.25)).toBe('1,25 kg');
    expect(weighedLabel('litr', 0.25)).toBe('250 ml');
  });
});
