-- Namunaviy nonvoyxona (019): xom ashyo (un, shakar, xamirturush, yog', tuz, tuxum), texnologik kartalar (non, bulochka, tort),
-- bajarilgan, jarayondagi va xom ashyosi yetmaydigan rejadagi buyurtmalar, tayyor nondan sotuv.
-- Bir marta ishlaydi: "nonvoyxona" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "nonvoyxona"; egasi +998900000051 / 1111, sotuvchi (kassir) +998900000052 / 2222.
DO $pr$
DECLARE
  t uuid; owner uuid; seller uuid; o uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  p record; ids jsonb := '{}'::jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'nonvoyxona') THEN
    RAISE NOTICE 'nonvoyxona allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','nonvoyxona','name','Demo nonvoyxona','plan','pilot',
        'modules', jsonb_build_array('shop','production','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000051','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000051';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  seller := (create_user(jsonb_build_object('name','Malika (sotuvchi)','phone','+998900000052','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;

  -- Xom ashyo: kod, nomi, birlik, kirim narxi, qoldiq
  FOR p IN SELECT * FROM (VALUES
    ('X01','Un (oliy nav)','kg',8000,120),
    ('X02','Shakar','kg',14000,15),
    ('X03','Xamirturush','kg',40000,2),
    ('X04','Sariyog''','kg',90000,6),
    ('X05','Tuz','kg',3000,10),
    ('X06','Tuxum','dona',1500,40)
  ) AS x(code, name, unit, buy, qty) LOOP
    ids := ids || jsonb_build_object(p.code, create_product(jsonb_build_object('code', p.code, 'name', p.name, 'unit', p.unit,
      'category', 'Xom ashyo', 'buy_price', p.buy, 'sell_price', p.buy, 'initial_stock', p.qty, 'min_stock', 1))->>'id');
  END LOOP;
  -- Tayyor mahsulot: tannarxi ishlab chiqarishdan keladi
  FOR p IN SELECT * FROM (VALUES ('M01','Non (patir)',5000), ('M02','Bulochka',3000), ('M03','Tort "Napoleon"',120000))
    AS x(code, name, sell) LOOP
    ids := ids || jsonb_build_object(p.code, create_product(jsonb_build_object('code', p.code, 'name', p.name,
      'category', 'Tayyor mahsulot', 'buy_price', 0, 'sell_price', p.sell))->>'id');
  END LOOP;

  -- Texnologik kartalar (1 dona uchun)
  PERFORM prod_set_bom(jsonb_build_object('product_id', ids->>'M01', 'items', jsonb_build_array(
    jsonb_build_object('ingredient_id', ids->>'X01', 'qty', 0.3), jsonb_build_object('ingredient_id', ids->>'X03', 'qty', 0.005),
    jsonb_build_object('ingredient_id', ids->>'X05', 'qty', 0.005))));
  PERFORM prod_set_bom(jsonb_build_object('product_id', ids->>'M02', 'items', jsonb_build_array(
    jsonb_build_object('ingredient_id', ids->>'X01', 'qty', 0.1), jsonb_build_object('ingredient_id', ids->>'X02', 'qty', 0.02),
    jsonb_build_object('ingredient_id', ids->>'X04', 'qty', 0.01), jsonb_build_object('ingredient_id', ids->>'X06', 'qty', 0.2))));
  PERFORM prod_set_bom(jsonb_build_object('product_id', ids->>'M03', 'items', jsonb_build_array(
    jsonb_build_object('ingredient_id', ids->>'X01', 'qty', 0.6), jsonb_build_object('ingredient_id', ids->>'X02', 'qty', 0.4),
    jsonb_build_object('ingredient_id', ids->>'X04', 'qty', 0.3), jsonb_build_object('ingredient_id', ids->>'X06', 'qty', 6))));

  -- Ertalabki partiya: 200 non rejalashtirildi, 196 chiqdi, ish haqi va gaz 60 000
  o := (prod_order_save(jsonb_build_object('product_id', ids->>'M01', 'qty', 200, 'due_on', today, 'note', 'Ertalabki partiya'))->>'id')::uuid;
  PERFORM prod_order_status(o, 'in_progress');
  PERFORM prod_order_complete(jsonb_build_object('id', o, 'produced_qty', 196, 'extra_cost', 60000));
  -- 2 ta tort — tayyor
  o := (prod_order_save(jsonb_build_object('product_id', ids->>'M03', 'qty', 2, 'due_on', today))->>'id')::uuid;
  PERFORM prod_order_complete(jsonb_build_object('id', o, 'produced_qty', 2, 'extra_cost', 20000));
  -- Bulochka — jarayonda
  o := (prod_order_save(jsonb_build_object('product_id', ids->>'M02', 'qty', 100, 'due_on', today, 'note', 'Tushlikka'))->>'id')::uuid;
  PERFORM prod_order_status(o, 'in_progress');
  -- Ertangi to'y buyurtmasi: 10 tort — tuxum yetmaydi
  PERFORM prod_order_save(jsonb_build_object('product_id', ids->>'M03', 'qty', 10, 'due_on', today + 1, 'note', 'To''y buyurtmasi'));

  -- Sotuvlar: non tannarxidan foyda
  PERFORM set_config('app.user_id', seller::text, true);
  PERFORM create_sale(jsonb_build_object('payment_type','naqd', 'items', jsonb_build_array(jsonb_build_object('product_id', ids->>'M01', 'qty', 40))));
  PERFORM create_sale(jsonb_build_object('payment_type','karta', 'items', jsonb_build_array(jsonb_build_object('product_id', ids->>'M03', 'qty', 1))));
  PERFORM set_config('app.user_id', owner::text, true);
  RAISE NOTICE 'nonvoyxona yaratildi: kod "nonvoyxona", egasi +998900000051 / 1111';
END $pr$;
