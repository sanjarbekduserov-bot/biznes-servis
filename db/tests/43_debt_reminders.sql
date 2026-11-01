-- 056: qarz eslatmasi — matnli sozlamalar, eslatmalar jurnali, havola (bitta faol, yangilash), ochiq qarz holati.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"qarz-e","name":"Eslatma","modules":["shop"],"owner":{"name":"Elyor","phone":"+998903333561","pin_hash":"x"}}')->>'tenant_id') AS te \gset
SELECT id AS ue FROM users WHERE phone = '+998903333561' \gset

SET ROLE app_user;
SELECT t.ctx(:'te', :'ue');
SELECT t.raises($$SELECT update_tenant_texts('{"pay_card":"8600 abc"}')$$, 'invalid_setting');
SELECT t.raises($$SELECT update_tenant_texts('{"contact_phone":"901234567"}')$$, 'invalid_setting');
SELECT t.eq(update_tenant_texts('{"pay_card":"8600 1234 5678 9012","contact_phone":"+998901112233","debt_template":"Salom {ism}"}')->>'pay_card',
            '8600 1234 5678 9012', 'karta');
SELECT t.eq(update_tenant_texts('{"debt_template":""}') ? 'debt_template', false, 'bo''sh — standart shablon');

SELECT (create_product('{"code":"Q1","name":"Un","sell_price":300000,"buy_price":250000,"initial_stock":10}')->>'id') AS pq \gset
SELECT (create_sale(jsonb_build_object('payment_type', 'nasiya', 'customer', jsonb_build_object('name', 'Botir', 'phone', '+998907776655'),
          'items', jsonb_build_array(jsonb_build_object('product_id', :'pq', 'qty', 2))))->>'customer_id') AS cq \gset
SELECT t.eq((debt_reminder_log(jsonb_build_object('customer_id', :'cq', 'channel', 'sms', 'text', 'Salom Botir'))->>'balance')::bigint, 600000::bigint, 'jurnal');
SELECT t.raises(format($$SELECT debt_reminder_log('{"customer_id":"%s","channel":"pochta"}')$$, :'cq'), '');

-- Havola: takror chaqirilsa o'sha; yangilansa eskisi ishlamaydi
SELECT t.eq(debt_link_get(:'cq', 'AAAAAAAAAAAAAAAAAAAAAA'), 'AAAAAAAAAAAAAAAAAAAAAA', 'yangi havola');
SELECT t.eq(debt_link_get(:'cq', 'BBBBBBBBBBBBBBBBBBBBBB'), 'AAAAAAAAAAAAAAAAAAAAAA', 'o''sha havola');
SELECT add_payment(jsonb_build_object('customer_id', :'cq', 'amount', 100000, 'method', 'naqd', 'idempotency_key', 'qarz-e-pay-000001'));
RESET ROLE;

SET ROLE app_system;
SELECT public_debt_statement('AAAAAAAAAAAAAAAAAAAAAA') AS st \gset
SELECT t.eq((:'st'::jsonb->>'balance')::bigint, 500000::bigint, 'qarz holati');
SELECT t.eq(:'st'::jsonb->>'customer', 'Botir', 'mijoz');
SELECT t.eq(:'st'::jsonb->>'pay_card', '8600 1234 5678 9012', 'karta ko''rinadi');
SELECT t.eq(:'st'::jsonb ? 'phone', false, 'mijoz telefoni yo''q');
SELECT t.eq(jsonb_array_length(:'st'::jsonb->'payments'), 1, 'to''lov');
SELECT t.eq(public_debt_statement('noto''g''ri') IS NULL, true, 'yomon token');
RESET ROLE;

SET ROLE app_user;
SELECT t.ctx(:'te', :'ue');
SELECT t.eq(debt_link_get(:'cq', 'CCCCCCCCCCCCCCCCCCCCCC', true), 'CCCCCCCCCCCCCCCCCCCCCC', 'yangilandi');
RESET ROLE;
SET ROLE app_system;
SELECT t.eq(public_debt_statement('AAAAAAAAAAAAAAAAAAAAAA') IS NULL, true, 'eski havola o''chdi');
RESET ROLE;

SET ROLE app_user;
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM debt_reminders), 0::bigint, 'B ko''rmaydi');
SELECT t.raises(format($$SELECT debt_link_get('%s', 'DDDDDDDDDDDDDDDDDDDDDD')$$, :'cq'), 'customer_not_found');
RESET ROLE;
