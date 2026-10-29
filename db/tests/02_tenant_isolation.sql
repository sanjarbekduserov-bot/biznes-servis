-- Mijozlar bir-birining ma'lumotini ko'ra olmasligi (TZ 6.1, 8.3).
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

SET ROLE app_user;

-- A mijozida tovar va sotuv bor (01-testdan). B kontekstida — hech narsa ko'rinmaydi.
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM products), 0::bigint, 'B A ning tovarlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM sales), 0::bigint, 'B A ning sotuvlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM customers), 0::bigint, 'B A ning mijozlarini ko''rmaydi');
SELECT t.eq((SELECT count(*) FROM audit_log), 1::bigint, 'B faqat o''z auditini ko''radi');
SELECT t.eq((SELECT count(*) FROM tenants), 1::bigint, 'B faqat o''zini ko''radi');
SELECT t.eq((SELECT count(*) FROM users), 1::bigint, 'B faqat o''z foydalanuvchilarini ko''radi');

-- B A ning tovar ID'si bilan sotmoqchi — tovar "topilmaydi"
SELECT (SELECT id FROM products WHERE code = 'N1') AS none \gset
RESET ROLE;
SELECT id AS pa FROM products WHERE tenant_id = :'ta' AND code = 'N1' \gset
SET ROLE app_user;
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'pa'), 'product_not_found');

-- B A nomidan qator yozolmaydi (WITH CHECK)
SELECT t.raises(format($$INSERT INTO products (tenant_id, code, name, sell_price) VALUES ('%s', 'X', 'X', 1)$$, :'ta'),
  'new row violates row-level security');
-- B A ning tovarini o'zgartira olmaydi (qator ko'rinmaydi => 0 qator)
UPDATE products SET sell_price = 1 WHERE id = :'pa';
RESET ROLE;
SELECT t.eq((SELECT sell_price FROM products WHERE id = :'pa'), 4000::bigint, 'A tovari o''zgarmagan');
SET ROLE app_user;

-- Kontekstsiz — hech narsa ko'rinmaydi va yozib bo'lmaydi
SELECT t.ctx(NULL, NULL);
SELECT t.eq((SELECT count(*) FROM products), 0::bigint, 'kontekstsiz tovar ko''rinmaydi');
SELECT t.eq((SELECT count(*) FROM sales), 0::bigint, 'kontekstsiz sotuv ko''rinmaydi');
SELECT t.raises($$SELECT create_sale('{"payment_type":"naqd","items":[]}')$$, 'no_context');

-- app_user DDL va boshqa xavfli amallarni bajara olmaydi
SELECT t.raises($$DELETE FROM sales$$, 'permission denied');
SELECT t.raises($$CREATE TABLE public.x (id int)$$, 'permission denied');
SELECT t.raises($$ALTER TABLE products DISABLE ROW LEVEL SECURITY$$, 'must be owner');
SELECT t.raises($$SELECT refresh_daily_stats(gen_random_uuid(), current_date)$$, 'permission denied');

-- Obuna to'xtatilgan (readonly) mijoz yozolmaydi, lekin o'qiy oladi
RESET ROLE;
UPDATE tenants SET status = 'readonly' WHERE id = :'tb';
SET ROLE app_user;
SELECT t.ctx(:'tb', :'ub');
SELECT t.raises($$SELECT create_product('{"code":"Z","name":"Z","sell_price":1}')$$, 'tenant_readonly');
SELECT t.eq((SELECT count(*) FROM tenants), 1::bigint, 'readonly mijoz o''qiy oladi');
RESET ROLE;
UPDATE tenants SET status = 'active' WHERE id = :'tb';
