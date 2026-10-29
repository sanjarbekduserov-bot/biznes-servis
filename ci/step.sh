#!/usr/bin/env bash
# CI qadami: buyruqni ishlatadi; xato bo'lsa oxirgi 60 qatorni GitHub annotation qilib chiqaradi
# (loglar yopiq bo'lgan muhitlarda ham xatoni API orqali ko'rish uchun).
name="$1"; shift
out=$(mktemp)
"$@" >"$out" 2>&1
code=$?
if [ "$code" -eq 0 ]; then cat "$out"; exit 0; fi
cat "$out"
msg=$(tail -n 120 "$out" | sed -e 's/%/%25/g' | sed -e ':a;N;$!ba;s/\n/%0A/g' | sed -e 's/\r/%0D/g')
echo "::error title=${name}::${msg}"
exit $code
