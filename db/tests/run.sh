#!/usr/bin/env bash
# Baza testlari: toza baza yaratadi, rollar va migratsiyalarni qo'llaydi, testlarni ishlatadi.
# Talab: superuser ulanishi (PGHOST/PGPORT/PGUSER/PGPASSWORD), psql.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGHOST="${PGHOST:-127.0.0.1}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}"
DB=biznes
psql -qX -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)"
psql -qX -v ON_ERROR_STOP=1 -d postgres -f db/roles.sql >/dev/null
for f in db/migrations/*.sql; do
  echo "migratsiya: $f"
  PGPASSWORD=owner_parol psql -qX -v ON_ERROR_STOP=1 -U app_owner -d $DB -f "$f" >/dev/null
done
fail=0
for t in db/tests/[0-9]*.sql; do
  if out=$(psql -qX -v ON_ERROR_STOP=1 -d $DB -f "$t" 2>&1); then
    echo "OK   $t"
  else
    echo "FAIL $t"; echo "$out" | tail -20; fail=1
  fi
done
for t in db/tests/[0-9]*.sh; do
  [ -e "$t" ] || continue
  if out=$(bash "$t" 2>&1); then echo "OK   $t"; echo "$out" | sed "s/^/       /"; else echo "FAIL $t"; echo "$out" | tail -20; fail=1; fi
done
exit $fail
