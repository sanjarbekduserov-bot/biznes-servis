import { describe, expect, it } from 'vitest';
import { usdFull, usdNum, usdSplit } from './usd';

describe('dollar kassa', () => {
  it("qisman dollar — qolgani so'mda", () => {
    expect(usdSplit(650000, 50, 12800)).toEqual({ uzs: 640000, rest: 10000, change: 0, tooMuch: false });
  });
  it("ortiqcha dollar — qaytim so'mda", () => {
    expect(usdSplit(650000, 100, 12800)).toEqual({ uzs: 1280000, rest: 0, change: 630000, tooMuch: false });
  });
  it('qaytim 100 dollardan ko\'p — xato', () => {
    expect(usdSplit(650000, 200, 12800).tooMuch).toBe(true);
  });
  it("to'liq yopish va kiritish", () => {
    expect(usdFull(650000, 12800)).toBe(51);
    expect(usdNum('49,5')).toBe(49.5);
    expect(usdNum('abc')).toBe(0);
    expect(usdNum('-3')).toBe(0);
  });
});
