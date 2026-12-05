// Agentlar boshqaruv dasturi.
//   npm start          — haqiqiy saytlar bilan
//   npm run sinov      — internetsiz, mahalliy namunalar bilan sinash
// Ekranda: chapda boshqaruv paneli (buyruq + 🎤), o'ngda agentlarning Chrome oynalari,
// so'ng jadval oynasi. Natija: natijalar/*.xlsx (Ish stoliga ham nusxa).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { AGENTLAR, manzillar, lexAgenti, buxAgenti, soliqAgenti } from "./agentlar.mjs";
import { kalitSozTasnif, xulosaHisobla, claudeBormi, claudeTasnif } from "./tasnif.mjs";
import { excelYoz } from "./excel.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SINOV = process.argv.includes("--sinov");
const PUBLIC = path.join(HERE, "public");
const kut = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- SSE: panel va jadval oynasiga xabarlar ----------------
const tinglovchilar = new Set();
function bildir(xabar) {
  const qator = `data: ${JSON.stringify(xabar)}\n\n`;
  for (const res of tinglovchilar) res.write(qator);
  if (xabar.tur === "log") console.log(`[${xabar.agent}] ${xabar.matn}`);
}

// ---------------- HTTP server ----------------
const TURLAR = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
let ishlayapti = false;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(": salom\n\n");
    tinglovchilar.add(res);
    req.on("close", () => tinglovchilar.delete(res));
    return;
  }
  if (url.pathname === "/api/boshla" && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    if (ishlayapti) {
      res.writeHead(409).end("band");
      return;
    }
    const { buyruq } = JSON.parse(body || "{}");
    res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
    vazifa(String(buyruq || "")).catch((e) => {
      console.error(e);
      bildir({ tur: "xato", matn: e.message });
      ishlayapti = false;
    });
    return;
  }
  if (url.pathname === "/api/holat") {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ sinov: SINOV, claude: claudeBormi() }));
    return;
  }
  const fayl = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "panel.html" : url.pathname));
  if (!fayl.startsWith(PUBLIC) || !fs.existsSync(fayl) || fs.statSync(fayl).isDirectory()) {
    res.writeHead(404).end("topilmadi");
    return;
  }
  res.writeHead(200, { "Content-Type": TURLAR[path.extname(fayl)] || "application/octet-stream" });
  fs.createReadStream(fayl).pipe(res);
});

async function tingla(port) {
  for (let p = port; p < port + 20; p++) {
    const ok = await new Promise((r) => {
      server.once("error", () => r(false));
      server.listen(p, "127.0.0.1", () => r(true));
    });
    if (ok) return p;
  }
  throw new Error("Bo'sh port topilmadi");
}

// ---------------- Brauzer va oynalar ----------------
let browser;
let ekran = { x: 0, y: 0, w: 1366, h: 728 };

async function brauzerOch() {
  const opts = {
    headless: process.env.AGENT_HEADLESS === "1",
    args: ["--disable-infobars", "--no-default-browser-check", "--disable-features=Translate,TranslateUI", "--lang=uz"],
    ignoreDefaultArgs: ["--enable-automation"],
  };
  if (process.env.AGENT_CHROMIUM_PATH) return chromium.launch({ ...opts, executablePath: process.env.AGENT_CHROMIUM_PATH });
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      const b = await chromium.launch({ ...opts, channel });
      console.log(`Brauzer: ${channel || "chromium"}`);
      return b;
    } catch {
      /* keyingisini sinaymiz */
    }
  }
  throw new Error(
    "Chrome topilmadi. Google Chrome o'rnating yoki shu papkada bajaring: npx playwright install chromium",
  );
}

async function oynaJoyla(page, { x, y, w, h }) {
  try {
    const s = await page.context().newCDPSession(page);
    const { windowId } = await s.send("Browser.getWindowForTarget");
    await s.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await s.send("Browser.setWindowBounds", {
      windowId,
      bounds: { left: Math.round(x), top: Math.round(y), width: Math.round(w), height: Math.round(h) },
    });
  } catch {
    /* headless rejimda oyna yo'q */
  }
}

async function yangiOyna(joy, url) {
  const ctx = await browser.newContext({ viewport: null, locale: "uz-UZ" });
  const page = await ctx.newPage();
  await oynaJoyla(page, joy);
  if (url) await page.goto(url);
  return { ctx, page };
}

