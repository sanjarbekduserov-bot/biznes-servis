# Taklifnoma — onlayn taklifnoma (alohida loyiha)

Biznes-servisdan **alohida** mahsulot. Server ham, ma'lumotlar bazasi ham kerak emas: taklifnoma
ma'lumotlari havolaning o'zida (`#i=...`, base64url JSON) saqlanadi. Shuning uchun istalgan statik
xostingda ishlaydi (Netlify, Cloudflare Pages, GitHub Pages).

## Imkoniyatlar

- 5 ta tayyor tadbir turi + foydalanuvchi o'zi qo'shadigan turlar (brauzerda, `localStorage`).
- Dizayn: 16 rang × 8 naqsh = 128 tayyor variant, o'z ranglari (fon + asosiy rang), 11 ta shrift.
- Lotin / kirill: muharrir, taklifnoma va mehmon ko'rinishi (avtomatik o'girish).
- Mehmon: muqova, qolgan vaqt sanog'i (Toshkent vaqti), xarita, kalendarga qo'shish (.ics),
  "Boraman / Bora olmayman" javobi Telegram yoki SMS orqali.
- "Mening taklifnomalarim" ro'yxati, PWA (telefonga o'rnatish, oflayn ochilish).

## Fayllar

| Fayl | Vazifasi |
|---|---|
| `index.html` | Butun ilova (HTML + CSS + JS, bitta fayl) |
| `manifest.webmanifest` | PWA ma'lumotlari |
| `sw.js` | Service worker: oflayn kesh (versiyani `V` da oshiring) |
| `icon-*.png`, `apple-touch-icon.png` | Ilova ikonkalari |

## Lokal sinash

```bash
cd loyihalar/taklifnoma && python3 -m http.server 8765   # → http://localhost:8765
```

## Joylash (Netlify)

1. https://app.netlify.com/drop — shu papkani sudrab tashlang.
2. Yangilash: sayt → **Deploys** → papkani qayta tashlang (manzil o'zgarmaydi).
3. `index.html` o'zgarsa, `sw.js` dagi `V` versiyasini oshiring — aks holda o'rnatilgan ilova eski nusxani ko'rsatadi.

## Keyingi qadamlar

- O'z domeni (masalan, `taklifnoma.uz`) va Netlify kaliti bilan avtomatik joylash.
- Pullik rejim: Payme/Click orqali "brendsiz" taklifnoma, mehmonlar javoblari ro'yxati (server kerak bo'ladi).
