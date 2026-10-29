-- 4-bosqich: import — tovarlar (yangi, yangilash, qoldiq tuzatish, xato qatorlar, tekshirish rejimi) va boshlang'ich qarzlar.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'tb', :'ub');
SELECT count(*) AS before FROM products \gset

-- Tekshirish rejimi: hech narsa yozilmaydi, lekin natija ko'rinadi
SELECT import_products('{"dry_run":true,"rows":[
  {"code":"I1","name":"Shakar","sell_price":14000,"buy_price":12000,"stock":50,"barcode":"4780000000101"},
  {"code":"I2","name":"Un","sell_price":9000,"stock":20},
  {"code":"","name":"Kodsiz","sell_price":1},
  {"code":"I3","name":"Narxsiz"},
  {"code":"I4","name":"Xato narx","sell_price":"abc"}]}') AS dry \gset
SELECT t.eq((:'dry'::jsonb->>'created')::int, 2, 'tekshirish: 2 ta yaratiladi');
SELECT t.eq(jsonb_array_length(:'dry'::jsonb->'errors'), 3, 'tekshirish: 3 ta xato');
SELECT t.eq(:'dry'::jsonb->'errors'->0->>'error', 'code_required', 'kodsiz qator');
SELECT t.eq(:'dry'::jsonb->'errors'->1->>'error', 'price_required', 'narxsiz qator');
SELECT t.eq(:'dry'::jsonb->'errors'->2->>'error', 'validation', 'noto''g''ri narx');
SELECT t.eq((SELECT count(*) FROM products), :'before'::bigint, 'tekshirishda hech narsa yozilmadi');

-- Haqiqiy import
SELECT import_products('{"rows":[
  {"code":"I1","name":"Shakar","sell_price":14000,"buy_price":12000,"stock":50,"barcode":"4780000000101"},
  {"code":"I2","name":"Un","sell_price":9000,"stock":20},
  {"code":"I3","name":"Narxsiz"}]}') AS res \gset
SELECT t.eq((:'res'::jsonb->>'created')::int, 2, 'yaratildi');
SELECT t.eq((SELECT stock FROM products WHERE code = 'I1'), 50.000::numeric, 'boshlang''ich qoldiq');
SELECT t.eq((SELECT count(*) FROM barcodes WHERE code = '4780000000101'), 1::bigint, 'shtrix-kod');

-- Qayta import: narx yangilanadi, qoldiq "Import" sababi bilan tuzatiladi, nom bo'sh bo'lsa o'zgarmaydi
SELECT import_products('{"rows":[{"code":"I1","sell_price":15000,"stock":45},{"code":"I2","name":"Un oliy nav"}]}') AS res2 \gset
SELECT t.eq((:'res2'::jsonb->>'updated')::int, 2, 'yangilandi');
SELECT t.eq((SELECT sell_price FROM products WHERE code = 'I1'), 15000::bigint, 'yangi narx');
SELECT t.eq((SELECT name FROM products WHERE code = 'I1'), 'Shakar', 'nom o''zgarmadi');
SELECT t.eq((SELECT stock FROM products WHERE code = 'I1'), 45.000::numeric, 'qoldiq tuzatildi');
SELECT t.eq((SELECT sum(qty) FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE p.code = 'I1'), 45.000::numeric, 'harakatlar = qoldiq');
SELECT t.eq((SELECT stock FROM products WHERE code = 'I2'), 20.000::numeric, 'stock berilmasa qoldiq o''zgarmaydi');
SELECT t.eq((SELECT count(*) FROM audit_log WHERE action = 'stock.adjust' AND data->>'reason' = 'Import'), 1::bigint, 'tuzatish auditda');

-- Boshlang'ich qarzlar
SELECT import_debts(jsonb_build_object('rows', jsonb_build_array(
  jsonb_build_object('name','Karim aka','phone','+998901234500','amount',250000,'due_date', local_day(now(), 'Asia/Tashkent') + 1),
  jsonb_build_object('name','Lola','amount',80000),
  jsonb_build_object('name','Nol','amount',0)))) AS d \gset
SELECT t.eq((:'d'::jsonb->>'created')::int, 2, 'qarzlar yozildi');
SELECT t.eq((:'d'::jsonb->>'amount')::bigint, 330000::bigint, 'jami qarz');
SELECT (SELECT id FROM customers WHERE phone = '+998901234500') AS karim \gset
SELECT t.eq(customer_balance(:'karim'), 250000::bigint, 'mijoz balansi boshlang''ich qarz bilan');
SELECT t.eq((import_debts('{"rows":[{"name":"Karim aka","phone":"+998901234500","amount":250000}]}')->'errors'->0->>'error'), 'already_imported', 'qayta import qilinmaydi');
SELECT add_payment(jsonb_build_object('customer_id', :'karim', 'amount', 100000, 'method', 'naqd'));
SELECT t.eq(customer_balance(:'karim'), 150000::bigint, 'to''lovdan keyin');
SELECT t.eq(jsonb_array_length(debts_due(:'tb', local_day(now(), 'Asia/Tashkent'))) >= 1, true, 'qarz eslatmasida bor');

-- A do'kon B importini ko'rmaydi
SELECT t.ctx(:'ta', :'ua');
SELECT t.eq((SELECT count(*) FROM opening_debts), 0::bigint, 'A B qarzlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM nasiya_debits WHERE customer_id = :'karim'), 0::bigint, 'view ham RLS bilan');
RESET ROLE;

SET ROLE app_worker;
SELECT t.eq((SELECT count(*) FROM jsonb_array_elements(sheets_rows(:'tb', 'shop')->'Qarzlar') r WHERE r->>0 = 'Karim aka'), 1::bigint, 'Sheets qarzlar varag''ida');
RESET ROLE;
