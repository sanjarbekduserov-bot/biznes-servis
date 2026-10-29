-- 3-bosqich: Google Sheets nusxasi — fayl ulash, varaqlar ma'lumoti (worker), navbat, formula himoyasi, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset
UPDATE tenants SET modules = '{shop,staff,crm}', status = 'active' WHERE id IN (:'ta', :'tb');

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT t.raises($$SELECT sheets_link('shop', 'not-a-sheet')$$, 'invalid_sheet');
SELECT t.eq(sheets_link('shop', 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ab/edit#gid=0')->>'spreadsheet_id',
  '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ab', 'havoladan ID');
SELECT sheets_link('staff', '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-cd');
SELECT sheets_link('crm', '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ef');
-- Formula ko'rinishidagi nom
SELECT create_product('{"code":"F1","name":"=HYPERLINK(\"x\")","sell_price":1000,"initial_stock":1}');
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM sheets_links), 0::bigint, 'B A fayllarini ko''rmaydi');
RESET ROLE;

SET ROLE app_worker;
SELECT sheets_rows(:'ta', 'shop') AS shop \gset
SELECT t.eq((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(:'shop'::jsonb) k), ARRAY['Kirimlar','Qarzlar','Sotuvlar','Tovarlar'], 'do''kon varaqlari');
SELECT t.eq(jsonb_array_length(:'shop'::jsonb->'Sotuvlar') > 1, true, 'sotuvlar bor');
SELECT t.eq(jsonb_array_length(:'shop'::jsonb->'Qarzlar') > 1, true, 'qarzlar bor');
SELECT t.eq((SELECT count(*) FROM jsonb_array_elements(:'shop'::jsonb->'Tovarlar') r WHERE r->>1 = '''=HYPERLINK("x")'), 1::bigint, 'formula ekranlandi');
SELECT t.eq(jsonb_array_length(sheets_rows(:'ta', 'staff')->'Davomat') > 1, true, 'davomat bor');
SELECT t.eq(jsonb_array_length(sheets_rows(:'ta', 'crm')->'Buyurtmalar') > 1, true, 'buyurtmalar bor');
SELECT t.eq(jsonb_array_length(sheets_rows(:'tb', 'shop')->'Sotuvlar'), 1, 'B: faqat sarlavha');

-- Navbat: 3 fayl olinadi, qayta so'ralsa — hech biri (2 daqiqa kutiladi)
SELECT t.eq((SELECT count(*) FROM sheets_claim(10)), 3::bigint, 'navbatdan olindi');
SELECT t.eq((SELECT count(*) FROM sheets_claim(10)), 0::bigint, 'qayta olinmaydi');
SELECT sheets_done(:'ta', 'shop', now() + interval '1 second', NULL);
SELECT sheets_done(:'ta', 'staff', now(), 'Ruxsat yo''q');
SELECT t.eq((SELECT dirty FROM sheets_links WHERE tenant_id = :'ta' AND module = 'shop'), false, 'yangilandi');
SELECT t.eq((SELECT dirty FROM sheets_links WHERE tenant_id = :'ta' AND module = 'staff'), true, 'xato — navbatda qoladi');
SELECT sheets_touch(:'ta');
SELECT t.eq((SELECT dirty FROM sheets_links WHERE tenant_id = :'ta' AND module = 'shop'), true, 'hodisadan keyin yana navbatda');
SELECT sheets_daily_refresh();
RESET ROLE;