const panelEni = () => Math.max(340, Math.round(ekran.w * 0.22));

// ---------------- Asosiy vazifa ----------------
const QADAMLAR = [
  "Buyruq tahlil qilindi",
  "Agentlar ishga tushdi",
  "Manbalardan ma'lumot yig'ilmoqda",
  "Imtiyozlar turkumlanmoqda",
  "Jadval to'ldirilmoqda",
  "Xulosa tayyorlanmoqda",
  "Excel fayl saqlandi",
];
const qadam = (i, holat) => bildir({ tur: "qadam", i, holat });

let jadvalOyna = null;

async function vazifa(buyruq) {
  ishlayapti = true;
  const boshVaqt = Date.now();
  bildir({ tur: "boshlandi", buyruq, qadamlar: QADAMLAR });
  if (jadvalOyna) {
    await jadvalOyna.ctx.close().catch(() => {});
    jadvalOyna = null;
  }

  // 1. Buyruq
  qadam(0, "ish");
  const soliqHaqida = /imtiyoz|soliq|льгот|налог/i.test(buyruq);
  bildir({
    tur: "log",
    agent: "bosh",
    matn: soliqHaqida
      ? "Vazifa: soliq imtiyozlari reestri (lex.uz, buxgalter.uz, soliq.uz)"
      : "Hozircha bitta vazifa o'rgatilgan — soliq imtiyozlari. Shuni bajaramiz.",
  });
  await kut(600);
  qadam(0, "tayyor");

  // 2. Agent oynalari
  qadam(1, "ish");
  const px = ekran.x + panelEni();
  const eni = (ekran.w - panelEni()) / AGENTLAR.length;
  const urls = manzillar(SINOV, port);
  const oynalar = [];
  for (let i = 0; i < AGENTLAR.length; i++) {
    oynalar.push(await yangiOyna({ x: px + i * eni, y: ekran.y, w: eni, h: ekran.h }));
    bildir({ tur: "agent", agent: AGENTLAR[i].id, holat: "ish" });
  }
  qadam(1, "tayyor");

  // 3. Parallel yig'ish
  qadam(2, "ish");
  const ishchilar = [lexAgenti, buxAgenti, soliqAgenti];
  const natijalar = await Promise.all(
    AGENTLAR.map(async (ag, i) => {
      const r = await ishchilar[i](oynalar[i].page, ag, urls[ag.id], bildir).catch((e) => {
        bildir({ tur: "log", agent: ag.id, matn: `Xato: ${e.message}` });
        return [];
      });
      bildir({ tur: "agent", agent: ag.id, holat: "tayyor", soni: r.length });
      return r;
    }),
  );
  qadam(2, "tayyor");
  await kut(1500);

  // 4. Turkumlash
  qadam(3, "ish");
  let imtiyozlar = kalitSozTasnif(natijalar[0]);
  const maqolalar = kalitSozTasnif([...natijalar[1], ...natijalar[2]]);
  if (claudeBormi() && imtiyozlar.length) {
    bildir({ tur: "log", agent: "xulosa", matn: "Claude imtiyozlarni tahlil qilmoqda..." });
    imtiyozlar = await claudeTasnif(imtiyozlar, bildir);
  } else {
    bildir({ tur: "log", agent: "xulosa", matn: "Kalit so'zlar bilan turkumlandi (Claude kaliti ulanmagan)" });
  }
  qadam(3, "tayyor");

  // 5. Agent oynalarini yopib, jadval oynasini ochamiz
  for (const o of oynalar) await o.ctx.close().catch(() => {});
  qadam(4, "ish");
  jadvalOyna = await yangiOyna({ x: px, y: ekran.y, w: ekran.w - panelEni(), h: ekran.h }, `http://127.0.0.1:${port}/jadval.html`);
  await kut(1500);
  const sarlavha = `Imtiyozlar reestri · ${new Date().toLocaleString("uz-UZ")}`;
  bildir({ tur: "jadval_boshla", sarlavha });
  await kut(800);

  bildir({ tur: "jadval_varaq", varaq: "Imtiyozlar" });
  for (let i = 0; i < imtiyozlar.length; i++) {
    const r = imtiyozlar[i];
    bildir({
      tur: "jadval_qator",
      varaq: "Imtiyozlar",
      agent: i % 5 === 4 ? "xulosa" : "lex",
      qator: [i + 1, r.soliq_turi, r.faoliyat, r.modda, r.matn],
    });
    await kut(i < 40 ? 140 : 12);
  }
  await kut(800);
  bildir({ tur: "jadval_varaq", varaq: "Maqolalar" });
  for (let i = 0; i < maqolalar.length; i++) {
    const r = maqolalar[i];
    bildir({
      tur: "jadval_qator",
      varaq: "Maqolalar",
      agent: r.manba === "soliq.uz" ? "soliq" : "bux",
      qator: [i + 1, r.sarlavha, r.soliq_turi, r.manba, r.havola],
    });
    await kut(i < 25 ? 120 : 15);
  }
  qadam(4, "tayyor");

  // 6. Xulosa
  qadam(5, "ish");
  const xulosa = xulosaHisobla(imtiyozlar, maqolalar);
  await kut(600);
  bildir({ tur: "jadval_varaq", varaq: "Xulosa" });
  bildir({ tur: "jadval_xulosa", xulosa });
  await kut(2500);
  qadam(5, "tayyor");

  // 7. Excel
  qadam(6, "ish");
  const papka = path.join(HERE, "natijalar");
  fs.mkdirSync(papka, { recursive: true });
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  const nom = `imtiyozlar-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.xlsx`;
  const fayl = path.join(papka, nom);
  await excelYoz(fayl, {
    imtiyozlar,
    maqolalar,
    xulosa,
    buyruq,
    vaqt: d.toLocaleString("uz-UZ"),
  });
  let nusxa = null;
  for (const ish of [path.join(os.homedir(), "Desktop"), path.join(os.homedir(), "OneDrive", "Desktop")]) {
    if (!SINOV && fs.existsSync(ish)) {
      try {
        nusxa = path.join(ish, nom);
        fs.copyFileSync(fayl, nusxa);
        break;
      } catch {
        nusxa = null;
      }
    }
  }
  qadam(6, "tayyor");
  const sek = Math.round((Date.now() - boshVaqt) / 1000);
  bildir({
    tur: "tugadi",
    vaqt: `${Math.floor(sek / 60)} daqiqa ${sek % 60} soniya`,
    fayl: nusxa || fayl,
    jami: xulosa.jami,
    maqolalar: xulosa.maqolalar,
  });
  if (!SINOV && process.env.AGENT_HEADLESS !== "1") faylniOch(nusxa || fayl);
  ishlayapti = false;
}

