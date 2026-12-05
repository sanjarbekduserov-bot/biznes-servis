import { describe, expect, it } from 'vitest';
import { toSlug } from './slug';

describe("do'kon kodi", () => {
  it('lotin, tutuq belgisi, raqam', () => {
    expect(toSlug("Shifo Dorixonasi №2")).toBe('shifo-dorixonasi-2');
    expect(toSlug("G'ijduvon O'tkir")).toBe('gijduvon-otkir');
    expect(toSlug('  --Oq  Saroy-- ')).toBe('oq-saroy');
  });
  it('kirill', () => {
    expect(toSlug('Чиланзар Ўқув маркази')).toBe('chilanzar-oquv-markazi');
  });
  it('40 belgidan oshmaydi, oxirida chiziqcha qolmaydi', () => {
    const s = toSlug('a'.repeat(39) + ' bbbb');
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.endsWith('-')).toBe(false);
  });
});
