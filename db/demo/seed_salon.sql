-- Namunaviy salon (xizmat ko'rsatish moduli, 016): ustalar va ulushi, xizmatlar (davomiyligi bilan), sotiladigan mahsulotlar,
-- bugungi navbatlar va bitta ish buyurtmasi. Bir marta ishlaydi: "salon" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "salon"; egasi +998900000021 / 1111, ustalar +998900000022 / 2222 va +998900000023 / 3333.
DO $salon$
DECLARE
  t uuid; owner uuid; m1 uuid; m2 uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  p record; ids jsonb := '{}'::jsonb; b record; oid uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'salon') THEN
    RAISE NOTICE 'salon allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','salon','name','Demo salon','plan','pilot',
        'modules', jsonb_build_array('shop','services','crm','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000021','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000021';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  m1 := (create_user(jsonb_build_object('name','Aziz (usta)','phone','+998900000022','role','master','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  m2 := (create_user(jsonb_build_object('name','Madina (usta)','phone','+998900000023','role','master','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;
  PERFORM svc_save_master(jsonb_build_object('user_id', m1, 'pct', 40));
  PERFORM svc_save_master(jsonb_build_object('user_id', m2, 'pct', 50));

  -- Xizmatlar (qoldig'i yuritilmaydi, davomiyligi bilan) va sotiladigan mahsulotlar
  FOR p IN SELECT * FROM (VALUES
    ('X01','Soch olish (erkaklar)','Xizmatlar',50000,30,false,0),
    ('X02','Soqol olish','Xizmatlar',25000,20,false,0),
    ('X03','Soch turmagi (ayollar)','Xizmatlar',120000,60,false,0),
    ('X04','Soch bo''yash','Xizmatlar',250000,120,false,0),
    ('X05','Manikyur','Xizmatlar',80000,45,false,0),
    ('X06','Fen ta''mirlash','Ta''mir',60000,0,false,0),
    ('S01','Shampun 400 ml','Mahsulotlar',65000,0,true,20),
    ('S02','Soch uchun mum','Mahsulotlar',45000,0,true,15)
  ) AS x(code, name, cat, sell, dur, track, stock) LOOP
    ids := ids || jsonb_build_object(p.code, create_product(jsonb_build_object('code', p.code, 'name', p.name, 'category', p.cat,
      'sell_price', p.sell, 'buy_price', CASE WHEN p.track THEN p.sell * 6 / 10 ELSE 0 END, 'initial_stock', p.stock))->>'id');
    PERFORM set_service_info(jsonb_build_object('id', ids->>p.code, 'duration_min', p.dur, 'track_stock', p.track));
  END LOOP;

  -- Bugungi navbatlar
  FOR b IN SELECT * FROM (VALUES
    ('Bekzod','+998901110022', m1, '10:00', 'X01', 'booked'),
    ('Sardor','+998901110033', m1, '10:30', 'X02', 'booked'),
    ('Javohir', NULL,          m1, '14:00', 'X01', 'booked'),
    ('Nilufar','+998901110044', m2, '11:00', 'X03', 'in_progress'),
    ('Dilnoza','+998901110055', m2, '15:00', 'X05', 'booked')
  ) AS x(cname, phone, master, hhmm, svc, st) LOOP
    oid := (svc_order_save(jsonb_build_object('kind','booking',
      'customer', jsonb_strip_nulls(jsonb_build_object('name', b.cname, 'phone', b.phone)), 'master_id', b.master,
      'start_at', ((today + b.hhmm::time)::timestamp AT TIME ZONE 'Asia/Tashkent'),
      'items', jsonb_build_array(jsonb_build_object('product_id', ids->>b.svc, 'qty', 1))))->>'id')::uuid;
    IF b.st <> 'booked' THEN PERFORM svc_order_status(oid, b.st); END IF;
  END LOOP;

  -- Ish buyurtmasi: fen ta'mirga qabul qilingan
  PERFORM svc_order_save(jsonb_build_object('kind','repair', 'customer', jsonb_build_object('name','Kamola','phone','+998901110066'),
    'master_id', m1, 'item', 'Fen Philips', 'problem', 'Yoqilmayapti, kabeli kuygan',
    'items', jsonb_build_array(jsonb_build_object('product_id', ids->>'X06', 'qty', 1))));
  RAISE NOTICE 'salon yaratildi: kod "salon", egasi +998900000021 / 1111';
END $salon$;
