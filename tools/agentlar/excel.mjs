// Natijani Excel faylga yozadi: "Imtiyozlar", "Xulosa", "Maqolalar" varaqlari.
import ExcelJS from "exceljs";

const KOK = "FF1D4ED8";

function sarlavha(ws, ustunlar) {
  ws.columns = ustunlar;
  const r = ws.getRow(1);
  r.font = { bold: true, color: { argb: "FFFFFFFF" } };
  r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: KOK } };
  r.alignment = { vertical: "middle", wrapText: true };
  r.height = 24;
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ustunlar.length } };
}

export async function excelYoz(fayl, { imtiyozlar, maqolalar, xulosa, buyruq, vaqt }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Biznes servis — agentlar";
  wb.created = new Date();

  const ws = wb.addWorksheet("Imtiyozlar");
  sarlavha(ws, [
    { header: "№", key: "n", width: 6 },
    { header: "Soliq turi", key: "soliq_turi", width: 22 },
    { header: "Faoliyat turi", key: "faoliyat", width: 26 },
    { header: "Modda", key: "modda", width: 34 },
    { header: "Imtiyoz matni", key: "matn", width: 80 },
    { header: "Kimga (Claude)", key: "kimga", width: 30 },
    { header: "Qisqacha (Claude)", key: "qisqacha", width: 40 },
    { header: "Bo'lim / bob", key: "bolimbob", width: 30 },
    { header: "Manba", key: "havola", width: 32 },
  ]);
  imtiyozlar.forEach((r, i) => {
    const row = ws.addRow({
      n: i + 1,
      soliq_turi: r.soliq_turi,
      faoliyat: r.faoliyat,
      modda: r.modda,
      matn: r.matn,
      kimga: r.kimga || "",
      qisqacha: r.qisqacha || "",
      bolimbob: [r.bolim, r.bob].filter(Boolean).join(" / "),
      havola: { text: "lex.uz", hyperlink: r.havola },
    });
    row.alignment = { vertical: "top", wrapText: true };
    row.getCell("havola").font = { color: { argb: KOK }, underline: true };
    row.getCell("soliq_turi").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCFCE7" } };
    row.getCell("faoliyat").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
  });

  const wx = wb.addWorksheet("Xulosa");
  wx.columns = [{ width: 46 }, { width: 16 }];
  const qator = (a, b, qalin) => {
    const r = wx.addRow([a, b]);
    if (qalin) r.font = { bold: true };
    return r;
  };
  const blokSarlavha = (a, b) => {
    const r = wx.addRow([a, b]);
    r.font = { bold: true, color: { argb: "FFFFFFFF" } };
    r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: KOK } };
  };
  wx.addRow(["Xulosa", vaqt]).font = { bold: true, size: 16 };
  qator("Buyruq:", buyruq);
  wx.addRow([]);
  blokSarlavha("Ko'rsatkich", "Soni");
  qator("Soliq kodeksidagi imtiyoz bandlari (jami)", xulosa.jami, true);
  qator("Imtiyozlar haqida maqola va yangiliklar", xulosa.maqolalar);
  wx.addRow([]);
  blokSarlavha("Soliq turi", "Bandlar");
  xulosa.soliqTuri.forEach(([k, v]) => qator(k, v));
  wx.addRow([]);
  blokSarlavha("Faoliyat turi", "Bandlar");
  xulosa.faoliyat.forEach(([k, v]) => qator(k, v));
  wx.addRow([]);
  blokSarlavha("Manba", "Yozuvlar");
  xulosa.manba.forEach(([k, v]) => qator(k, v));
  wx.addRow([]);
  qator("Eslatma: jadval avtomatik tuzilgan. Qaror qabul qilishdan oldin moddaning amaldagi tahririni lex.uz'da tekshiring.", "");

  const wm = wb.addWorksheet("Maqolalar");
  sarlavha(wm, [
    { header: "№", key: "n", width: 6 },
    { header: "Sarlavha", key: "sarlavha", width: 90 },
    { header: "Soliq turi", key: "soliq_turi", width: 24 },
    { header: "Manba", key: "manba", width: 16 },
    { header: "Havola", key: "havola", width: 50 },
  ]);
  maqolalar.forEach((r, i) => {
    const row = wm.addRow({
      n: i + 1,
      sarlavha: r.sarlavha,
      soliq_turi: r.soliq_turi,
      manba: r.manba,
      havola: { text: r.havola, hyperlink: r.havola },
    });
    row.alignment = { vertical: "top", wrapText: true };
    row.getCell("havola").font = { color: { argb: KOK }, underline: true };
  });

  wb.views = [{ activeTab: 1 }];
  await wb.xlsx.writeFile(fayl);
}
