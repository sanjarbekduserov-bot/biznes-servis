#!/usr/bin/env bash
# Baza zaxirasi: deploy/backups/biznes-YYYYMMDD-HHMM.dump (pg_dump, siqilgan). 14 kundan eskilari o'chiriladi.
# install.sh har kuni 03:30 da ishga tushiradi (/etc/cron.d/biznes-backup). Qo'lda: sudo bash deploy/backup.sh
# Muhim: zaxiralarni vaqti-vaqti bilan boshqa joyga (kompyuteringizga yoki bulutga) ham ko'chiring.
set -euo pipefail
cd "$(dirname "$0")"
DEPLOY_DIR="$(pwd)"
COMPOSE="docker compose -f $DEPLOY_DIR/docker-compose.prod.yml --env-file $DEPLOY_DIR/.env"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p backups
chmod 700 backups
FILE="backups/biznes-$(date +%Y%m%d-%H%M).dump"
$COMPOSE exec -T postgres pg_dump -U postgres -Fc biznes > "$FILE.part"
mv "$FILE.part" "$FILE"
chmod 600 "$FILE"
find backups -name 'biznes-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "$(date '+%F %T') zaxira: $FILE ($(du -h "$FILE" | cut -f1))"
