// Uchta agent: har biri o'z Chrome oynasida haqiqiy saytni ochadi, ma'lumot yig'adi
// va ekranda nima qilayotganini ko'rsatib turadi.
import { overlayInit } from "./overlay.mjs";

const kut = (ms) => new Promise((r) => setTimeout(r, ms));

export const AGENTLAR = [
  { id: "lex", name: "Lex agenti", icon: "📜", color: "#facc15", site: "lex.uz — Soliq kodeksi" },
  { id: "bux", name: "Buxgalter agenti", icon: "📰", color: "#f87171", site: "buxgalter.uz — imtiyozlar" },
  { id: "soliq", name: "Soliq agenti", icon: "🏛️", color: "#4ade80", site: "soliq.uz — Soliq qo'mitasi" },
];

// Haqiqiy manzillar. Sinov rejimida (--sinov) mahalliy namunalar bilan almashtiriladi.
export function manzillar(sinov, port) {
  if (sinov) {
    const b = `http://127.0.0.1:${port}/sinov`;
    return {
      lex: [`${b}/lex.html`],
      bux: [`${b}/bux.html`, `${b}/bux2.html`],
      soliq: [`${b}/soliq.html`],
    };
  }
  return {
    lex: ["https://lex.uz/docs/-4674902"], // O'zbekiston Respublikasining Soliq kodeksi
    bux: [
      "https://buxgalter.uz/oz/publish/group5163_imtiezlar",
      "https://buxgalter.uz/oz/publish/group5163_imtiezlar?page=2&limit=20",
      "https://buxgalter.uz/oz/publish/group5163_imtiezlar?page=3&limit=20",
      "https://buxgalter.uz/oz/publish/group7163_imtiezlar1",
      "https://buxgalter.uz/oz/publish/group8061_yuridik_shahslarning_mol-mulkiga_solinadigan_soliq_buyicha_imtiezlar1",
    ],
    // soliq.uz endi gov.uz/oz/soliq ga o'tgan; imtiyoz yangiliklari kam — bir necha sahifa ko'riladi
    soliq: [1, 2, 3, 4, 5].map((n) => `https://gov.uz/oz/soliq/news/news${n > 1 ? `?page=${n}` : ""}`),
  };
}

// ---- brauzer ichida ishlaydigan yig'uvchilar (tashqi o'zgaruvchisiz) ----

// Soliq kodeksi matnidan imtiyoz bandlarini ajratadi: bo'lim/bob/modda bilan birga.
function lexYigish() {
  // Agent bezagi matni natijaga aralashmasin
  const bezakEl = document.getElementById("__ag_root");
  if (bezakEl) bezakEl.style.display = "none";
  const butun = document.body.innerText;
  if (bezakEl) bezakEl.style.display = "";
  const qatorlar = butun
    .split("\n")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const reBolim = /^([IVXLC]+)\s*[-–.]?\s*BO.?LIM\b\.?\s*(.*)$/i;
  const reBob = /^(\d+)\s*[-–]\s*BOB\b\.?\s*(.*)$/i;
  const reModda = /^(\d+(?:[-–.]\d+)?)\s*[-–]\s*modda\.?\s*(.*)$/i;
  const reImtiyoz =
    /(soliqdan ozod|ozod qilinadi|ozod etiladi|ozod qilin|solinmaydi|soliq solinmaydigan|imtiyoz|soliq solish obyekti hisoblanmaydi|nol darajali stavka|0 foizli stavka|kamaytirilgan stavka)/i;
  let bolim = "", bob = "", modda = "";
  const natija = [];
  const korilgan = new Set();
  for (const q of qatorlar) {
    let m;
    if ((m = q.match(reBolim)) && q.length < 200) { bolim = `${m[1]} bo'lim. ${m[2]}`.trim(); continue; }
    if ((m = q.match(reBob)) && q.length < 200) { bob = `${m[1]}-bob. ${m[2]}`.trim(); continue; }
    if ((m = q.match(reModda)) && q.length < 300) { modda = `${m[1]}-modda. ${m[2]}`.trim(); continue; }
    if (!modda) continue;
    if (/^(LexUZ sharhi|Qarang|Oldingi tahrirga qarang|Avvalgi tahrirga)/i.test(q)) continue;
    if (q.length < 30 || q.length > 1500) continue;
    if (!reImtiyoz.test(q)) continue;
    if (korilgan.has(q)) continue;
    korilgan.add(q);
    natija.push({ bolim, bob, modda, matn: q });
  }
  return natija;
}

