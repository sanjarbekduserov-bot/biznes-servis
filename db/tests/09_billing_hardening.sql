-- Mustaqil tekshiruv topgan holatlar: bitta hisob ikki usul bilan to'lanmaydi, amount yo'q so'rov, qulf.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT billing_create_invoice('{"plan":"start","months":1}')->>'number' AS n \gset
RESET ROLE;
SELECT coalesce(subscription_until::text, '') AS before FROM tenants WHERE id = :'ta' \gset

SET ROLE app_system;
-- amount yo'q — rad
SELECT t.eq((payme_rpc('CheckPerformTransaction', jsonb_build_object('account', jsonb_build_object('invoice', :'n')))->'error'->>'code')::int, -31001, 'amount yo''q');
-- 1-holat: Payme tranzaksiyasi ochiq — Click qabul qilmaydi
SELECT payme_rpc('CreateTransaction', jsonb_build_object('id', 'hx-1', 'time', 1000, 'amount', 15000000, 'account', jsonb_build_object('invoice', :'n')));
SELECT t.eq((click_prepare(jsonb_build_object('click_trans_id', 901, 'merchant_trans_id', :'n', 'amount', '150000'))->>'error')::int, -9, 'Payme ochiq — Click prepare rad');
-- 2-holat: Click prepare oldin bo'lgan, keyin Payme ochildi — Click complete rad
SELECT payme_rpc('CancelTransaction', '{"id":"hx-1","reason":3}');
SELECT click_prepare(jsonb_build_object('click_trans_id', 902, 'merchant_trans_id', :'n', 'amount', '150000')) AS cp \gset
SELECT payme_rpc('CreateTransaction', jsonb_build_object('id', 'hx-2', 'time', 2000, 'amount', 15000000, 'account', jsonb_build_object('invoice', :'n')));
SELECT t.eq((click_complete(jsonb_build_object('click_trans_id', 902, 'merchant_prepare_id', :'cp'::jsonb->'merchant_prepare_id',
  'merchant_trans_id', :'n', 'amount', '150000', 'error', 0))->>'error')::int, -9, 'Payme ochiq — Click complete rad');
-- 3-holat: hisob Click bilan to'langan (Payme bekor bo'lgach), keyin kechikkan Payme Perform — pul olinmaydi
SELECT payme_rpc('CancelTransaction', '{"id":"hx-2","reason":3}');
SELECT click_prepare(jsonb_build_object('click_trans_id', 903, 'merchant_trans_id', :'n', 'amount', '150000')) AS cp3 \gset
SELECT t.eq((click_complete(jsonb_build_object('click_trans_id', 903, 'merchant_prepare_id', :'cp3'::jsonb->'merchant_prepare_id',
  'merchant_trans_id', :'n', 'amount', '150000', 'error', 0))->>'error')::int, 0, 'Click bilan to''landi');
RESET ROLE;
-- Payme tranzaksiyasini "ochiq" holatga sun'iy qaytaramiz (kechikkan Perform ssenariysi)
UPDATE payme_transactions SET state = 1, cancel_time = 0, reason = NULL WHERE payme_id = 'hx-2';
SET ROLE app_system;
SELECT t.eq((payme_rpc('PerformTransaction', '{"id":"hx-2"}')->'error'->>'code')::int, -31008, 'to''langan hisob Payme orqali qayta olinmaydi');
SELECT t.eq((payme_rpc('CheckTransaction', '{"id":"hx-2"}')->'result'->>'state')::int, -1, 'Payme tranzaksiyasi bekor');
-- GetStatement Payme vaqti bo'yicha
SELECT t.eq(jsonb_array_length(payme_rpc('GetStatement', '{"from":1500,"to":2500}')->'result'->'transactions'), 1, 'GetStatement time bo''yicha');
RESET ROLE;
SELECT t.eq((SELECT subscription_until FROM tenants WHERE id = :'ta'),
  (greatest(coalesce(nullif(:'before', '')::date, local_day(now(), 'Asia/Tashkent')), local_day(now(), 'Asia/Tashkent')) + interval '1 month')::date,
  'obuna faqat bir marta uzaydi');

-- app_system jadvallarni to'g'ridan-to'g'ri o'qiy olmaydi
SET ROLE app_system;
SELECT t.raises($$SELECT count(*) FROM tenants$$, 'permission denied');
SELECT t.raises($$SELECT count(*) FROM billing_invoices$$, 'permission denied');
RESET ROLE;
