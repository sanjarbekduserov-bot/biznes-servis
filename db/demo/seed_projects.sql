-- Namunaviy qurilish firmasi (021): ombordagi materiallar, 4 ta loyiha (jarayonda, muddati o'tgan, rejada, tugallangan),
-- vazifalar, xarajatlar (ombordan material, ish haqi, texnika), mijoz avanslari.
-- Bir marta ishlaydi: "qurilish" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "qurilish"; egasi +998900000071 / 1111, prorablar +998900000072 / 2222 va +998900000073 / 3333.
DO $pj$
DECLARE
  t uuid; owner uuid; f1 uuid; f2 uuid; p1 uuid; p2 uuid; p3 uuid; p4 uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  r record; ids jsonb := '{}'::jsonb; tk uuid; i int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'qurilish') THEN
    RAISE NOTICE 'qurilish allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','qurilish','name','Demo qurilish firmasi','plan','pilot',
        'modules', jsonb_build_array('shop','projects','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000071','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000071';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  f1 := (create_user(jsonb_build_object('name','Rustam aka (prorab)','phone','+998900000072','role','foreman','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  f2 := (create_user(jsonb_build_object('name','Shavkat (prorab)','phone','+998900000073','role','foreman','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;

  -- Ombor: kod, nomi, birlik, tannarx, qoldiq
  FOR r IN SELECT * FROM (VALUES
    ('Q01','Sement M400 (50 kg)','dona',52000,300),
    ('Q02','G''isht (pishgan)','dona',1200,20000),
    ('Q03','Armatura 12 mm','metr',9500,2000),
    ('Q04','Qum','kg',120,40000),
    ('Q05','Shpaklyovka (25 kg)','dona',85000,40),
    ('Q06','Kafel 30×60','metr',95000,120)
  ) AS x(code, name, unit, buy, qty) LOOP
    ids := ids || jsonb_build_object(r.code, create_product(jsonb_build_object('code', r.code, 'name', r.name, 'unit', r.unit, 'category', 'Qurilish materiali',
      'buy_price', r.buy, 'sell_price', round(r.buy * 1.15), 'initial_stock', r.qty, 'min_stock', 10))->>'id');
  END LOOP;

  -- 1. Hovli uy — jarayonda
  p1 := (proj_save(jsonb_build_object('name','Hovli uy, Chilonzor 5-kvartal','client_name','Karimov Anvar','client_phone','+998901112200',
    'address','Chilonzor 5-kv, 14-uy','contract',450000000,'budget',320000000,'start_on', today - 60,'due_on', today + 75,'manager_id', f1))->>'id')::uuid;
  FOR r IN SELECT * FROM (VALUES ('Poydevor',4,'done'),('Devorlar (g''isht terish)',5,'done'),('Tom yopish',3,'doing'),
                                 ('Elektr montaj',2,'todo'),('Suvoq va shpaklyovka',3,'todo'),('Pol va kafel',2,'todo')) AS x(title, w, st) LOOP
    i := i + 1;
    PERFORM proj_task_save(jsonb_build_object('project_id', p1, 'title', r.title, 'weight', r.w, 'status', r.st, 'assignee_id', f1, 'sort', i));
  END LOOP;
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','material', 'product_id', ids->>'Q01', 'qty', 180, 'spent_on', today - 55, 'note', 'Poydevorga'));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','material', 'product_id', ids->>'Q03', 'qty', 1200, 'spent_on', today - 55));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','material', 'product_id', ids->>'Q04', 'qty', 25000, 'spent_on', today - 50));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','material', 'product_id', ids->>'Q02', 'qty', 14000, 'spent_on', today - 35, 'note', 'Devorlar'));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','equipment', 'amount', 6500000, 'spent_on', today - 56, 'note', 'Ekskavator 2 kun'));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','labor', 'amount', 42000000, 'spent_on', today - 30, 'note', 'Brigada: poydevor va devor'));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p1, 'kind','other', 'amount', 3200000, 'spent_on', today - 20, 'note', 'Yuk tashish'));
  PERFORM proj_payment_add(jsonb_build_object('project_id', p1, 'amount', 150000000, 'payment_type','otkazma', 'paid_on', today - 60, 'note', 'Avans'));
  PERFORM proj_payment_add(jsonb_build_object('project_id', p1, 'amount', 100000000, 'payment_type','naqd', 'paid_on', today - 10, 'note', '2-bosqich (devorlar)'));

  -- 2. Ofis ta'miri — muddati o'tgan
  i := 0;
  p2 := (proj_save(jsonb_build_object('name','Ofis ta''miri, Yunusobod','client_name','"Orient Trade" MChJ','client_phone','+998712000000',
    'address','Yunusobod 4-kv, biznes markaz 3-qavat','contract',85000000,'budget',60000000,'start_on', today - 40,'due_on', today - 5,'manager_id', f2))->>'id')::uuid;
  FOR r IN SELECT * FROM (VALUES ('Eski qoplamani olish',1,'done'),('Shpaklyovka',2,'done'),('Kafel (oshxona, hojatxona)',2,'doing'),('Bo''yash',2,'todo')) AS x(title, w, st) LOOP
    i := i + 1;
    PERFORM proj_task_save(jsonb_build_object('project_id', p2, 'title', r.title, 'weight', r.w, 'status', r.st, 'assignee_id', f2, 'sort', i));
  END LOOP;
  PERFORM proj_cost_add(jsonb_build_object('project_id', p2, 'kind','material', 'product_id', ids->>'Q05', 'qty', 24, 'spent_on', today - 30));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p2, 'kind','material', 'product_id', ids->>'Q06', 'qty', 45, 'spent_on', today - 12));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p2, 'kind','labor', 'amount', 18000000, 'spent_on', today - 15, 'note', 'Usta: shpaklyovka'));
  PERFORM proj_payment_add(jsonb_build_object('project_id', p2, 'amount', 40000000, 'payment_type','otkazma', 'paid_on', today - 40, 'note', 'Avans'));

  -- 3. Kvartira — rejada
  p3 := (proj_save(jsonb_build_object('name','Kvartira ta''miri, Mirzo Ulug''bek','client_name','Rahimova Dilnoza','client_phone','+998935556677',
    'address','Buyuk ipak yo''li 45, 12-xonadon','contract',62000000,'budget',45000000,'start_on', today + 7,'due_on', today + 60,'status','planned','manager_id', f2))->>'id')::uuid;
  PERFORM proj_task_save(jsonb_build_object('project_id', p3, 'title', 'O''lchov va smeta', 'status', 'done'));
  PERFORM proj_task_save(jsonb_build_object('project_id', p3, 'title', 'Material buyurtma'));
  PERFORM proj_payment_add(jsonb_build_object('project_id', p3, 'amount', 15000000, 'payment_type','karta', 'paid_on', today - 2, 'note', 'Avans'));

  -- 4. Do'kon fasadi — tugallangan
  p4 := (proj_save(jsonb_build_object('name','Do''kon fasadi, Sergeli','client_name','Toshmatov Bekzod','client_phone','+998977778899',
    'contract',38000000,'budget',28000000,'start_on', today - 90,'due_on', today - 45,'manager_id', f1))->>'id')::uuid;
  PERFORM proj_task_save(jsonb_build_object('project_id', p4, 'title', 'Fasad', 'status', 'done', 'assignee_id', f1));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p4, 'kind','labor', 'amount', 12000000, 'spent_on', today - 50));
  PERFORM proj_cost_add(jsonb_build_object('project_id', p4, 'kind','other', 'amount', 14500000, 'spent_on', today - 70, 'note', 'Kompozit panel (bozordan)'));
  PERFORM proj_payment_add(jsonb_build_object('project_id', p4, 'amount', 38000000, 'payment_type','naqd', 'paid_on', today - 45));
  PERFORM proj_save(jsonb_build_object('id', p4, 'status', 'done'));
  RAISE NOTICE 'qurilish yaratildi: kod "qurilish", egasi +998900000071 / 1111';
END $pj$;
