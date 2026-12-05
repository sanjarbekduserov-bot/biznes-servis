# Ekranda ishlaydigan agentlar (soliq imtiyozlari)

Videodagidek: buyruq berasiz (yozib yoki ovoz bilan), ekranda 3 ta Chrome oynasi ochiladi, har birida o'z
agenti rangli kursor bilan ishlaydi, keyin jadval oynasida qatorlar to'ladi va oxirida Excel fayl ochiladi.

| Agent | Rang | Qayerda ishlaydi | Nima qiladi |
|---|---|---|---|
| 📜 Lex agenti | sariq | lex.uz — Soliq kodeksi | Kodeksni o'qib, "ozod qilinadi", "solinmaydi", "imtiyoz" degan bandlarni modda raqami bilan ajratadi |
| 📰 Buxgalter agenti | qizil | buxgalter.uz — "Imtiyozlar" bo'limi | Imtiyozlar haqidagi maqolalar ro'yxatini yig'adi |
| 🏛️ Soliq agenti | yashil | soliq.uz | Imtiyozga oid yangiliklarni yig'adi |
| 🧮 Xulosa agenti | binafsha | jadval oynasi | Turkumlaydi va xulosa varag'ini tuzadi |

Natija: `tools\agentlar\natijalar\imtiyozlar-SANA.xlsx` va Ish stolida nusxasi. Varaqlar: **Imtiyozlar**, **Xulosa**, **Maqolalar**.

> Eslatma: jadval avtomatik tuziladi. Muhim qaror oldidan moddaning amaldagi tahririni lex.uz'da tekshiring.

## 1. Bir martalik tayyorgarlik (Windows)

1. **Node.js** o'rnating: https://nodejs.org → chapdagi **LTS** tugmasi → yuklab olib, "Next" bilan o'rnating.
2. **Google Chrome** o'rnatilgan bo'lsin (ovozli buyruq Chrome'da ishlaydi).
3. Kodning eng yangi nusxasini yuklab oling (GitHub → **Code** → **Download ZIP**) va oching, masalan `C:\biznes-servis`.

## 2. Ishga tushirish

`C:\biznes-servis\tools\agentlar` papkasini oching, manzil qatoriga `powershell` deb yozib Enter bosing. Keyin:

```powershell
npm install
npm start
```

(`npm install` faqat birinchi marta kerak.) Ekranning chap tomonida **Agentlar** paneli ochiladi:

1. Buyruq tayyor yozilgan. O'zgartirmoqchi bo'lsangiz — yozing yoki **🎤** ni bosib gapiring.
   Birinchi marta Chrome mikrofonga ruxsat so'rasa — **Разрешить / Allow**.
2. **▶ Boshlash** ni bosing va sichqonchaga tegmang. Taxminan 2–4 daqiqa.
3. Oxirida "✓ Topshiriq bajarildi" chiqadi va Excel fayl o'zi ochiladi.

To'xtatish: panel oynasini yoping yoki PowerShell oynasida `Ctrl + C`.

**Internetsiz sinash** (saytlar o'rniga namunalar bilan, 30 soniya): `npm run sinov`

## 3. Claude bilan aqlliroq qilish (ixtiyoriy)

Kalitsiz ham ishlaydi: turkumlash kalit so'zlar bilan bo'ladi. Claude ulansa, har bir imtiyozga
"Kimga" va "Qisqacha" ustunlari qo'shiladi, soliq turi va faoliyat aniqroq bo'ladi (pullik: bir marta ishga tushirish taxminan 1 dollar atrofida).

1. https://console.anthropic.com → ro'yxatdan o'ting → **API Keys** → **Create Key** → kalitni nusxalang.
2. PowerShell'da ishga tushirishdan oldin (kalitni hech kimga yubormang, chatga ham yozmang):

```powershell
$env:ANTHROPIC_API_KEY = "sk-ant-..."
npm start
```

Panelda "Claude ulangan" yozuvi chiqadi.

## Muammolar

| Belgi | Sabab va yechim |
|---|---|
| `npm` topilmadi | Node.js o'rnatilmagan yoki PowerShell'ni qayta ochish kerak |
| "Chrome topilmadi" | Chrome o'rnating yoki `npx playwright install chromium` |
| Agent oynasida "Sayt ochilmadi" | Internet yoki sayt ishlamayapti; keyinroq qayta urinib ko'ring |
| "Imtiyoz bandlari topilmadi" | Sayt tuzilishi o'zgargan — skrinshotni yuboring, tuzatamiz |
| 🎤 ishlamaydi | Chrome'da mikrofon ruxsatini bering; ovoz faqat internet bilan ishlaydi |