function faylniOch(fayl) {
  try {
    if (process.platform === "win32") spawn("cmd", ["/c", "start", "", fayl], { detached: true, stdio: "ignore" });
    else if (process.platform === "darwin") spawn("open", [fayl], { detached: true, stdio: "ignore" });
    else spawn("xdg-open", [fayl], { detached: true, stdio: "ignore" });
  } catch {
    /* ochilmasa ham fayl saqlangan */
  }
}

// ---------------- Ishga tushirish ----------------
const port = await tingla(Number(process.env.AGENT_PORT) || 4545);
const manzil = `http://127.0.0.1:${port}/`;
console.log(`Panel: ${manzil}${SINOV ? "  (SINOV rejimi — internetsiz namunalar)" : ""}`);
browser = await brauzerOch();

const panelCtx = await browser.newContext({ viewport: null, locale: "uz-UZ" });
await panelCtx.grantPermissions(["microphone"], { origin: manzil.slice(0, -1) }).catch(() => {});
const panel = await panelCtx.newPage();
await panel.goto(manzil);
try {
  ekran = await panel.evaluate(() => ({
    x: screen.availLeft || 0,
    y: screen.availTop || 0,
    w: screen.availWidth,
    h: screen.availHeight,
  }));
} catch {
  /* standart o'lcham */
}
await oynaJoyla(panel, { x: ekran.x, y: ekran.y, w: panelEni(), h: ekran.h });
panel.on("close", async () => {
  console.log("Panel yopildi — dastur tugadi.");
  await browser.close().catch(() => {});
  process.exit(0);
});

// Avtomatik sinov uchun: AGENT_AUTO="buyruq matni" bo'lsa, o'zi boshlaydi
if (process.env.AGENT_AUTO) {
  await kut(1000);
  await panel.evaluate((b) => window.boshlash && window.boshlash(b), process.env.AGENT_AUTO);
}
