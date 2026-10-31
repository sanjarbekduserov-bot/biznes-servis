import { describe, expect, it } from 'vitest';
import { barcodeSvg, code128Values, ean13Check, encodeBarcode, isEan13 } from './barcode';

describe('shtrix-kod', () => {
  it('EAN-13: nazorat raqami va tuzilishi', () => {
    expect(ean13Check('400638133393')).toBe(1);    // 4006381333931 — mashhur namuna
    expect(ean13Check('478000001001')).toBe(3);    // demo kodi 4780000010011 — nazorat noto'g'ri, Code128 bilan chiziladi
    expect(isEan13('4780000010011')).toBe(false);
    expect(isEan13('4006381333931')).toBe(true);
    expect(isEan13('4006381333932')).toBe(false);
    const e = encodeBarcode('4006381333931');
    expect(e.type).toBe('EAN-13');
    expect(e.bits).toHaveLength(95);
    expect(e.bits.slice(0, 3)).toBe('101');
    expect(e.bits.slice(45, 50)).toBe('01010');
    // birinchi raqam 4 → paritet LGLLGG; 2-raqam 0 (L) = 0001101
    expect(e.bits.slice(3, 10)).toBe('0001101');
  });
  it("Code 128: nazorat (Wikipedia namunasi) va uzunlik", () => {
    const v = code128Values('Wikipedia');
    expect(v[0]).toBe(104);
    expect(v.at(-1)).toBe(88);
    const e = encodeBarcode('Wikipedia');
    expect(e.type).toBe('Code128');
    expect(e.bits).toHaveLength(11 * (9 + 2) + 13);   // start + 9 belgi + nazorat + stop
    expect(e.bits.endsWith('1100011101011')).toBe(true);   // stop
  });
  it('Code 128 C: juft raqamlar ikkitadan', () => {
    expect(code128Values('123456')).toEqual([105, 12, 34, 56, (105 + 12 + 68 + 168) % 103]);
    expect(encodeBarcode('123456').bits).toHaveLength(11 * 5 + 13);
    expect(code128Values('T001')[0]).toBe(104);
  });
  it('SVG', () => {
    const s = barcodeSvg('4006381333931');
    expect(s).toContain('viewBox="0 0 115 62"');
    expect(s).toContain('4006381333931</text>');
    expect(barcodeSvg('T001', { text: false })).not.toContain('<text');
  });
});
