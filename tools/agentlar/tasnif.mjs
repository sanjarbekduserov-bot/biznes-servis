// Imtiyozlarni turkumlash: avval kalit so'zlar bilan (kalitsiz ishlaydi),
// ANTHROPIC_API_KEY bo'lsa — Claude bilan aniqlashtiriladi.
import Anthropic from "@anthropic-ai/sdk";

const SOLIQ_TURLARI = [
  [/qo.?shilgan qiymat|\bQQS\b/i, "QQS"],
  [/aksiz/i, "Aksiz solig'i"],
  [/foyda solig/i, "Foyda solig'i"],
  [/jismoniy shaxslardan olinadigan daromad|daromad solig/i, "JShDS (daromad solig'i)"],
  [/ijtimoiy soliq/i, "Ijtimoiy soliq"],
  [/mol-mulk/i, "Mol-mulk solig'i"],
  [/yer solig|yer uchastka/i, "Yer solig'i"],
  [/suv resurs/i, "Suv resurslari solig'i"],
  [/yer qa.?ridan|yer osti boylik/i, "Yer qa'ridan foydalanganlik solig'i"],
  [/aylanmadan olinadigan|aylanma solig/i, "Aylanmadan olinadigan soliq"],
  [/bojxona|import/i, "Bojxona to'lovlari"],
];

const FAOLIYATLAR = [
  [/qishloq xo.?jalik|fermer|dehqon|chorvachilik|paxta|g.?alla/i, "Qishloq xo'jaligi"],
  [/dori|farmatsevt|tibbiy|sog.?liqni saqlash|kasalxona|shifoxona/i, "Tibbiyot va farmatsevtika"],
  [/ta.?lim|maktab|o.?quv|talaba|universitet|oliy ta/i, "Ta'lim"],
  [/nogiron/i, "Nogironligi bo'lgan shaxslar"],
  [/eksport/i, "Eksport"],
  [/import|bojxona/i, "Import va bojxona"],
  [/bank|sug.?urta|lizing|moliya|qimmatli qog/i, "Bank, moliya va sug'urta"],
  [/xayriya|notijorat|diniy|jamoat birlash/i, "Notijorat va xayriya"],
  [/turizm|mehmonxona|sport|madaniyat|teatr|muzey/i, "Turizm, sport, madaniyat"],
  [/axborot texnolog|dasturiy|IT-park|IT park|raqamli/i, "IT va raqamli iqtisodiyot"],
  [/qurilish|uy-joy|ipoteka|turar joy/i, "Qurilish va uy-joy"],
  [/energ|neft|gaz|elektr/i, "Energetika, neft-gaz"],
  [/transport|avia|temir yo.?l|yo.?lovchi/i, "Transport va logistika"],
  [/xalqaro|grant|chet el davlat/i, "Xalqaro tashkilotlar va grantlar"],
  [/davlat organ|budjet tashkilot|davlat muassasa/i, "Davlat va byudjet tashkilotlari"],
  [/maxsus iqtisodiy|erkin iqtisodiy|kichik sanoat zona/i, "Maxsus iqtisodiy zonalar"],
  [/to.?qimachilik|charm|ipak|tikuv/i, "To'qimachilik va charm"],
  [/jismoniy shaxs|fuqaro|pensiya|ish haqi|xodim/i, "Jismoniy shaxslar va xodimlar"],
];

const top = (ro, matn, standart) => {
  for (const [re, nom] of ro) if (re.test(matn)) return nom;
  return standart;
};

export function kalitSozTasnif(qatorlar) {
  return qatorlar.map((r) => {
    const sarlavha = `${r.bolim || ""} ${r.bob || ""} ${r.modda || ""}`;
    return {
      ...r,
      soliq_turi: top(SOLIQ_TURLARI, sarlavha, "") || top(SOLIQ_TURLARI, r.matn || r.sarlavha || "", "Umumiy qoidalar"),
      faoliyat: top(FAOLIYATLAR, r.matn || r.sarlavha || "", "Barcha soliq to'lovchilar (umumiy)"),
    };
  });
}

