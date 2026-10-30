-- 018: dori ma'lumoti, retseptli dori faqat retsept bilan (kassa va oflayn ham), jurnal, analoglar, izolyatsiya.
SELECT v AS ta FROM t.ids WHERE k = 'ta' \gset
SELECT v AS ua FROM t.ids WHERE k = 'ua' \gset
SELECT v AS tb FROM t.ids WHERE k = 'tb' \gset
SELECT v AS ub FROM t.ids WHERE k = 'ub' \gset

UPDATE tenants SET modules = ARRAY['shop','pharmacy'] WHERE id = :'ta';

SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT local_day(now(), 'Asia/Tashkent') AS today \gset
SELECT (create_product('{"code":"D01","name":"Paratsetamol 500 mg","sell_price":5000,"buy_price":3000,"initial_stock":50}')->>'id') AS para \gset
SELECT (create_product('{"code":"D02","name":"Panadol 500 mg","sell_price":18000,"buy_price":12000,"initial_stock":20}')->>'id') AS panadol \gset
SELECT (create_product('{"code":"D03","name":"Amoksitsillin 500 mg","sell_price":25000,"buy_price":17000,"initial_stock":30}')->>'id') AS amox \gset
SELECT set_drug_info(format('{"id":"%s","inn":"Paracetamol","manufacturer":"Uzpharm","dosage_form":"tabletka"}', :'para')::jsonb);
SELECT set_drug_info(format('{"id":"%s","inn":"paracetamol","manufacturer":"GSK","dosage_form":"tabletka"}', :'panadol')::jsonb);
SELECT set_drug_info(format('{"id":"%s","inn":"Amoxicillin","rx":true}', :'amox')::jsonb);

-- Analoglar: inn bir xil (katta-kichik harf farqsiz)
SELECT t.eq((SELECT count(*) FROM products WHERE lower(inn) = 'paracetamol'), 2::bigint, 'analoglar');

-- Retseptsiz dori — oddiy sotuv; retseptli — retseptsiz rad
SELECT create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":2}]}', :'para')::jsonb);
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'amox'), 'prescription_required');
SELECT t.raises(format($$SELECT pharm_create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'amox'), 'prescription_required');
SELECT t.raises(format($$SELECT pharm_create_sale('{"payment_type":"naqd","prescription":{"number":"","doctor":"Aliyev"},"items":[{"product_id":"%s","qty":1}]}')$$, :'amox'), 'prescription_invalid');
SELECT t.raises(format($$SELECT pharm_create_sale('{"payment_type":"naqd","prescription":{"number":"12","doctor":"Aliyev","issued_on":"2099-01-01"},"items":[{"product_id":"%s","qty":1}]}')$$, :'amox'), 'prescription_invalid');

-- Retsept bilan — o'tadi va jurnalga yoziladi; takror so'rov — bitta yozuv
SELECT pharm_create_sale(format('{"idempotency_key":"rx-sale-0001","payment_type":"naqd","prescription":{"number":"R-1024","doctor":"Aliyev A.","issued_on":"%s","patient":"Karimov"},"items":[{"product_id":"%s","qty":1},{"product_id":"%s","qty":1}]}',
  :'today', :'amox', :'para')::jsonb) AS s \gset
SELECT t.eq((:'s'::jsonb->>'total')::bigint, 30000::bigint, 'retseptli sotuv');
SELECT t.eq((SELECT doctor FROM pharm_prescriptions WHERE sale_id = (:'s'::jsonb->>'id')::uuid), 'Aliyev A.', 'jurnalda');
SELECT pharm_create_sale(format('{"idempotency_key":"rx-sale-0001","payment_type":"naqd","prescription":{"number":"R-1024","doctor":"Aliyev A.","issued_on":"%s","patient":"Karimov"},"items":[{"product_id":"%s","qty":1},{"product_id":"%s","qty":1}]}',
  :'today', :'amox', :'para')::jsonb);
SELECT t.eq((SELECT count(*) FROM pharm_prescriptions), 1::bigint, 'takror — bitta yozuv');
-- Bayroq tranzaksiya oxirigacha qolmaydi: keyingi retseptsiz sotuv yana rad
SELECT t.raises(format($$SELECT create_sale('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}')$$, :'amox'), 'prescription_required');

-- Modul o'chiq do'konda rx tekshirilmaydi (oddiy do'kon), set_drug_info — yopiq
RESET ROLE;
UPDATE tenants SET modules = ARRAY['shop'] WHERE id = :'ta';
SET ROLE app_user;
SELECT t.ctx(:'ta', :'ua');
SELECT t.eq((create_sale(format('{"payment_type":"naqd","items":[{"product_id":"%s","qty":1}]}', :'amox')::jsonb)->>'total')::bigint, 25000::bigint, 'modulsiz — cheklov yo''q');
SELECT t.raises(format($$SELECT set_drug_info('{"id":"%s","rx":false}')$$, :'amox'), 'module_disabled');

-- Izolyatsiya
SELECT t.ctx(:'tb', :'ub');
SELECT t.eq((SELECT count(*) FROM pharm_prescriptions), 0::bigint, 'B retseptlarni ko''rmaydi');
RESET ROLE;
