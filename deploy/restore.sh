#!/usr/bin/env bash
# Zaxiradan tiklash (DIQQAT: hozirgi baza ma'lumotlari zaxiradagi bilan ALMASHTIRILADI).
#   sudo bash deploy/restore.sh deploy/backups/biznes-20261101-0330.dump
set -euo pipefail
cd "$(dirname "$0")"
DEPLOY_DIR="$(pwd)"
COMPOSE="docker compose -f $DEPLOY_DIR/docker-compose.prod.yml --env-file $DEPLOY_DIR/.env"
FILE="${1:-}"
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then echo "Foydalanish: sudo bash deploy/restore.sh <zaxira fayli>"; ls -1t backups/ 2>/dev/null | head; exit 1; fi

read -rp "Hozirgi baza '$FILE' bilan almashtiriladi. Davom etasizmi? (ha/yo'q): " ok
[ "$ok" = "ha" ] || { echo "Bekor qilindi"; exit 1; }

echo "==> Avval hozirgi holat zaxiralanadi..."
bash "$DEPLOY_DIR/backup.sh"
echo "==> API va worker to'xtatilmoqda..."
$COMPOSE stop api worker
echo "==> Tiklanmoqda..."
$COMPOSE exec -T postgres pg_restore -U postgres -d biznes --clean --if-exists --no-owner --role=app_owner < "$FILE"
$COMPOSE start api worker
echo "Tayyor."