export function xulosaHisobla(imtiyozlar, maqolalar) {
  const sana = (arr, k) => {
    const m = new Map();
    for (const r of arr) m.set(r[k], (m.get(r[k]) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  return {
    jami: imtiyozlar.length,
    maqolalar: maqolalar.length,
    soliqTuri: sana(imtiyozlar, "soliq_turi"),
    faoliyat: sana(imtiyozlar, "faoliyat"),
    manba: sana([...imtiyozlar, ...maqolalar], "manba"),
  };
}

// --- Claude bilan aniqlashtirish (ixtiyoriy) ---

export const claudeBormi = () => Boolean(process.env.ANTHROPIC_API_KEY);

const SXEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          i: { type: "integer" },
          soliq_turi: { type: "string" },
          faoliyat: { type: "string" },
          kimga: { type: "string" },
          qisqacha: { type: "string" },
        },
        required: ["i", "soliq_turi", "faoliyat", "kimga", "qisqacha"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const KO_RSATMA = `Sen O'zbekiston soliq qonunchiligi bo'yicha yordamchisan. Senga Soliq kodeksidan olingan imtiyoz bandlari beriladi.
Har bir band uchun o'zbek tilida (lotin yozuvida) qisqa javob ber:
- soliq_turi: qaysi soliq (masalan "QQS", "Foyda solig'i", "JShDS", "Mol-mulk solig'i", "Yer solig'i", "Aylanmadan olinadigan soliq", "Aksiz solig'i", "Ijtimoiy soliq", "Suv resurslari solig'i").
- faoliyat: qaysi faoliyat sohasiga tegishli (masalan "Qishloq xo'jaligi", "Tibbiyot", "Ta'lim", "Eksport", "IT", "Barcha soliq to'lovchilar").
- kimga: imtiyozdan kim foydalanadi (6-12 so'z).
- qisqacha: imtiyoz mazmuni (12-25 so'z), faqat matnda borini yoz, o'zingdan qo'shma.
"i" — bandning tartib raqami, o'zgartirma.`;

export async function claudeTasnif(qatorlar, bildir) {
  const client = new Anthropic();
  const PARTIYA = 40;
  const natija = qatorlar.map((r) => ({ ...r }));
  for (let bosh = 0; bosh < qatorlar.length; bosh += PARTIYA) {
    const bolak = qatorlar.slice(bosh, bosh + PARTIYA);
    const matn = bolak
      .map((r, j) => `[${bosh + j}] ${r.bolim} | ${r.modda}\n${r.matn.slice(0, 900)}`)
      .join("\n\n");
    try {
      const javob = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: SXEMA } },
        system: KO_RSATMA,
        messages: [{ role: "user", content: matn }],
      });
      if (javob.stop_reason === "refusal") throw new Error("model rad etdi");
      const blok = javob.content.find((b) => b.type === "text");
      const { items } = JSON.parse(blok ? blok.text : "{}");
      for (const it of items || []) {
        const r = natija[it.i];
        if (!r) continue;
        r.soliq_turi = it.soliq_turi || r.soliq_turi;
        r.faoliyat = it.faoliyat || r.faoliyat;
        r.kimga = it.kimga;
        r.qisqacha = it.qisqacha;
      }
      bildir({ tur: "log", agent: "xulosa", matn: `Claude: ${Math.min(bosh + PARTIYA, qatorlar.length)}/${qatorlar.length} band tahlil qilindi` });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) {
        bildir({ tur: "log", agent: "xulosa", matn: "Claude kaliti noto'g'ri — kalit so'zlar bilan davom etamiz" });
        return natija;
      }
      bildir({ tur: "log", agent: "xulosa", matn: `Claude xatosi (${e.message}) — bu qism kalit so'zlar bilan qoldi` });
    }
  }
  return natija;
}
