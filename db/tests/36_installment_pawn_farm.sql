-- 044–046: muddatli to'lov (jadval, ombor, kechikish, yopilish, bekor), lombard (berish, foiz, uzaytirish, qaytarish,
-- muddat o'tishi, sotish), fermer (mavsum, xarajat, hosil, sotuv chegarasi, hisobot), provodkalar, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"ipf-n","name":"N savdo","modules":["shop","accounting","installment","pawn","farm"],"owner":{"name":"Nodir","phone":"+998903333451","pin_hash":"x"}}')->>'tenant_id') AS tn \gset
SELECT id AS un FROM users WHERE phone = '+998903333451' \gset

SET ROLE app_user;
SELECT t.ctx(:'tn', :'un');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset

-- ---- muddatli to'lov: muzlatkich 6 000 000, ustama 20% → 7 200 000; boshlang'ich 1 200 000; 6 oy × 1 000 000
SELECT (create_product('{"code":"MZ1","name":"Muzlatkich Artel","sell_price":6000000,"buy_price":4800000,"initial_stock":3}')->>'id') AS fr \gset
SELECT in_create(jsonb_build_object('customer_name', 'Anvar', 'phone', '+998901118800', 'passport', 'aa1112233', 'product_id', :'fr', 'markup_pct', 20,
  'down_payment', 1200000, 'months', 6, 'payment_type', 'naqd', 'guarantor', 'Akasi Bahodir', 'idempotency_key', 'in-create-0001')) AS c1 \gset
SELECT t.eq((:'c1'::jsonb->>'total')::bigint, 7200000::bigint, 'jami ustama bilan');
SELECT t.eq((:'c1'::jsonb->>'monthly')::bigint, 1000000::bigint, 'oylik');
SELECT t.eq((in_create(jsonb_build_object('customer_name', 'Anvar', 'phone', '+998901118800', 'product_id', :'fr', 'months', 6, 'down_payment', 1200000,
  'payment_type', 'naqd', 'idempotency_key', 'in-create-0001'))->>'replayed')::boolean, true, 'takror shartnoma yo''q');
SELECT t.eq((SELECT stock FROM products WHERE id = :'fr'), 2::numeric, 'ombordan chiqdi');
SELECT t.eq((SELECT count(*)::int FROM in_schedule WHERE contract_id = (:'c1'::jsonb->>'id')::uuid), 6, '6 oylik jadval');
SELECT t.eq((in_balance((:'c1'::jsonb->>'id')::uuid)->>'debt')::bigint, 6000000::bigint, 'qarz 6 mln');
SELECT t.eq((in_balance((:'c1'::jsonb->>'id')::uuid)->>'overdue')::bigint, 0::bigint, 'hozircha kechikish yo''q');
SELECT t.eq((in_balance((:'c1'::jsonb->>'id')::uuid)->>'next_due')::date, (:'today'::date + interval '1 month')::date, 'keyingi to''lov — oydan keyin');
SELECT t.raises(format($$SELECT in_pay('{"contract_id":"%s","amount":7000000,"payment_type":"naqd"}')$$, :'c1'::jsonb->>'id'), 'invalid_amount');
SELECT t.raises(format($$SELECT in_cancel('%s')$$, :'c1'::jsonb->>'id'), 'event_has_payments');
-- Ikkinchi shartnoma: o'tgan oy boshlangan (jadval kuni o'tdi) → kechikish
SELECT in_create(jsonb_build_object('customer_name', 'Bobur', 'phone', '+998901118801', 'item', 'Televizor 43"', 'price', 3000000, 'months', 3,
  'start_on', :'today'::date - 31)) AS c2 \gset
SELECT t.eq((in_balance((:'c2'::jsonb->>'id')::uuid)->>'overdue')::bigint >= 1000000, true, 'kechikkan oylik');
SELECT in_pay(jsonb_build_object('contract_id', :'c2'::jsonb->>'id', 'amount', 3000000, 'payment_type', 'karta'));
SELECT t.eq((SELECT status FROM in_contracts WHERE id = (:'c2'::jsonb->>'id')::uuid), 'closed', 'to''liq to''landi — yopildi');

-- ---- lombard: oltin baho 10 mln, qarz 8 mln, oylik 6% → kuniga 16 000
SELECT pw_issue(jsonb_build_object('customer_name', 'Dilnoza', 'phone', '+998901119900', 'passport', 'ab7654321', 'item', 'Oltin zirak 585, 7.5 g',
  'weight_g', 7.5, 'appraised', 10000000, 'amount', 8000000, 'rate_pct', 6)) AS l1 \gset
