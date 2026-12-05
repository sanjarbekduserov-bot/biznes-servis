-- Namunaviy dorixona (018): dorilar (ta'sir qiluvchi modda, ishlab chiqaruvchi, Rx), analoglar, muddati yaqin va o'tgan partiyalar,
-- bitta retseptli sotuv. Bir marta ishlaydi: "dorixona" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "dorixona"; egasi +998900000041 / 1111, farmatsevt (kassir) +998900000042 / 2222.
DO $ph$
DECLARE
  t uuid; owner uuid; seller uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  p record; ids jsonb := '{}'::jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'dorixona') THEN
    RAISE NOTICE 'dorixona allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','dorixona','name','Demo dorixona','plan','pilot',
        'modules', jsonb_build_array('shop','pharmacy','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000041','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000041';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  seller := (create_user(jsonb_build_object('name','Gulnoza (farmatsevt)','phone','+998900000042','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;

  -- Dorilar: kod, nomi, kategoriya, modda, ishlab chiqaruvchi, shakli, Rx, kirim, sotuv, kirim soni, muddati (bugundan kun)
  FOR p IN SELECT * FROM (VALUES
    ('D001','Paratsetamol 500 mg №10','Og''riq qoldiruvchi','paracetamol','Uzpharm','tabletka 500 mg',false,3000,5000,60,400),
    ('D002','Panadol 500 mg №12','Og''riq qoldiruvchi','paracetamol','GSK','tabletka 500 mg',false,12000,18000,30,25),
    ('D003','Efferalgan 500 mg №16','Og''riq qoldiruvchi','paracetamol','UPSA','eruvchi tabletka',false,15000,22000,20,200),
    ('D004','Nurofen 200 mg №10','Og''riq qoldiruvchi','ibuprofen','Reckitt','tabletka 200 mg',false,21000,30000,25,300),
    ('D005','Ibuprofen 400 mg №20','Og''riq qoldiruvchi','ibuprofen','Uzpharm','tabletka 400 mg',false,6000,9000,40,-10),
    ('D006','Amoksitsillin 500 mg №20','Antibiotiklar','amoxicillin','Nobel','kapsula 500 mg',true,17000,25000,30,500),
    ('D007','Flemoksin solyutab 500 mg №20','Antibiotiklar','amoxicillin','Astellas','tabletka 500 mg',true,52000,68000,15,500),
    ('D008','Sitramon P №10','Og''riq qoldiruvchi','','Uzpharm','tabletka',false,2000,3500,80,365),
    ('D009','Vitamin C 500 mg №30','Vitaminlar','ascorbic acid','Evalar','tabletka 500 mg',false,14000,20000,40,15),
    ('D010','Loratadin 10 mg №10','Allergiyaga qarshi','loratadine','Uzpharm','tabletka 10 mg',false,4000,7000,35,600)
  ) AS x(code, name, cat, inn, man, form, rx, buy, sell, qty, exp_days) LOOP
    ids := ids || jsonb_build_object(p.code, create_product(jsonb_build_object('code', p.code, 'name', p.name, 'category', p.cat,
      'buy_price', p.buy, 'sell_price', p.sell, 'min_stock', 5))->>'id');
    PERFORM set_drug_info(jsonb_build_object('id', ids->>p.code, 'inn', p.inn, 'manufacturer', p.man, 'dosage_form', p.form, 'rx', p.rx));
    PERFORM create_purchase(jsonb_build_object('payment_type','naqd','supplier','Grand Pharm',
      'items', jsonb_build_array(jsonb_build_object('product_id', ids->>p.code, 'qty', p.qty, 'buy_price', p.buy, 'expiry_date', today + p.exp_days))));
  END LOOP;

  -- Retseptli sotuv (jurnalda ko'rinadi) va oddiy sotuvlar
  PERFORM set_config('app.user_id', seller::text, true);
  PERFORM pharm_create_sale(jsonb_build_object('payment_type','naqd',
    'prescription', jsonb_build_object('number','R-2026-0147','doctor','Aliyev A. (12-poliklinika)','issued_on', today,'patient','Karimov B.'),
    'items', jsonb_build_array(jsonb_build_object('product_id', ids->>'D006', 'qty', 1), jsonb_build_object('product_id', ids->>'D010', 'qty', 1))));
  PERFORM create_sale(jsonb_build_object('payment_type','karta', 'items', jsonb_build_array(
    jsonb_build_object('product_id', ids->>'D001', 'qty', 2), jsonb_build_object('product_id', ids->>'D009', 'qty', 1))));
  PERFORM set_config('app.user_id', owner::text, true);
  RAISE NOTICE 'dorixona yaratildi: kod "dorixona", egasi +998900000041 / 1111';
END $ph$;
