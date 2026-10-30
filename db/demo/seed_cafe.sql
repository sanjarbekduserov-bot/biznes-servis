-- Namunaviy kafe (restoran moduli, 015): masalliqlar, retseptli taomlar, stollar, ofitsiant va oshpaz,
-- bitta ochiq buyurtma (oshxonada). Bir marta ishlaydi: "kafe" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "kafe"; egasi +998900000011 / 1111, ofitsiant +998900000012 / 2222, oshpaz +998900000013 / 3333.
-- PIN xeshlari: demo.h_owner, demo.h_cashier, demo.h_staff (apps/api/scripts/demo-seed.ts).
DO $cafe$
DECLARE
  t uuid; owner uuid; waiter uuid; cook uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  p record; ids jsonb := '{}'::jsonb; d record; tbl uuid; o jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'kafe') THEN
    RAISE NOTICE 'kafe allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;

  t := (admin_create_tenant(jsonb_build_object('slug','kafe','name','Demo kafe','plan','pilot',
        'modules', jsonb_build_array('shop','restaurant','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000011','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000011';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  UPDATE tenants SET settings = settings || '{"service_pct": 10}' WHERE id = t;
  waiter := (create_user(jsonb_build_object('name','Doniyor (ofitsiant)','phone','+998900000012','role','waiter','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  cook := (create_user(jsonb_build_object('name','Bahodir (oshpaz)','phone','+998900000013','role','cook','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;

  -- Masalliqlar (ombor) va ichimliklar
  FOR p IN SELECT * FROM (VALUES
    ('M01','Guruch (lazer)','Masalliqlar','kg',18000,22000,40),
    ('M02','Mol go''shti','Masalliqlar','kg',95000,110000,25),
    ('M03','Qo''y go''shti','Masalliqlar','kg',110000,125000,15),
    ('M04','Sabzi','Masalliqlar','kg',4000,6000,30),
    ('M05','Piyoz','Masalliqlar','kg',3000,5000,30),
    ('M06','Paxta yog''i','Masalliqlar','litr',19000,23000,20),
    ('M07','Un','Masalliqlar','kg',7500,9000,50),
    ('M08','Choy (ko''k)','Masalliqlar','kg',90000,120000,3),
    ('I01','Coca-Cola 1 l','Ichimliklar','dona',9000,14000,48),
    ('I02','Suv 0,5 l','Ichimliklar','dona',2000,5000,60)
  ) AS x(code, name, cat, unit, buy, sell, stock) LOOP
    ids := ids || jsonb_build_object(p.code, create_product(jsonb_build_object('code', p.code, 'name', p.name, 'category', p.cat,
      'unit', p.unit, 'buy_price', p.buy, 'sell_price', p.sell, 'initial_stock', p.stock, 'min_stock', 2))->>'id');
  END LOOP;

  -- Taomlar: retsept bo'yicha (qoldig'i yuritilmaydi, masalliqlar ayiriladi)
  FOR d IN SELECT * FROM (VALUES
    ('F01','Palov','Taomlar',35000, '[["M01",0.15],["M02",0.08],["M04",0.1],["M05",0.03],["M06",0.03]]'),
    ('F02','Lag''mon','Taomlar',30000, '[["M07",0.15],["M02",0.07],["M05",0.03],["M06",0.02]]'),
    ('F03','Manti (5 dona)','Taomlar',28000, '[["M07",0.12],["M03",0.1],["M05",0.06]]'),
    ('F04','Shashlik (sixda)','Taomlar',22000, '[["M03",0.12],["M05",0.03]]'),
    ('F05','Somsa','Non va somsa',8000, '[["M07",0.06],["M03",0.04],["M05",0.02]]'),
    ('F06','Choy (choynak)','Ichimliklar',5000, '[["M08",0.005]]')
  ) AS x(code, name, cat, sell, recipe) LOOP
    ids := ids || jsonb_build_object(d.code, create_product(jsonb_build_object('code', d.code, 'name', d.name, 'category', d.cat,
      'unit', 'dona', 'buy_price', 0, 'sell_price', d.sell))->>'id');
    PERFORM set_recipe(jsonb_build_object('id', ids->>d.code, 'track_stock', false, 'items',
      (SELECT jsonb_agg(jsonb_build_object('ingredient_id', ids->>(e->>0), 'qty', (e->>1)::numeric)) FROM jsonb_array_elements(d.recipe::jsonb) e)));
  END LOOP;

  -- Stollar
  FOR p IN SELECT * FROM (VALUES ('1','Zal',4,1),('2','Zal',4,2),('3','Zal',4,3),('4','Zal',6,4),('5','Zal',6,5),
                                 ('6','Zal',8,6),('7','Zal',2,7),('8','Zal',2,8),('Ayvon-1','Ayvon',10,1),('Ayvon-2','Ayvon',10,2))
             AS x(name, zone, seats, sort) LOOP
    PERFORM rest_save_table(jsonb_build_object('name', p.name, 'zone', p.zone, 'seats', p.seats, 'sort', p.sort));
  END LOOP;

  -- Ochiq buyurtma: 4-stol, ofitsiant nomidan; bitta taom tayyorlanmoqda
  PERFORM set_config('app.user_id', waiter::text, true);
  SELECT id INTO tbl FROM rest_tables WHERE tenant_id = t AND name = '4';
  o := rest_order_open(jsonb_build_object('table_id', tbl, 'guests', 4));
  PERFORM rest_order_add(jsonb_build_object('order_id', o->>'id', 'items', jsonb_build_array(
    jsonb_build_object('product_id', ids->>'F01', 'qty', 2, 'note', 'go''shti ko''proq'),
    jsonb_build_object('product_id', ids->>'F04', 'qty', 4),
    jsonb_build_object('product_id', ids->>'F06', 'qty', 1),
    jsonb_build_object('product_id', ids->>'I01', 'qty', 2))));
  PERFORM set_config('app.user_id', cook::text, true);
  PERFORM rest_item_set(i.id, 'cooking') FROM rest_order_items i WHERE i.tenant_id = t AND i.product_id = (ids->>'F01')::uuid;
  PERFORM rest_item_set(i.id, 'ready') FROM rest_order_items i WHERE i.tenant_id = t AND i.product_id IN ((ids->>'F06')::uuid, (ids->>'I01')::uuid);
  PERFORM set_config('app.user_id', owner::text, true);
  RAISE NOTICE 'kafe yaratildi: kod "kafe", egasi +998900000011 / 1111';
END $cafe$;
