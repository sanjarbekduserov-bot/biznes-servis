-- Namunaviy ulgurji ombor (017): tovarlar, narx turlari (Ulgurji, Yirik ulgurji), mijozlar (narx turi, limit, qarz),
-- savdo agenti va buyurtmalar. Bir marta ishlaydi: "ulgurji" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "ulgurji"; egasi +998900000031 / 1111, agent +998900000032 / 2222, omborchi (kassir) +998900000033 / 3333.
DO $ws$
DECLARE
  t uuid; owner uuid; agent uuid; keeper uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  p record; c record; ids jsonb := '{}'::jsonb; l1 uuid; l2 uuid; cid uuid; custs jsonb := '{}'::jsonb; o jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'ulgurji') THEN
    RAISE NOTICE 'ulgurji allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','ulgurji','name','Demo ulgurji ombor','plan','pilot',
        'modules', jsonb_build_array('shop','wholesale','crm','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000031','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000031';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  agent := (create_user(jsonb_build_object('name','Botir (agent)','phone','+998900000032','role','agent','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  keeper := (create_user(jsonb_build_object('name','Anvar (omborchi)','phone','+998900000033','role','cashier','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;

  FOR p IN SELECT * FROM (VALUES
    ('U01','Un oliy nav 50 kg','Un va yorma',330000,400000,120),
    ('U02','Shakar 50 kg','Shakar',520000,600000,80),
    ('U03','Guruch lazer 25 kg','Un va yorma',420000,500000,60),
    ('U04','Paxta yog''i 5 l','Yog''',95000,115000,200),
    ('U05','Makaron (quti, 20 dona)','Makaron',110000,135000,90),
    ('U06','Choy ko''k (quti, 40 dona)','Choy',300000,360000,40),
    ('U07','Tuz 1 kg (qop, 25 dona)','Ziravor',45000,60000,70)
  ) AS x(code, name, cat, buy, sell, stock) LOOP
    ids := ids || jsonb_build_object(p.code, create_product(jsonb_build_object('code', p.code, 'name', p.name, 'category', p.cat,
      'unit', 'dona', 'buy_price', p.buy, 'sell_price', p.sell, 'initial_stock', p.stock, 'min_stock', 10))->>'id');
  END LOOP;

  -- Narx turlari: chakanadan 8% va 12% arzon (100 so'mga yaxlitlangan)
  l1 := (ws_save_price_list('{"name":"Ulgurji"}')->>'id')::uuid;
  l2 := (ws_save_price_list('{"name":"Yirik ulgurji"}')->>'id')::uuid;
  PERFORM ws_set_prices(jsonb_build_object('list_id', l1, 'items', (SELECT jsonb_agg(jsonb_build_object('product_id', id, 'price', round(sell_price * 0.92 / 100) * 100))
    FROM products WHERE tenant_id = t)));
  PERFORM ws_set_prices(jsonb_build_object('list_id', l2, 'items', (SELECT jsonb_agg(jsonb_build_object('product_id', id, 'price', round(sell_price * 0.88 / 100) * 100))
    FROM products WHERE tenant_id = t)));

  -- Mijozlar (do'konlar): narx turi va limit; ba'zilarida qarz
  FOR c IN SELECT * FROM (VALUES
    ('Baraka market','+998901230001','l2',30000000,'U02',10),
    ('Oila do''koni','+998901230002','l1',10000000,'U01',8),
    ('Mahalla minimarket','+998901230003','l1',5000000,'U04',30),
    ('Sardor (chakana)','+998901230004',NULL,NULL,NULL,0)
  ) AS x(name, phone, lst, lim, debt_code, debt_qty) LOOP
    cid := (create_sale(jsonb_build_object('payment_type','naqd','customer', jsonb_build_object('name', c.name, 'phone', c.phone),
      'items', jsonb_build_array(jsonb_build_object('product_id', ids->>'U07', 'qty', 1))))->>'customer_id')::uuid;
    custs := custs || jsonb_build_object(c.name, cid);
    IF c.lst IS NOT NULL THEN
      PERFORM ws_set_customer_terms(jsonb_build_object('customer_id', cid, 'price_list_id', CASE c.lst WHEN 'l1' THEN l1 ELSE l2 END, 'credit_limit', c.lim));
    END IF;
    IF c.debt_code IS NOT NULL THEN
      PERFORM create_sale(jsonb_build_object('payment_type','nasiya','customer', jsonb_build_object('id', cid),
        'items', jsonb_build_array(jsonb_build_object('product_id', ids->>c.debt_code, 'qty', c.debt_qty))));
    END IF;
  END LOOP;

  -- Buyurtmalar: agentdan ikkita yangi, bittasi yig'ilmoqda
  PERFORM set_config('app.user_id', agent::text, true);
  PERFORM ws_order_save(jsonb_build_object('customer', jsonb_build_object('id', custs->>'Baraka market'), 'deliver_on', today + 1,
    'address', 'Chilonzor, 9-kvartal', 'items', jsonb_build_array(
      jsonb_build_object('product_id', ids->>'U01', 'qty', 10), jsonb_build_object('product_id', ids->>'U02', 'qty', 5),
      jsonb_build_object('product_id', ids->>'U04', 'qty', 20))));
  PERFORM ws_order_save(jsonb_build_object('customer', jsonb_build_object('id', custs->>'Mahalla minimarket'), 'deliver_on', today + 1,
    'address', 'Yunusobod, 4-mavze', 'items', jsonb_build_array(
      jsonb_build_object('product_id', ids->>'U05', 'qty', 5), jsonb_build_object('product_id', ids->>'U06', 'qty', 2),
      jsonb_build_object('product_id', ids->>'U07', 'qty', 4))));
  o := ws_order_save(jsonb_build_object('customer', jsonb_build_object('id', custs->>'Oila do''koni'), 'deliver_on', today,
    'address', 'Sergeli', 'items', jsonb_build_array(jsonb_build_object('product_id', ids->>'U03', 'qty', 6), jsonb_build_object('product_id', ids->>'U01', 'qty', 4))));
  PERFORM set_config('app.user_id', keeper::text, true);
  PERFORM ws_order_status((o->>'id')::uuid, 'packing');
  PERFORM set_config('app.user_id', owner::text, true);
  RAISE NOTICE 'ulgurji yaratildi: kod "ulgurji", egasi +998900000031 / 1111';
END $ws$;
