-- 024: ishlab chiqarish provodkalari — xom ashyo sexga, qo'shimcha xarajat tannarxga, mahsulot omborga;
-- 2010 yopiladi, ombor (2910) = haqiqiy qoldiq qiymati.
SELECT (admin_create_tenant('{"slug":"hisob-p","name":"P sex","modules":["shop","production","accounting"],"owner":{"name":"Pirmat","phone":"+998903333341","pin_hash":"x"}}')->>'tenant_id') AS tp \gset
SELECT id AS up FROM users WHERE phone = '+998903333341' \gset

SET ROLE app_user;
SELECT t.ctx(:'tp', :'up');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_product('{"code":"U1","name":"Un","unit":"kg","sell_price":9000,"buy_price":8000,"initial_stock":100}')->>'id') AS flour \gset
SELECT (create_product('{"code":"N1","name":"Non","sell_price":4000,"buy_price":0}')->>'id') AS bread \gset
SELECT prod_set_bom(format('{"product_id":"%s","items":[{"ingredient_id":"%s","qty":0.25}]}', :'bread', :'flour')::jsonb);
SELECT prod_order_save(format('{"product_id":"%s","qty":100}', :'bread')::jsonb)->>'id' AS o \gset
SELECT prod_order_complete(format('{"id":"%s","produced_qty":100,"extra_cost":10000}', :'o')::jsonb);

CREATE TEMP TABLE tvp AS SELECT * FROM acc_turnover(:'today', :'today');
SELECT t.eq((SELECT turn_dt FROM tvp WHERE code = '2010'), 210000::bigint, 'sexga: xom ashyo 200 000 + qo''shimcha 10 000');
SELECT t.eq((SELECT closing FROM tvp WHERE code = '2010'), 0::bigint, 'sex yopildi — hammasi mahsulotga o''tdi');
SELECT t.eq((SELECT closing FROM tvp WHERE code = '9420'), -10000::bigint, 'qo''shimcha xarajat tannarxga o''tdi');
SELECT t.eq((SELECT closing FROM tvp WHERE code = '2910'),
            (SELECT round(sum(stock * buy_price))::bigint FROM products), 'ombor = haqiqiy qoldiq qiymati (75 kg un + 100 non)');
SELECT t.eq((SELECT sum(closing) FROM tvp), 0::numeric, 'muvozanat');
RESET ROLE;
