-- 013: kassa smenasi (kutilgan naqd, farq) va xarajatlar; izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT (create_product('{"code":"SM1","name":"Smena choyi","sell_price":10000,"buy_price":8000,"initial_stock":100}')->>'id') AS p \gset
SELECT (create_user('{"name":"Smena kassiri","phone":"+998905550101","role":"cashier","pin_hash":"h"}')->>'id') AS cash \gset

-- Oldingi smenadan qolgan naqd sotuv (kassir), keyin qaytariladi — kassadan pul chiqadi
SELECT t.ctx(:'ta', :'cash');
SELECT create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":3}]}', :'p')::jsonb)->>'id' AS old_sale \gset
RESET ROLE;
UPDATE sales SET created_at = now() - interval '1 day' WHERE id = :'old_sale';
SET ROLE app_user;

SELECT t.ctx(:'ta', :'cash');
SELECT shift_open('{"opening_cash":50000}')->>'id' AS sh \gset
SELECT t.raises($$SELECT shift_open('{"opening_cash":1}')$$, 'shift_already_open');
SELECT t.raises($$SELECT shift_open('{"opening_cash":-1}')$$, 'invalid_amount');

-- Smena ichida: naqd 2 ta (20000), karta 1 ta (10000), nasiya 1 ta, qarz to'lovi naqd 5000, xarajat naqd 3000, karta 4000
SELECT create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":2}]}', :'p')::jsonb);
SELECT create_sale(format('{"payment_type":"karta","items":[{"product_id":"%s","qty":1}]}', :'p')::jsonb);
SELECT create_sale(format('{"payment_type":"nasiya","customer":{"name":"Smena mijoz"},"items":[{"product_id":"%s","qty":1}]}', :'p')::jsonb)->>'customer_id' AS cust \gset
SELECT add_payment(format('{"customer_id":"%s","amount":5000,"method":"naqd"}', :'cust')::jsonb);
SELECT add_expense('{"category":"transport","amount":3000,"method":"naqd","note":"Yetkazish"}')->>'id' AS ex1 \gset
SELECT add_expense('{"category":"kommunal","amount":4000,"method":"karta"}');
SELECT t.raises($$SELECT add_expense('{"category":"kino","amount":1,"method":"naqd"}')$$, 'new row for relation "expenses" violates check');
-- Oldingi smenadagi sotuvdan 1 ta qaytarish (naqd 10000) — egasi qiladi, kassirning smenasiga kirmaydi
SELECT t.ctx(:'ta', :'ua');
SELECT return_sale(format('{"sale_id":"%s","reason":"Qaytardi","items":[{"product_id":"%s","qty":1}]}', :'old_sale', :'p')::jsonb);
SELECT t.ctx(:'ta', :'cash');

SELECT shift_summary(:'sh') AS s \gset
SELECT t.eq((:'s'::jsonb->'sales'->>'naqd')::bigint, 20000::bigint, 'naqd sotuv');
SELECT t.eq((:'s'::jsonb->'sales'->>'karta')::bigint, 10000::bigint, 'karta sotuv');
SELECT t.eq((:'s'::jsonb->>'sales_count')::int, 3, 'sotuvlar soni (naqd, karta, nasiya)');
SELECT t.eq((:'s'::jsonb->>'cash_expenses')::bigint, 3000::bigint, 'naqd xarajat');
SELECT t.eq((:'s'::jsonb->>'expenses')::bigint, 7000::bigint, 'jami xarajat');
SELECT t.eq((:'s'::jsonb->>'cash_refunds')::bigint, 0::bigint, 'boshqa odam qaytarishi bu smenaga kirmaydi');
SELECT t.eq((:'s'::jsonb->>'expected_cash')::bigint, (50000 + 20000 + 5000 - 3000)::bigint, 'kutilgan naqd');

-- Kassirning o'zi oldingi sotuvni bekor qilsa — naqd qaytarish
SELECT cancel_sale(:'old_sale', 'Butun qaytdi');
RESET ROLE;
UPDATE sales SET cancelled_by = :'cash' WHERE id = :'old_sale';
SET ROLE app_user;
SELECT t.ctx(:'ta', :'cash');
SELECT t.eq((shift_summary(:'sh')->>'cash_refunds')::bigint, 20000::bigint, 'bekor qilingan oldingi naqd sotuv (qolgan 2 ta)');

-- Yopish: sanalgan 50000 → farq −2000
SELECT shift_close(format('{"shift_id":"%s","closing_cash":50000}', :'sh')::jsonb) AS c \gset
SELECT t.eq((:'c'::jsonb->>'expected_cash')::bigint, 52000::bigint, 'yopishdagi kutilgan');
SELECT t.eq((:'c'::jsonb->>'difference')::bigint, -2000::bigint, 'kamomad');
SELECT t.raises(format($$SELECT shift_close('{"shift_id":"%s","closing_cash":1}')$$, :'sh'), 'shift_closed');
SELECT t.eq((SELECT summary->>'expected_cash' FROM cash_shifts WHERE id = :'sh'), '52000', 'hisob saqlandi');

-- Xarajat bekor qilish: kassir o'zinikini shu kuni, boshqanikini — yo'q
SELECT cancel_expense(:'ex1');
SELECT t.eq((SELECT cancelled_at IS NOT NULL FROM expenses WHERE id = :'ex1'), true, 'xarajat bekor');
SELECT t.ctx(:'ta', :'ua');
SELECT add_expense('{"category":"ijara","amount":2000000,"method":"karta"}')->>'id' AS ex2 \gset
SELECT t.ctx(:'ta', :'cash');
SELECT t.raises(format($$SELECT cancel_expense('%s')$$, :'ex2'), 'forbidden');
-- Boshqaning smenasini kassir yopa olmaydi
SELECT t.ctx(:'ta', :'ua');
SELECT shift_open('{"opening_cash":0}')->>'id' AS sh2 \gset
SELECT t.ctx(:'ta', :'cash');
SELECT t.raises(format($$SELECT shift_close('{"shift_id":"%s","closing_cash":0}')$$, :'sh2'), 'forbidden');

-- Davr xarajatlari
SELECT t.ctx(:'ta', :'ua');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT expenses_period(:'today'::date, :'today'::date) AS e \gset
SELECT t.eq((:'e'::jsonb->>'total')::bigint, 2004000::bigint, 'bekor qilinganlarsiz jami');
SELECT t.eq((:'e'::jsonb->'by_category'->>'ijara')::bigint, 2000000::bigint, 'toifa bo''yicha');

-- Izolyatsiya: B do'kon A smenasi va xarajatlarini ko'rmaydi
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM cash_shifts), 0::bigint, 'B smenalarni ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM expenses), 0::bigint, 'B xarajatlarni ko''rmaydi');
SELECT t.raises(format($$SELECT shift_summary('%s')$$, :'sh'), 'shift_not_found');
SELECT t.raises(format($$SELECT cancel_expense('%s')$$, :'ex2'), 'expense_not_found');
SELECT t.eq((expenses_period(:'today'::date, :'today'::date)->>'total')::bigint, 0::bigint, 'B xarajat jami 0');
RESET ROLE;