// Sahifadagi imtiyozga oid havolalarni yig'adi.
function havolaYigish(arg) {
  const re = new RegExp(arg.kalit, "i");
  const out = [];
  const korilgan = new Set();
  document.querySelectorAll("a[href]").forEach((a, i) => {
    const matn = (a.innerText || a.textContent || "").replace(/\s+/g, " ").trim();
    const href = a.href;
    if (matn.length < 15 || matn.length > 300) return;
    if (arg.yol && !href.includes(arg.yol)) return;
    if (arg.kalit && !re.test(matn)) return;
    if (korilgan.has(href)) return;
    korilgan.add(href);
    a.setAttribute("data-ag", String(i));
    out.push({ sarlavha: matn, havola: href, ag: String(i) });
  });
  return out;
}

// ---- yordamchilar ----

async function tayyorla(page, ag) {
  try {
    await page.evaluate(overlayInit, ag);
  } catch {
    /* sahifa hali yuklanmoqda */
  }
}

async function bezak(page, ag, fn, ...args) {
  try {
    await tayyorla(page, ag);
    return await page.evaluate(fn, ...args);
  } catch {
    return undefined;
  }
}

const holat = (page, ag, t, s) => bezak(page, ag, (a) => window.__ag && window.__ag.status(a.t, a.s), { t, s });
const tayyor = (page, ag, t, s) => bezak(page, ag, (a) => window.__ag && window.__ag.done(a.t, a.s), { t, s });
const kursor = (page, ag, x, y) => bezak(page, ag, (a) => window.__ag && window.__ag.move(a.x, a.y), { x, y });

async function och(page, ag, url, bildir) {
  bildir({ tur: "log", agent: ag.id, matn: `${url} ochilmoqda` });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await tayyorla(page, ag);
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await tayyorla(page, ag);
}

// Sahifani sekin aylantirib "o'qish" (ko'rinish uchun)
async function oqib_chiq(page, ag, qadam = 4) {
  for (let i = 0; i < qadam; i++) {
    await page.mouse.wheel(0, 500).catch(() => {});
    await kursor(page, ag, 200 + Math.random() * 500, 150 + Math.random() * 350);
    await kut(450);
  }
}

// ---- agentlar ----

