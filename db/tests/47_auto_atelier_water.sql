-- 062–064: avtoservis (qism ombordan, qaytish), buyurtma sexi, suv yetkazish — hisob, holat, provodka, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"auto-t","name":"Servis","modules":["autoservice","shop","atelier","water"],"owner":{"name":"Akmal","phone":"+998903333601","pin_hash":"x"}}')->>'tenant_id') AS ta \gset
SELECT id AS ua FROM users WHERE phone = '+998903333601' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
-- ---- avtoservis
SELECT (create_product('{"code":"OIL","name":"Moy 5W-30","sell_price":80000,"buy_price":60000,"initial_stock":10}')->>'id') AS oil \gset
SELECT t.raises($$SELECT as_order_create('{"plate":"x"}')$$, 'invalid_plate');
SELECT as_order_create('{"plate":"01 a 123 bc","model":"Cobalt","owner_name":"Aziz","phone":"+998901234567","mileage":85000,"complaint":"Moy almashtirish","idempotency_key":"as-1"}') AS o \gset
SELECT (:'o'::jsonb->>'id') AS o1 \gset
SELECT t.eq((as_order_create('{"plate":"01A123BC","idempotency_key":"as-1"}')->>'replayed')::boolean, true, 'idempotent');
SELECT as_line_add(jsonb_build_object('order_id', :'o1', 'name', 'Moy almashtirish', 'price', 50000));
SELECT (as_line_add(jsonb_build_object('order_id', :'o1', 'product_id', :'oil', 'qty', 4))->>'id') AS l1 \gset
SELECT t.eq((SELECT stock FROM products WHERE id = :'oil'), 6::numeric, 'qism ombordan chiqdi');
SELECT t.eq((SELECT works_total + parts_total FROM as_orders WHERE id = :'o1'), 370000::bigint, 'jami');
SELECT t.raises(format($$SELECT as_line_add('{"order_id":"%s","product_id":"%s","qty":100}')$$, :'o1', :'oil'), 'insufficient_stock');
SELECT as_line_remove(:'l1');
SELECT t.eq((SELECT stock FROM products WHERE id = :'oil'), 10::numeric, 'qaytdi');
SELECT as_line_add(jsonb_build_object('order_id', :'o1', 'product_id', :'oil', 'qty', 2));
SELECT as_status(jsonb_build_object('id', :'o1', 'status', 'repair'));
SELECT t.raises(format($$SELECT as_status('{"id":"%s","status":"issued"}')$$, :'o1'), 'invalid_status');
SELECT as_status(jsonb_build_object('id', :'o1', 'status', 'ready'));
SELECT t.raises(format($$SELECT as_status('{"id":"%s","status":"issued"}')$$, :'o1'), 'as_not_paid');
SELECT t.eq((as_pay(jsonb_build_object('order_id', :'o1', 'amount', 210000, 'payment_type', 'naqd', 'idempotency_key', 'as-p1'))->>'left')::bigint, 0::bigint, 'to''landi');
SELECT as_status(jsonb_build_object('id', :'o1', 'status', 'issued', 'next_service_on', '2030-01-15'));
SELECT t.eq((SELECT next_service_on FROM as_cars WHERE plate = '01A123BC'), '2030-01-15'::date, 'keyingi xizmat');
SELECT t.eq((SELECT amount FROM acc_auto_lines WHERE source = 'avtoservis_tolovi'), 210000::bigint, 'provodka to''lov');
SELECT t.eq((SELECT amount FROM acc_auto_lines WHERE source = 'avtoservis_qism'), 120000::bigint, 'provodka qism');
-- Bekor: qism qaytadi, to'lov bo'lsa bo'lmaydi
SELECT (as_order_create('{"plate":"01A123BC"}')->>'id') AS o2 \gset
SELECT as_line_add(jsonb_build_object('order_id', :'o2', 'product_id', :'oil', 'qty', 3));
SELECT t.eq((SELECT stock FROM products WHERE id = :'oil'), 5::numeric, 'ikkinchi buyurtma');
SELECT as_status(jsonb_build_object('id', :'o2', 'status', 'cancelled'));
SELECT t.eq((SELECT stock FROM products WHERE id = :'oil'), 8::numeric, 'bekorda qaytdi');
SELECT t.eq((SELECT count(*) FROM as_cars), 1::bigint, 'mashina bitta');

