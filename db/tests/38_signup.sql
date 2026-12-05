-- 050: mijozning o'zi ro'yxatdan o'tishi — faqat app_system, yopiq kodlar, band kod, telefon bo'yicha cheklov, sinov muddati.
SET ROLE app_system;
SELECT t.eq(public_slug_free('mening-dokonim'), true, 'kod bo''sh');
SELECT t.eq(public_slug_free('admin'), false, 'xizmat kodi yopiq');
SELECT t.eq(public_slug_free('A!'), false, 'noto''g''ri kod');
SELECT public_signup('{"slug":"Mening-Dokonim","name":"Mening do''konim","modules":["shop","staff"],"trial_days":14,"industry":"shop",
  "owner":{"name":"Anvar","phone":"+998903333471","pin_hash":"x"}}') AS s \gset
SELECT t.eq((:'s'::jsonb->>'slug'), 'mening-dokonim', 'kod kichik harfda');
SELECT t.eq(public_slug_free('mening-dokonim'), false, 'endi band');
SELECT t.raises($$SELECT public_signup('{"slug":"mening-dokonim","name":"X","modules":["shop"],"trial_days":14,"owner":{"name":"B","phone":"+998903333472","pin_hash":"x"}}')$$, 'slug_taken');
SELECT t.raises($$SELECT public_signup('{"slug":"demo","name":"X","modules":["shop"],"trial_days":14,"owner":{"name":"B","phone":"+998903333472","pin_hash":"x"}}')$$, 'slug_reserved');
SELECT t.raises($$SELECT public_signup('{"slug":"uzoq-sinov","name":"X","modules":["shop"],"trial_days":90,"owner":{"name":"B","phone":"+998903333472","pin_hash":"x"}}')$$, 'validation');
-- Bitta telefon sutkasiga 3 ta
SELECT public_signup('{"slug":"anvar-ikki","name":"2","modules":["shop"],"trial_days":14,"owner":{"name":"Anvar","phone":"+998903333471","pin_hash":"x"}}');
SELECT public_signup('{"slug":"anvar-uch","name":"3","modules":["shop"],"trial_days":14,"owner":{"name":"Anvar","phone":"+998903333471","pin_hash":"x"}}');
SELECT t.raises($$SELECT public_signup('{"slug":"anvar-tort","name":"4","modules":["shop"],"trial_days":14,"owner":{"name":"Anvar","phone":"+998903333471","pin_hash":"x"}}')$$, 'signup_limit');
RESET ROLE;
SELECT t.eq((SELECT (plan, modules, subscription_until = local_day(now(), 'Asia/Tashkent') + 14)::text FROM tenants WHERE slug = 'mening-dokonim'),
  '(pilot,"{shop,staff}",t)', 'pilot, modullar, 14 kun');
SELECT t.eq((SELECT count(*)::int FROM audit_log a JOIN tenants tn ON tn.id = a.tenant_id WHERE tn.slug = 'mening-dokonim' AND a.action = 'tenant.signup'), 1, 'auditda');
-- Mijoz roli (app_user) bu funksiyalarni chaqira olmaydi
SET ROLE app_user;
SELECT t.raises($$SELECT public_slug_free('x-y-z')$$, 'permission denied for function public_slug_free');
RESET ROLE;
