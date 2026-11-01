// Dollar kassa (053): naqd sotuvning bir qismi yoki hammasi dollarda, qaytim — so'mda.
// Server (sale_set_usd) bilan bir xil: so'mdagi qiymati = round($ × kurs), qaytim 100 dollardan oshmasin.

export interface UsdSplit { uzs: number; rest: number; change: number; tooMuch: boolean }

export function usdSplit(total: number, usd: number, rate: number): UsdSplit {
  const uzs = usd > 0 && rate > 0 ? Math.round(usd * rate) : 0;
  return { uzs, rest: Math.max(total - uzs, 0), change: Math.max(uzs - total, 0), tooMuch: uzs - total > rate * 100 };
}

// Chekni to'liq yopadigan eng kam butun dollar
export const usdFull = (total: number, rate: number) => (rate > 0 ? Math.ceil(total / rate) : 0);

// Kassada dollar maydoni: "100", "99,5" → son; noto'g'ri — 0
export const usdNum = (s: string) => {
  const n = Number(s.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};
