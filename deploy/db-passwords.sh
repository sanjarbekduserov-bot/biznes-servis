#!/bin/sh
# Postgres birinchi marta ishga tushganda (roles.sql dan keyin): rollarning standart parollarini .env dagilari bilan almashtiradi.
# Parollar faqat deploy/.env da (install.sh tasodifiy yaratadi). Parolda faqat harf va raqam bo'lsin.
set -eu
for v in APP_OWNER_PASSWORD APP_USER_PASSWORD APP_WORKER_PASSWORD APP_SYSTEM_PASSWORD; do
  eval "val=\${$v:-}"
  if [ -z "$val" ]; then echo "XATO: $v berilmagan" >&2; exit 1; fi
  case "$val" in *[!A-Za-z0-9]*) echo "XATO: $v faqat harf va raqamdan iborat bo'lsin" >&2; exit 1;; esac
done
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
ALTER ROLE app_owner  PASSWORD '${APP_OWNER_PASSWORD}';
ALTER ROLE app_user   PASSWORD '${APP_USER_PASSWORD}';
ALTER ROLE app_worker PASSWORD '${APP_WORKER_PASSWORD}';
ALTER ROLE app_system PASSWORD '${APP_SYSTEM_PASSWORD}';
SQL
echo "Rollar parollari o'rnatildi"