-- ---- buyurtma sexi
SELECT at_order_create('{"customer":{"name":"Dilnoza","phone":"+998901112201","measurements":{"Bel":"68","Bo''y":"165"}},"title":"Ko''ylak","price":500000,"due_on":"2030-02-01","prepay":200000,"payment_type":"naqd","idempotency_key":"at-1"}') AS a \gset
SELECT (:'a'::jsonb->>'id') AS a1 \gset
SELECT t.eq((:'a'::jsonb->>'left')::bigint, 300000::bigint, 'avansdan keyin');
SELECT t.raises($$SELECT at_order_create('{"customer":{"name":"X Y","phone":"+998901112202"},"title":"T","price":1,"due_on":"2000-01-01"}')$$, 'invalid_day');
-- O'lchov qo'shib boriladi, eskisi saqlanadi
SELECT at_customer_save('{"name":"Dilnoza","phone":"+998901112201","measurements":{"Yelka":"40"}}');
SELECT t.eq((SELECT measurements->>'Bel' FROM at_customers WHERE phone = '+998901112201'), '68', 'eski o''lchov');
SELECT t.eq((SELECT measurements->>'Yelka' FROM at_customers WHERE phone = '+998901112201'), '40', 'yangi o''lchov');
SELECT t.raises(format($$SELECT at_status('{"id":"%s","status":"cancelled"}')$$, :'a1'), 'at_has_payments');
SELECT at_status(jsonb_build_object('id', :'a1', 'status', 'work'));
SELECT at_status(jsonb_build_object('id', :'a1', 'status', 'fitting'));
SELECT at_status(jsonb_build_object('id', :'a1', 'status', 'ready'));
SELECT t.raises(format($$SELECT at_status('{"id":"%s","status":"issued"}')$$, :'a1'), 'at_not_paid');
SELECT t.raises(format($$SELECT at_pay('{"order_id":"%s","amount":400000,"payment_type":"naqd"}')$$, :'a1'), 'invalid_amount');
SELECT at_pay(jsonb_build_object('order_id', :'a1', 'amount', 300000, 'payment_type', 'karta'));
SELECT at_cost_add(jsonb_build_object('order_id', :'a1', 'name', 'Mato', 'amount', 150000, 'method', 'naqd'));
SELECT at_status(jsonb_build_object('id', :'a1', 'status', 'issued'));
SELECT t.eq((SELECT sum(amount)::bigint FROM acc_auto_lines WHERE source = 'atelye_tolovi'), 500000::bigint, 'provodka atelye');
SELECT t.eq((SELECT dt FROM acc_auto_lines WHERE source = 'atelye_xarajat'), '9130', 'material');

-- ---- suv
SELECT wd_settings_save('{"price":15000,"interval_days":5}');
SELECT (wd_client_save('{"name":"Ofis 1","phone":"+998901112301","address":"Chilonzor 5"}')->>'id') AS w1 \gset
SELECT (wd_client_save('{"name":"Karim","phone":"+998901112302","price":12000}')->>'id') AS w2 \gset
SELECT t.raises($$SELECT wd_client_save('{"name":"X","phone":"+998901112301"}')$$, 'wd_client_exists');
SELECT (wd_order_create(jsonb_build_object('client_id', :'w1', 'qty', 3, 'courier_id', :'ua', 'idempotency_key', 'wd-1'))->>'id') AS d1 \gset
SELECT t.eq((SELECT status FROM wd_orders WHERE id = :'d1'), 'way', 'kuryer bilan — yo''lda');
SELECT t.eq((wd_order_create(jsonb_build_object('client_id', :'w2', 'qty', 2))->>'amount')::bigint, 24000::bigint, 'mijoz narxi');
-- 3 ta berildi, 1 bo'sh idish qaytdi, 30 000 naqd
SELECT wd_deliver(jsonb_build_object('id', :'d1', 'bottles_back', 1, 'cash', 30000)) AS dv \gset
SELECT t.eq((:'dv'::jsonb->>'debt')::bigint, 15000::bigint, 'qarz');
SELECT t.eq((:'dv'::jsonb->>'bottles')::bigint, 2::bigint, 'idish mijozda');
SELECT t.eq((wd_deliver(jsonb_build_object('id', :'d1'))->>'replayed')::boolean, true, 'yetkazish idempotent');
-- Olganidan ko'p idish qaytmaydi; oldindan turgan idish (065) hisobga olinadi
SELECT (wd_client_save('{"name":"Eski mijoz","phone":"+998901112303","bottles_start":3}')->>'id') AS w3 \gset
SELECT t.eq(wd_bottles(:'w3'), 3::bigint, 'oldindan turgan idish');
SELECT (wd_order_create(jsonb_build_object('client_id', :'w3', 'qty', 1))->>'id') AS d3 \gset
SELECT t.raises(format($$SELECT wd_deliver('{"id":"%s","bottles_back":5}')$$, :'d3'), 'wd_bottles_too_many');
SELECT t.eq((wd_deliver(jsonb_build_object('id', :'d3', 'bottles_back', 4))->>'bottles')::bigint, 0::bigint, 'hammasi qaytdi');
SELECT t.raises(format($$SELECT wd_client_save('{"id":"%s","bottles_start":0}')$$, :'w3'), 'wd_bottles_too_many');
SELECT t.eq(wd_courier_cash(:'ua'), 30000::bigint, 'kuryer puli');
SELECT t.raises(format($$SELECT wd_handover('{"courier_id":"%s","amount":40000}')$$, :'ua'), 'handover_too_big');
SELECT t.eq((wd_handover(jsonb_build_object('courier_id', :'ua', 'amount', 30000))->>'cash')::bigint, 0::bigint, 'topshirdi');
SELECT t.eq((wd_pay(jsonb_build_object('client_id', :'w1', 'amount', 15000, 'payment_type', 'karta'))->>'debt')::bigint, 0::bigint, 'to''landi');
SELECT t.eq((SELECT sum(amount)::bigint FROM acc_auto_lines WHERE source = 'suv_tolovi'), 45000::bigint, 'provodka suv');
SELECT t.eq((onboarding_status()->'done'->>'wd_orders')::boolean, true, 'yo''riqnoma kaliti');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM as_orders), 0::bigint, 'B ko''rmaydi');
SELECT t.raises($$SELECT as_order_create('{"plate":"01A123BC"}')$$, 'module_disabled');
RESET ROLE;
