// Shtrix-kod chizish (kutubxonasiz): 13 xonali to'g'ri kod — EAN-13, qolgani — Code 128 (raqamlar juft bo'lsa C, aks holda B).
// Natija — modullar (true — qora chiziq); SVG satri yorliqni chop etish oynasida ishlatiladi.

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** EAN-13 nazorat raqami (12 xonadan) */
export function ean13Check(d12: string): number {
  const s = [...d12].reduce((acc, c, i) => acc + Number(c) * (i % 2 ? 3 : 1), 0);
  return (10 - (s % 10)) % 10;
}
export const isEan13 = (code: string) => /^\d{13}$/.test(code) && ean13Check(code.slice(0, 12)) === Number(code[12]);

function ean13(code: string): string {
  const parity = EAN_PARITY[Number(code[0])]!;
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === 'L' ? EAN_L : EAN_G)[Number(code[i])]!;
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += EAN_R[Number(code[i])]!;
  return bits + '101';
}

// Code 128: har belgi — 11 modul (3 chiziq + 3 bo'shliq kengliklari), stop — 13 modul
const C128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231',
  '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131',
  '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211',
  '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214',
  '211232', '2331112',
];
const START_B = 104, START_C = 105, STOP = 106;

/** Code 128 qiymatlari (start + ma'lumot + nazorat), nazorat = (start + Σ qiymat × o'rin) mod 103 */
export function code128Values(text: string): number[] {
  const useC = /^\d+$/.test(text) && text.length % 2 === 0 && text.length >= 4;
  const vals = useC ? [START_C, ...(text.match(/\d\d/g) ?? []).map(Number)] : [START_B, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  if (vals.slice(1).some((v) => v < 0 || v > (useC ? 99 : 95))) throw new Error('Code128: faqat lotin harf, raqam va belgilar');
  const check = vals.reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0) % 103;
  return [...vals, check];
}
function code128(text: string): string {
  return [...code128Values(text), STOP].map((v) => [...C128[v]!].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('')).join('');
}

export interface Encoded { type: 'EAN-13' | 'Code128'; bits: string; text: string }
export function encodeBarcode(code: string): Encoded {
  return isEan13(code) ? { type: 'EAN-13', bits: ean13(code), text: code } : { type: 'Code128', bits: code128(code), text: code };
}

/** SVG satri: kenglik — modullar soni (+ 10 modul chet), balandlik — 50; o'lcham CSS bilan beriladi */
export function barcodeSvg(code: string, opts: { text?: boolean } = {}): string {
  const { bits, text } = encodeBarcode(code);
  const q = 10, w = bits.length + 2 * q, h = opts.text === false ? 50 : 62;
  let rects = '';
  for (let i = 0; i < bits.length;) {
    if (bits[i] === '1') { let j = i; while (bits[j] === '1') j++; rects += `<rect x="${i + q}" y="0" width="${j - i}" height="50"/>`; i = j; } else i++;
  }
  const label = opts.text === false ? '' : `<text x="${w / 2}" y="60" text-anchor="middle" font-family="monospace" font-size="10">${text.replace(/[<&>]/g, '')}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges"><g fill="#000">${rects}</g>${label}</svg>`;
}