SELECT t.raises($$SELECT pw_issue('{"customer_name":"X","phone":"+998901119901","passport":"AB1111111","item":"x","appraised":100,"amount":200,"rate_pct":5}')$$, 'pawn_over_appraisal');
SELECT t.eq(pw_interest(8000000, 6, :'today'::date - 15, :'today'::date), 240000::bigint, '15 kun foizi');
-- 15 kun oldin berilgan deb olamiz
UPDATE pw_loans SET issued_on = :'today'::date - 15, interest_from = :'today'::date - 15 WHERE id = (:'l1'::jsonb->>'id')::uuid;
SELECT t.eq((pw_pay(jsonb_build_object('loan_id', :'l1'::jsonb->>'id', 'kind', 'foiz', 'payment_type', 'naqd', 'idempotency_key', 'pw-pay-0001'))->>'interest')::bigint, 240000::bigint, 'foiz to''landi');
SELECT t.eq((SELECT interest_from FROM pw_loans WHERE id = (:'l1'::jsonb->>'id')::uuid), :'today'::date, 'muddat bugundan qayta');
SELECT t.raises(format($$SELECT pw_forfeit('%s')$$, :'l1'::jsonb->>'id'), 'pawn_not_overdue');
SELECT t.eq((pw_pay(jsonb_build_object('loan_id', :'l1'::jsonb->>'id', 'kind', 'qaytarish', 'payment_type', 'naqd'))->>'principal')::bigint, 8000000::bigint, 'qaytarib oldi');
SELECT t.eq((SELECT status FROM pw_loans WHERE id = (:'l1'::jsonb->>'id')::uuid), 'redeemed', 'garov qaytdi');
-- Muddati o'tgan: lombardga o'tadi va sotiladi
SELECT pw_issue(jsonb_build_object('customer_name', 'Sardor', 'phone', '+998901119902', 'passport', 'ac1234567', 'item', 'iPhone 13', 'category', 'telefon',
  'appraised', 4000000, 'amount', 3000000, 'rate_pct', 8, 'term_days', 30)) AS l2 \gset
UPDATE pw_loans SET issued_on = :'today'::date - 40, interest_from = :'today'::date - 40 WHERE id = (:'l2'::jsonb->>'id')::uuid;
SELECT pw_forfeit((:'l2'::jsonb->>'id')::uuid);
SELECT t.eq((pw_sell(jsonb_build_object('id', :'l2'::jsonb->>'id', 'price', 3800000, 'payment_type', 'naqd'))->>'profit')::bigint, 800000::bigint, 'sotuvdan foyda');

-- ---- fermer: 10 ga paxta
SELECT fm_field_save('{"name":"1-dala","area_ha":10,"location":"Quyichirchiq"}')->>'id' AS f1 \gset
SELECT fm_season_create(jsonb_build_object('field_id', :'f1', 'crop', 'Paxta', 'year', 2026))->>'id' AS s1 \gset
SELECT t.raises(format($$SELECT fm_season_create('{"field_id":"%s","crop":"Paxta","year":2026}')$$, :'f1'), 'season_exists');
SELECT fm_cost_add(jsonb_build_object('season_id', :'s1', 'kind', 'urug', 'amount', 6000000, 'qty', 600, 'unit', 'kg', 'method', 'naqd'));
SELECT fm_cost_add(jsonb_build_object('season_id', :'s1', 'kind', 'ogit', 'amount', 9000000, 'method', 'otkazma', 'idempotency_key', 'fm-cost-0001'));
SELECT t.eq((fm_cost_add(jsonb_build_object('season_id', :'s1', 'kind', 'ogit', 'amount', 9000000, 'method', 'otkazma', 'idempotency_key', 'fm-cost-0001'))->>'replayed')::boolean, true, 'takror xarajat yo''q');
SELECT fm_harvest_add(jsonb_build_object('season_id', :'s1', 'qty_kg', 30000));
SELECT t.raises(format($$SELECT fm_sell('{"season_id":"%s","buyer":"X","qty_kg":40000,"price":1,"payment_type":"naqd"}')$$, :'s1'), 'not_enough_harvest');
SELECT t.eq((fm_sell(jsonb_build_object('season_id', :'s1', 'buyer', '"Paxta klaster" MChJ', 'qty_kg', 25000, 'price', 9000, 'payment_type', 'otkazma'))->'summary'->>'profit')::bigint,
  210000000::bigint, '225 mln − 15 mln');
SELECT t.eq((fm_summary(:'s1')->>'yield_per_ha')::numeric, 3000::numeric, 'gektaridan 3 t');
SELECT t.eq((fm_summary(:'s1')->>'cost_per_kg')::numeric, 500::numeric, '1 kg tannarxi');
SELECT fm_season_close(:'s1', true);
SELECT t.raises(format($$SELECT fm_harvest_add('{"season_id":"%s","qty_kg":1}')$$, :'s1'), 'season_closed');

-- ---- buxgalteriya
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9020'), 7200000::bigint, 'bugungi muddatli savdo (ikkinchisi o''tgan oyda)');
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9390'), 1056000::bigint, 'lombard foizi 240 000 + qaytarishda 1 kun 16 000 + sotuv foydasi 800 000');
SELECT t.eq((SELECT turn_ct FROM acc_turnover(:'today', :'today') WHERE code = '9010'), 225000000::bigint, 'paxta sotuvi');
SELECT t.eq((SELECT turn_dt FROM acc_turnover(:'today', :'today') WHERE code = '9110'), 15000000::bigint, 'fermer xarajati');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM in_contracts) + (SELECT count(*) FROM pw_loans) + (SELECT count(*) FROM fm_fields), 0::bigint, 'B hech narsani ko''rmaydi');
SELECT t.raises($$SELECT fm_field_save('{"name":"Z","area_ha":1}')$$, 'module_disabled');
RESET ROLE;