export async function lexAgenti(page, ag, urls, bildir) {
  const qatorlar = [];
  for (const url of urls) {
    try {
      await och(page, ag, url, bildir);
      await holat(page, ag, "Ma'lumotlar yig'ilmoqda...", "Soliq kodeksi matni yuklanmoqda");
      // Kodeks matni JS bilan yuklanadi — "1-modda" chiqquncha kutamiz
      await page
        .waitForFunction(() => /\d+\s*-\s*modda/i.test(document.body.innerText), null, { timeout: 45000 })
        .catch(() => {});
      await oqib_chiq(page, ag, 3);
      await holat(page, ag, "Ma'lumotlar yig'ilmoqda...", "Moddalar o'qilmoqda, imtiyozlar ajratilmoqda");
      const topilgan = (await page.evaluate(lexYigish)) || [];
      bildir({ tur: "log", agent: ag.id, matn: `${topilgan.length} ta imtiyoz bandi topildi` });
      // Ko'rinish uchun: birinchi bandlarni sahifada birma-bir belgilab chiqamiz
      const korsat = Math.min(topilgan.length, 14);
      for (let i = 0; i < topilgan.length; i++) {
        const r = topilgan[i];
        qatorlar.push({ manba: "lex.uz", hujjat: "Soliq kodeksi", ...r, havola: url });
        if (i < korsat) {
          await bezak(page, ag, (s) => window.__ag && window.__ag.markText(s), r.matn.slice(0, 60));
          await holat(page, ag, "Ma'lumotlar yig'ilmoqda...", `${r.modda.slice(0, 70)} — ${i + 1}/${topilgan.length}`);
          bildir({ tur: "topildi", agent: ag.id, soni: i + 1 });
          await kut(900);
        }
      }
      bildir({ tur: "topildi", agent: ag.id, soni: qatorlar.length });
    } catch (e) {
      bildir({ tur: "log", agent: ag.id, matn: `Xato: ${e.message.split("\n")[0]}` });
      await holat(page, ag, "Sayt ochilmadi", "Internet yoki sayt ishlamayapti — keyinroq qayta urinib ko'ring");
    }
  }
  if (qatorlar.length) await tayyor(page, ag, "Kerakli ma'lumotlar yig'ildi", `${qatorlar.length} ta imtiyoz bandi`);
  else await tayyor(page, ag, "Imtiyoz bandlari topilmadi", "Sahifa tuzilishi o'zgargan bo'lishi mumkin");
  return qatorlar;
}

async function havolaAgenti(page, ag, urls, bildir, sozlama) {
  const qatorlar = [];
  const korilgan = new Set();
  for (const url of urls) {
    try {
      await och(page, ag, url, bildir);
      await holat(page, ag, "Ma'lumotlar yig'ilmoqda...", sozlama.izoh);
      await oqib_chiq(page, ag, 2);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })).catch(() => {});
      const topilgan = (await page.evaluate(havolaYigish, sozlama)) || [];
      const yangi = topilgan.filter((t) => !korilgan.has(t.havola));
      for (let i = 0; i < yangi.length; i++) {
        const t = yangi[i];
        korilgan.add(t.havola);
        qatorlar.push({ manba: sozlama.manba, sarlavha: t.sarlavha, havola: t.havola });
        if (i < 8) {
          await bezak(page, ag, (id) => window.__ag && window.__ag.markEl(document.querySelector(`[data-ag="${id}"]`)), t.ag);
          await holat(page, ag, "Ma'lumotlar yig'ilmoqda...", t.sarlavha.slice(0, 90));
          bildir({ tur: "topildi", agent: ag.id, soni: qatorlar.length });
          await kut(800);
        }
      }
      bildir({ tur: "topildi", agent: ag.id, soni: qatorlar.length });
      bildir({ tur: "log", agent: ag.id, matn: `${url}: ${yangi.length} ta maqola` });
    } catch (e) {
      bildir({ tur: "log", agent: ag.id, matn: `Xato: ${e.message.split("\n")[0]}` });
      await holat(page, ag, "Sahifa ochilmadi", url);
      await kut(1200);
    }
  }
  if (qatorlar.length) await tayyor(page, ag, "Kerakli ma'lumotlar yig'ildi", `${qatorlar.length} ta maqola/yangilik`);
  else await tayyor(page, ag, "Bu manbada imtiyozga oid yozuv topilmadi", sozlama.manba);
  return qatorlar;
}

export const buxAgenti = (page, ag, urls, bildir) =>
  havolaAgenti(page, ag, urls, bildir, {
    manba: "buxgalter.uz",
    izoh: "Imtiyozlar bo'yicha maqolalar o'qilmoqda",
    yol: "/publish/doc/",
    kalit: "",
  });

export const soliqAgenti = (page, ag, urls, bildir) =>
  havolaAgenti(page, ag, urls, bildir, {
    manba: "soliq.uz",
    izoh: "Soliq qo'mitasi yangiliklari ko'rilmoqda",
    yol: "/news/view/",
    kalit: "imtiyoz|ozod qilin|ozod etil|solinmaydi|preferens|льгот|освобожд",
  });
