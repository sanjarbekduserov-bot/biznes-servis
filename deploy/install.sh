#!/usr/bin/env bash
# Toza Ubuntu 22.04/24.04 serverga bir buyruq bilan o'rnatish (root yoki sudo bilan):
#   sudo bash deploy/install.sh
# Nima qiladi: Docker o'rnatadi, domen va email so'raydi, barcha parol/kalitlarni tasodifiy yaratib deploy/.env ga yozadi,
# tizimni ishga tushiradi, har kuni kechasi baza zaxirasini (deploy/backups) yoqadi va oxirida kirish ma'lumotlarini ko'rsatadi.
# Qayta ishga tushirilsa: mavjud deploy/.env ga tegmaydi (parollar o'zgarmaydi), faqat tizimni yangilaydi.
set -euo pipefail

cd "$(dirname "$0")"
DEPLOY_DIR="$(pwd)"
ENV_FILE="$DEPLOY_DIR/.env"
COMPOSE="docker compose -f $DEPLOY_DIR/docker-compose.prod.yml --env-file $ENV_FILE"

if [ "$(id -u)" -ne 0 ]; then echo "Iltimos, sudo bilan ishga tushiring: sudo bash deploy/install.sh"; exit 1; fi

# 1) Docker
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Docker o'rnatilmoqda..."
  apt-get update -y
  apt-get install -y ca-certificates curl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

# 2) Sozlamalar (birinchi marta)
rand() { openssl rand -hex "$1"; }
if [ ! -f "$ENV_FILE" ]; then
  read -rp "Domen (masalan biznes.uz yoki app.biznes.uz): " DOMAIN
  read -rp "Email (https sertifikati xabarlari uchun): " ACME_EMAIL
  if [ -z "$DOMAIN" ] || [ -z "$ACME_EMAIL" ]; then echo "Domen va email kerak"; exit 1; fi
  umask 077
  cat > "$ENV_FILE" <<ENV
# Server sozlamalari — SIR. Git'ga yuklamang, hech kimga yubormang. Zaxira nusxasini xavfsiz joyda saqlang.
DOMAIN=$DOMAIN
ACME_EMAIL=$ACME_EMAIL
POSTGRES_PASSWORD=$(rand 24)
APP_OWNER_PASSWORD=$(rand 24)
APP_USER_PASSWORD=$(rand 24)
APP_WORKER_PASSWORD=$(rand 24)
APP_SYSTEM_PASSWORD=$(rand 24)
JWT_SECRET=$(rand 32)
ADMIN_API_KEY=$(rand 24)
# Ro'yxatdan o'tish (/#/royxat): false — yopiq
SIGNUP_ENABLED=true
SIGNUP_TRIAL_DAYS=14
SIGNUP_RATE_PER_HOUR=5
# Kalitlar (keyin to'ldiriladi, so'ng: sudo bash deploy/update.sh)
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=$(rand 16)
PAYME_MERCHANT_ID=
PAYME_KEY=
CLICK_SERVICE_ID=
CLICK_MERCHANT_ID=
CLICK_SECRET_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_SA_EMAIL=
GOOGLE_SA_JSON=
ENV
  echo "==> deploy/.env yaratildi (parollar tasodifiy)"
fi
set -a; . "$ENV_FILE"; set +a

# 3) Faervol: faqat SSH, http, https
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
  ufw --force enable >/dev/null
fi

# 4) Ishga tushirish
echo "==> Tizim yig'ilmoqda va ishga tushirilmoqda (birinchi marta 5–10 daqiqa)..."
$COMPOSE up -d --build

# 5) Har kuni 03:30 da baza zaxirasi
CRON_LINE="30 3 * * * root bash $DEPLOY_DIR/backup.sh >> /var/log/biznes-backup.log 2>&1"
echo "$CRON_LINE" > /etc/cron.d/biznes-backup
chmod 644 /etc/cron.d/biznes-backup

echo
echo "================================================================"
echo " Tayyor!  https://$DOMAIN"
echo " Super-admin paneli: https://$DOMAIN/#/admin"
echo " Super-admin kaliti: $ADMIN_API_KEY"
echo " (kalit deploy/.env faylida ham bor — hech kimga bermang)"
echo " Holat: $COMPOSE ps"
echo "================================================================"
