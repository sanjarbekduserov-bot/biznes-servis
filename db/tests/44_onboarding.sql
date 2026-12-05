-- 057: boshlang'ich yo'riqnoma — qadamlar haqiqiy ma'lumotdan aniqlanadi, boshqa do'kon ta'sir qilmaydi, yashirish.
SELECT (admin_create_tenant('{"slug":"bosh-o","name":"Yangi","modules":["shop"],"owner":{"name":"Olim","phone":"+998903333571","pin_hash":"x"}}')->>'tenant_id') AS tn \gset
SELECT id AS un FROM users WHERE phone = '+998903333571' \gset

SET ROLE app_user;
SELECT t.ctx(:'tn', :'un');
SELECT onboarding_status() AS s \gset
SELECT t.eq((:'s'::jsonb->'done'->>'products')::boolean, false, 'tovar yo''q (boshqa do''konlarda bor)');
SELECT t.eq((:'s'::jsonb->'done'->>'users_more')::boolean, false, 'faqat egasi');
SELECT t.eq((:'s'::jsonb->>'hidden')::boolean, false, 'yashirilmagan');
SELECT (create_product('{"code":"B1","name":"Choy","sell_price":20000,"buy_price":15000,"initial_stock":5}')->>'id') AS pb \gset
SELECT create_sale(jsonb_build_object('payment_type', 'naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', :'pb', 'qty', 1))));
SELECT create_user('{"name":"Kassir","phone":"+998903333572","role":"cashier","pin_hash":"x"}');
SELECT update_tenant_texts('{"pay_card":"8600 1111 2222 3333"}');
SELECT onboarding_status() AS s \gset
SELECT t.eq((:'s'::jsonb->'done'->>'products')::boolean, true, 'tovar bor');
SELECT t.eq((:'s'::jsonb->'done'->>'sales')::boolean, true, 'sotuv bor');
SELECT t.eq((:'s'::jsonb->'done'->>'users_more')::boolean, true, 'xodim bor');
SELECT t.eq((:'s'::jsonb->'done'->>'pay_card')::boolean, true, 'karta bor');
SELECT onboarding_hide(true);
SELECT t.eq((onboarding_status()->>'hidden')::boolean, true, 'yashirildi');
SELECT onboarding_hide(false);
SELECT t.eq((onboarding_status()->>'hidden')::boolean, false, 'qayta ko''rinadi');
RESET ROLE;
