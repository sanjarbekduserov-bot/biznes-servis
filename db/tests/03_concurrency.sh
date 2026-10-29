#!/usr/bin/env bash
# Parallel sotuv: 5 dona qolgan tovarga 40 ta kassa bir vaqtda 1 donadan sotadi.
# Kutilgan: aniq 5 tasi o'tadi, qoldiq 0, hech qachon manfiy emas.
# Ikkinchi qism: ikki tovarni teskari tartibda sotish — deadlock bo'lmasligi kerak.
set -euo pipefail
DB=biznes
q() { psql -qXAt -v ON_ERROR_STOP=1 -d $DB -c "$1"; }
TA=$(q "SELECT v FROM t.ids WHERE k='ta'"); UA=$(q "SELECT v FROM t.ids WHERE k='ua'")
ctx="SET ROLE app_user; SELECT t.ctx('$TA','$UA');"
P=$(psql -qXAt -d $DB -c "$ctx SELECT create_product('{\"code\":\"RACE\",\"name\":\"Oxirgi 5\",\"sell_price\":1000,\"initial_stock\":5}')->>'id'" | tail -1)
tmp=$(mktemp -d)
for i in $(seq 1 40); do
  ( psql -qXAt -d $DB -c "$ctx SELECT create_sale('{\"payment_type\":\"naqd\",\"items\":[{\"product_id\":\"$P\",\"qty\":1}]}')->>'id'" >"$tmp/$i.out" 2>"$tmp/$i.err" || true ) &
done
wait
ok=$(grep -l -E '^[0-9a-f-]{36}$' "$tmp"/*.out | wc -l)
insufficient=$(grep -l 'insufficient_stock' "$tmp"/*.err | wc -l)
other=$(grep -L 'insufficient_stock' "$tmp"/*.err | xargs -r cat | grep -c ERROR || true)
stock=$(q "SELECT stock FROM products WHERE id='$P'")
echo "o'tdi=$ok rad=$insufficient boshqa_xato=$other qoldiq=$stock"
[ "$ok" = 5 ] && [ "$insufficient" = 35 ] && [ "$other" = 0 ] && [ "$stock" = "0.000" ]

# Deadlock testi
X=$(psql -qXAt -d $DB -c "$ctx SELECT create_product('{\"code\":\"DX\",\"name\":\"X\",\"sell_price\":10,\"initial_stock\":1000}')->>'id'" | tail -1)
Y=$(psql -qXAt -d $DB -c "$ctx SELECT create_product('{\"code\":\"DY\",\"name\":\"Y\",\"sell_price\":10,\"initial_stock\":1000}')->>'id'" | tail -1)
rm -f "$tmp"/*
for i in $(seq 1 30); do
  if (( i % 2 )); then items="[{\"product_id\":\"$X\",\"qty\":1},{\"product_id\":\"$Y\",\"qty\":1}]"
  else items="[{\"product_id\":\"$Y\",\"qty\":1},{\"product_id\":\"$X\",\"qty\":1}]"; fi
  ( psql -qXAt -d $DB -c "$ctx SELECT create_sale('{\"payment_type\":\"karta\",\"items\":$items}')->>'id'" >"$tmp/$i.out" 2>"$tmp/$i.err" || true ) &
done
wait
dead=$(cat "$tmp"/*.err | grep -c -i deadlock || true)
ok2=$(grep -l -E '^[0-9a-f-]{36}$' "$tmp"/*.out | wc -l)
sx=$(q "SELECT stock FROM products WHERE id='$X'"); sy=$(q "SELECT stock FROM products WHERE id='$Y'")
echo "deadlock=$dead o'tdi=$ok2 X=$sx Y=$sy"
[ "$dead" = 0 ] && [ "$ok2" = 30 ] && [ "$sx" = "970.000" ] && [ "$sy" = "970.000" ]

# Bir xil idempotency kaliti bilan 10 ta parallel so'rov — bitta savdo
rm -f "$tmp"/*
before=$(q "SELECT count(*) FROM sales WHERE tenant_id='$TA'")
for i in $(seq 1 10); do
  ( psql -qXAt -d $DB -c "$ctx SELECT create_sale('{\"idempotency_key\":\"parallel-key-1\",\"payment_type\":\"naqd\",\"items\":[{\"product_id\":\"$X\",\"qty\":1}]}')->>'id'" >"$tmp/$i.out" 2>"$tmp/$i.err" || true ) &
done
wait
after=$(q "SELECT count(*) FROM sales WHERE tenant_id='$TA'")
uniq=$(cat "$tmp"/*.out | grep -E '^[0-9a-f-]{36}$' | sort -u | wc -l)
answered=$(cat "$tmp"/*.out | grep -cE '^[0-9a-f-]{36}$' || true)
echo "yangi_savdo=$((after-before)) javob_bergan=$answered noyob_id=$uniq"
[ $((after-before)) = 1 ] && [ "$uniq" = 1 ] && [ "$answered" = 10 ]
rm -rf "$tmp"
