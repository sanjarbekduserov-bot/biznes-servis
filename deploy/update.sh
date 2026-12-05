#!/usr/bin/env bash
# Yangi versiyaga o'tish: kodni oladi, avval zaxira qiladi, yig'adi, migratsiyalarni qo'llaydi, qayta ishga tushiradi.
#   sudo bash deploy/update.sh
# deploy/.env dagi kalitlarni o'zgartirgandan keyin ham shuni ishga tushiring.
set -euo pipefail
cd "$(dirname "$0")"
DEPLOY_DIR="$(pwd)"
COMPOSE="docker compose -f $DEPLOY_DIR/docker-compose.prod.yml --env-file $DEPLOY_DIR/.env"

if [ -d ../.git ]; then
  echo "==> Yangi kod olinmoqda..."
  git -C .. pull --ff-only
fi
echo "==> Yangilashdan oldin zaxira..."
bash "$DEPLOY_DIR/backup.sh"
echo "==> Yig'ilmoqda..."
$COMPOSE build
echo "==> Migratsiyalar va qayta ishga tushirish..."
$COMPOSE up -d --force-recreate migrate api worker caddy
$COMPOSE ps
echo "Tayyor."
