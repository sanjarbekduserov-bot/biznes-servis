import { describe, expect, it } from 'vitest';
import { colName, crc32, excelDate, xlsx } from './xlsx';

// ZIP ichidagi fayllarni o'qish (siqilmagan) — tuzilma va CRC tekshiruvi
function unzip(b: Uint8Array): Record<string, string> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Record<string, string> = {};
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    const crc = dv.getUint32(p + 14, true);
    const size = dv.getUint32(p + 18, true);
    const nlen = dv.getUint16(p + 26, true);
    const name = new TextDecoder().decode(b.subarray(p + 30, p + 30 + nlen));
    const data = b.subarray(p + 30 + nlen, p + 30 + nlen + size);
    expect(crc32(data), name).toBe(crc);
    out[name] = new TextDecoder().decode(data);
    p += 30 + nlen + size;
  }
  expect(dv.getUint32(b.length - 22, true)).toBe(0x06054b50);
  return out;
}

describe('xlsx', () => {
  it('ustun nomlari', () => {
    expect([0, 25, 26, 27, 701, 702].map(colName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });
  it('crc32 ma\'lum qiymat', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('sana Excel seriyasiga', () => {
    expect(excelDate('1970-01-01')).toBe(25569);
    expect(excelDate('2026-11-01')).toBe(46327);
    expect(excelDate('xato')).toBeNull();
  });
  it('fayl tuzilmasi, qiymatlar va maxsus belgilar', () => {
    const f = unzip(xlsx('Tovarlar', [{ title: 'Nomi' }, { title: 'Narx', type: 'money' }, { title: 'Sana', type: 'date' }],
      [['Non <"yangi"> & sut', 5000, '2026-11-01'], ["O'rik", null, '']]));
    expect(Object.keys(f)).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']);
    const ws = f['xl/worksheets/sheet1.xml']!;
    expect(ws).toContain('Non &lt;&quot;yangi&quot;&gt; &amp; sut');
    expect(ws).toContain('<c r="B2" s="2"><v>5000</v></c>');
    expect(ws).toContain('<c r="C2" s="3"><v>46327</v></c>');
    expect(ws).toContain('<autoFilter ref="A1:C3"/>');
    expect(ws).not.toContain('r="B3"');            // bo'sh katak yozilmaydi
    expect(f['xl/workbook.xml']).toContain('name="Tovarlar"');
  });
});
