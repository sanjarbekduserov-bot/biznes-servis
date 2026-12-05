# Serverga o'rnatish — qadam-baqadam

Bu qo'llanma tizimni internetga chiqarish uchun. Taxminan **20–30 daqiqa** ketadi. Hamma buyruqlarni nusxa olib qo'yasiz.

## 1. Nima kerak

| Narsa | Qayerdan | Narxi (taxminan) |
|---|---|---|
| **VPS server** — Ubuntu 22.04 yoki 24.04, kamida 2 GB xotira (RAM), 2 yadro, 40 GB disk | Hetzner, DigitalOcean, Timeweb, AHOST, UZINFOCOM | oyiga 6–20 $ |
| **Domen** — masalan `biznes.uz` yoki `app.biznes.uz` | ahost.uz, cctld.uz yoki boshqa | yiliga 5–15 $ |
| **Email** — https sertifikati xabarlari uchun | o'zingizniki | bepul |

Serverni sotib olganda sizga **IP manzil** (masalan `95.46.12.34`) va **root paroli** beriladi.

## 2. Domenni serverga ulash

Domen sotib olgan saytingiz kabinetida **DNS** bo'limiga kiring va yozuv qo'shing:

| Turi | Nomi | Qiymati |
|---|---|---|
| A | `@` (yoki `app`, agar `app.biznes.uz` bo'lsa) | serveringiz IP manzili |

Bu 5 daqiqadan bir necha soatgacha kuchga kiradi. Tekshirish (kompyuteringizda, PowerShell):

```powershell
nslookup biznes.uz
```

Javobda serveringiz IP manzili chiqsa — tayyor.

## 3. Serverga kirish

Kompyuteringizda PowerShell oching va yozing (IP manzilni o'zingiznikiga almashtiring):

```powershell
ssh root@95.46.12.34
```

Birinchi marta "yes" deb yozing, keyin root parolini kiriting (yozganda ko'rinmaydi — bu normal).

## 4. Tizimni yuklab olish

Serverda (ssh ichida) quyidagilarni ketma-ket yozing:

```bash
apt-get update && apt-get install -y git
```

```bash
git clone https://github.com/<sizning-akkaunt>/biznes-servis.git /opt/biznes
```

> Agar GitHub'dagi loyiha yopiq (private) bo'lsa, git login va token so'raydi. Yoki men bilan kelishib, ZIP faylni serverga yuklaymiz.

## 5. O'rnatish — bitta buyruq

```bash
cd /opt/biznes && sudo bash deploy/install.sh
```

Skript ikki narsani so'raydi:
1. **Domen** — masalan `biznes.uz`
2. **Email** — masalan `sizning@gmail.com`

Qolganini o'zi qiladi:
- Docker o'rnatadi;
- barcha parol va kalitlarni tasodifiy yaratib, `deploy/.env` fayliga yozadi;
- faervolni yoqadi (faqat 22, 80, 443 portlar ochiq);
- tizimni yig'adi va ishga tushiradi (birinchi marta 5–10 daqiqa);
- https sertifikatini oladi (Let's Encrypt, bepul, o'zi yangilanadi);
- har kuni kechasi 03:30 da baza zaxirasini yoqadi.

Oxirida ekranda chiqadi:

```
 Tayyor!  https://biznes.uz
 Super-admin paneli: https://biznes.uz/#/admin
 Super-admin kaliti: 3f9a...
```

**Super-admin kalitini xavfsiz joyga yozib qo'ying** — u bilan do'konlarni boshqarasiz.

## 6. Tekshirish

- Brauzerda `https://biznes.uz` — kirish sahifasi va "Yangi do'kon ochish" tugmasi.
- Yangi do'kon ochib ko'ring yoki super-admin panelidan do'kon yarating.
- Holatni ko'rish (serverda):

```bash
docker compose -f /opt/biznes/deploy/docker-compose.prod.yml --env-file /opt/biznes/deploy/.env ps
```

Hamma qatorda `Up` (api yonida `healthy`) bo'lishi kerak.

## 7. Kalitlarni ulash (keyin)

Payme, Click, Telegram bot, Google kalitlari tayyor bo'lganda:

```bash
nano /opt/biznes/deploy/.env
```

Kerakli qatorlarni to'ldiring (masalan `PAYME_KEY=...`), saqlang (**Ctrl+O**, **Enter**, **Ctrl+X**) va qayta ishga tushiring:

```bash
sudo bash /opt/biznes/deploy/update.sh
```

Payme va Click kabinetida "to'lov manzili" (webhook) sifatida quyidagilarni yozasiz:
- Payme: `https://biznes.uz/v1/billing/payme`
- Click: `https://biznes.uz/v1/billing/click/prepare` va `https://biznes.uz/v1/billing/click/complete`

> Aniq manzillarni ulash paytida birga tekshiramiz.

## 8. Yangilash (yangi versiya chiqqanda)

```bash
sudo bash /opt/biznes/deploy/update.sh
```

Avval zaxira qiladi, keyin yangi kodni oladi, migratsiyalarni qo'llaydi va qayta ishga tushiradi. Mijozlar ma'lumoti saqlanadi.

## 9. Zaxira nusxa

- Avtomatik: har kuni 03:30 da, `/opt/biznes/deploy/backups/` papkasida, 14 kunlik.
- Qo'lda: `sudo bash /opt/biznes/deploy/backup.sh`
- **Muhim:** haftada bir marta zaxirani kompyuteringizga ko'chiring (PowerShell'da):

```powershell
scp root@95.46.12.34:/opt/biznes/deploy/backups/biznes-*.dump D:\biznes-zaxira\
```

- Tiklash (faqat zarurat bo'lsa — hozirgi ma'lumot almashtiriladi):

```bash
sudo bash /opt/biznes/deploy/restore.sh /opt/biznes/deploy/backups/biznes-20261101-0330.dump
```

## 10. Muammo bo'lsa

Oxirgi xabarlarni ko'rish va menga skrinshot yuborish:

```bash
docker compose -f /opt/biznes/deploy/docker-compose.prod.yml --env-file /opt/biznes/deploy/.env logs --tail 100 api caddy
```

Ko'p uchraydigan holatlar:
- **Sayt ochilmayapti, sertifikat xatosi** — domen hali serverga ulanmagan (2-qadam). DNS kuchga kirgach: `sudo bash /opt/biznes/deploy/update.sh`.
- **Ro'yxatdan o'tishni yopish kerak** — `deploy/.env` da `SIGNUP_ENABLED=false`, keyin `update.sh`.

## Xavfsizlik eslatmalari

- `deploy/.env` — barcha sirlar shu yerda. Hech kimga yubormang, skrinshot qilmang.
- Server root parolini murakkab qiling yoki SSH kalit bilan kirishga o'ting.
- Super-admin kalitini faqat o'zingiz biling.
