#!/usr/bin/env bash
# Demo konteynerlari: veb ochiladimi, /v1 proksi orqali kirish, bosh sahifa, hisobot, super-admin.
set -euo pipefail
W=http://localhost:5173
for i in $(seq 1 90); do :
  if curl -fsS -X POST "$W/v1/auth/pin" -H 'content-type: application/json' \
       -d '{"tenant":"demo","phone":"+998900000001","pin":"1111","device_id":"01900000-0000-7000-8000-00000000d0d0"}' -o /tmp/login.json; then break; fi
  sleep 2
done
TOKEN=$(node -e "console.log(require('/tmp/login.json').access_token)")
test -n "$TOKEN"
H="authorization: Bearer $TOKEN"
curl -fsS "$W/v1/dashboard" -H "$H" | tee /tmp/d.json; echo
node -e "const d=require('/tmp/d.json'); if (typeof d.revenue!=='number') process.exit(1)"
TODAY=$(date -u +%F); FROM=$(date -u -d '-29 days' +%F)
curl -fsS "$W/v1/reports?from=$FROM&to=$TODAY" -H "$H" | node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const r=JSON.parse(s);console.log('30 kun savdo:',r.totals.revenue);if(!(r.totals.revenue>0))process.exit(1)})"
curl -fsS "$W/v1/admin/tenants" -H 'x-admin-key: demo-admin-kalit-0123456789abcdef0123' | node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const r=JSON.parse(s);console.log('do\'konlar:',r.length);if(!r.some(t=>t.slug==='demo'))process.exit(1)})"
curl -fsS "$W/" | grep -q '<div id="root">'
echo "demo ishlayapti"
