-- 054: izohlar, fayllar, tarix — hujjat borligi, o'chirish huquqi, hajm chegarasi, izolyatsiya.
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
SELECT (admin_create_tenant('{"slug":"doc-d","name":"Hujjat","modules":["shop"],"owner":{"name":"Dilshod","phone":"+998903333541","pin_hash":"x"}}')->>'tenant_id') AS td \gset
SELECT id AS ud FROM users WHERE phone = '+998903333541' \gset

SET ROLE app_user;
SELECT t.ctx(:'td', :'ud');
SELECT (create_user('{"name":"Kassir","phone":"+998903333542","role":"cashier","pin_hash":"x"}')->>'id') AS uc \gset
SELECT (create_product('{"code":"DC","name":"Kitob","sell_price":50000,"buy_price":30000}')->>'id') AS pd \gset
SELECT update_product(jsonb_build_object('id', :'pd', 'sell_price', 55000));

SELECT t.raises(format($$SELECT doc_comment_add('{"entity":"product","entity_id":"%s","body":"x"}')$$, :'ud'), 'not_found');
SELECT t.raises(format($$SELECT doc_comment_add('{"entity":"hech","entity_id":"%s","body":"x"}')$$, :'pd'), 'invalid_entity');
SELECT t.raises(format($$SELECT doc_comment_add('{"entity":"product","entity_id":"%s","body":"   "}')$$, :'pd'), 'invalid_comment');
SELECT (doc_comment_add(jsonb_build_object('entity', 'product', 'entity_id', :'pd', 'body', 'Ta''minotchi narxni oshirdi'))->>'id') AS c1 \gset
SELECT (doc_file_add(jsonb_build_object('entity', 'product', 'entity_id', :'pd', 'name', 'narx.pdf', 'mime', 'application/pdf',
          'data', encode('%PDF-1.4 sinov'::bytea, 'base64')))->>'id') AS f1 \gset
SELECT t.eq((SELECT size FROM doc_files WHERE id = :'f1'), 14, 'hajm');

SELECT doc_activity('product', :'pd') AS a \gset
SELECT t.eq(jsonb_array_length(:'a'::jsonb->'comments'), 1, 'izoh');
SELECT t.eq(:'a'::jsonb->'files'->0->>'name', 'narx.pdf', 'fayl');
SELECT t.eq(:'a'::jsonb->'files'->0 ? 'data', false, 'mazmun ro''yxatda yo''q');
SELECT t.eq((SELECT count(*)::int FROM jsonb_array_elements(:'a'::jsonb->'history') h WHERE h->>'action' IN ('product.create', 'product.update', 'doc.file')), 3, 'tarix');

-- Kassir boshqaning izohini o'chira olmaydi; o'zinikini o'chiradi
SELECT t.ctx(:'td', :'uc');
SELECT t.raises(format($$SELECT doc_comment_delete('product', '%s', '%s')$$, :'pd', :'c1'), 'forbidden');
SELECT t.raises(format($$SELECT doc_file_delete('product', '%s', '%s')$$, :'pd', :'f1'), 'forbidden');
SELECT (doc_comment_add(jsonb_build_object('entity', 'product', 'entity_id', :'pd', 'body', 'Qoldiq kam'))->>'id') AS c2 \gset
SELECT doc_comment_delete('product', :'pd', :'c2');
SELECT t.ctx(:'td', :'ud');
SELECT doc_file_delete('product', :'pd', :'f1');
SELECT t.eq((SELECT length(data) FROM doc_files WHERE id = :'f1'), 0, 'mazmun bo''shatildi');
SELECT t.eq(jsonb_array_length(doc_activity('product', :'pd')->'files'), 0, 'fayl o''chdi');
SELECT t.eq(jsonb_array_length(doc_activity('product', :'pd')->'comments'), 1, 'faqat bitta izoh');

SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM doc_comments), 0::bigint, 'B ko''rmaydi');
SELECT t.raises(format($$SELECT doc_activity('product', '%s')$$, :'pd'), 'not_found');
RESET ROLE;
