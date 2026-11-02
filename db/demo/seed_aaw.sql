-- Demo: avtoservis (062, kod "sto"), buyurtma sexi (063, kod "atelye"), suv yetkazish (064, kod "suv").
-- STO: egasi +998900000281 / 1111, kassir +998900000282 / 2222, mexanik +998900000283 / 2222.
-- Atelye: egasi +998900000291 / 1111, kassir +998900000292 / 2222, usta +998900000293 / 2222.
-- Suv: egasi +998900000301 / 1111, kassir +998900000302 / 2222, kuryer +998900000303 / 2222.
DO $aaw$
DECLARE
  t uuid; owner uuid; desk uuid; w1 uuid; w2 uuid; r record; o uuid; c uuid; pp uuid[] := '{}'; i int; left_s bigint;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  -- ---------------------------------------------------------------- avtoservis
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'sto') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','sto','name','Demo STO "Usta Avto"','plan','pilot','modules', jsonb_build_array('autoservice','shop','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000281','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000281';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Sardor (qabul)','phone','+998900000282','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    w1 := (create_user(jsonb_build_object('name','Ilhom (mexanik)','phone','+998900000283','role','master','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    FOR r IN SELECT * FROM (VALUES ('M01','Moy 5W-30, 1 l',85000,62000,40),('F01','Moy filtri',45000,28000,15),('F02','Havo filtri',60000,38000,12),('T01','Tormoz kolodkasi',220000,160000,8),('S01','Sham (komplekt)',120000,85000,10),('A01','Antifriz, 1 l',35000,22000,20)) AS x(cd, n, sp, bp, st) LOOP
      pp := pp || (create_product(jsonb_build_object('code', r.cd, 'name', r.n, 'category', 'Ehtiyot qism', 'sell_price', r.sp, 'buy_price', r.bp, 'initial_stock', r.st, 'min_stock', 3))->>'id')::uuid;
    END LOOP;
    PERFORM set_config('app.user_id', desk::text, true);
    FOR r IN SELECT * FROM (VALUES
      ('01A123BC','Cobalt','Aziz Karimov','+998901270001',85400,'Moy almashtirish','Moy almashtirish',60000,1,4,2,'issued'),
      ('10C789DE','Malibu','Rustam Aliyev','+998901270003',64200,'Tormoz g''ijirlaydi','Tormoz kolodkasi almashtirish',150000,4,1,3,'issued'),
      ('01D111EF','Spark','Dilnoza Ergasheva','+998901270004',120300,'Dvigatel titraydi','Sham almashtirish, sozlash',120000,5,1,1,'ready'),
      ('30F333GH','Gentra','Bekzod Umarov','+998901270006',45900,'Moy va filtr','Moy almashtirish',60000,1,4,0,'repair'),
      ('01H555IJ','Captiva','Jasur Toshev','+998901270009',98000,'Sovutish tizimi','Antifriz almashtirish',80000,6,5,0,'received')) AS x(pl, m, ow, ph, km, cmp, wn, wp, pi, pq, ago, st) LOOP
      o := (as_order_create(jsonb_build_object('plate', r.pl, 'model', r.m, 'owner_name', r.ow, 'phone', r.ph, 'mileage', r.km, 'complaint', r.cmp, 'mechanic_id', w1))->>'id')::uuid;
      UPDATE as_orders SET created_at = now() - make_interval(days => r.ago, hours => 3) WHERE tenant_id = t AND id = o;
      PERFORM as_line_add(jsonb_build_object('order_id', o, 'name', r.wn, 'price', r.wp));
      PERFORM as_line_add(jsonb_build_object('order_id', o, 'product_id', pp[r.pi], 'qty', r.pq));
      IF r.st IN ('repair', 'ready', 'issued') THEN PERFORM as_status(jsonb_build_object('id', o, 'status', 'repair')); END IF;
      IF r.st IN ('ready', 'issued') THEN PERFORM as_status(jsonb_build_object('id', o, 'status', 'ready')); END IF;
      IF r.st = 'issued' THEN
        SELECT works_total + parts_total INTO left_s FROM as_orders WHERE tenant_id = t AND id = o;
        PERFORM as_pay(jsonb_build_object('order_id', o, 'amount', left_s, 'payment_type', 'naqd'));
        PERFORM as_status(jsonb_build_object('id', o, 'status', 'issued', 'next_service_on', today + 5 - r.ago));
      END IF;
    END LOOP;
  ELSE
    RAISE NOTICE 'sto allaqachon bor — o''tkazib yuborildi';
  END IF;

  -- ---------------------------------------------------------------- buyurtma sexi
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'atelye') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','atelye','name','Demo atelye "Nafis"','plan','pilot','modules', jsonb_build_array('atelier','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000291','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000291';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Nodira (kassir)','phone','+998900000292','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    w1 := (create_user(jsonb_build_object('name','Gulnora (usta)','phone','+998900000293','role','master','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    PERFORM set_config('app.user_id', desk::text, true);
    FOR r IN SELECT * FROM (VALUES
      ('Dilnoza Rahimova','+998901280001','Atlas ko''ylak',650000,200000,7,'work','{"Ko''krak":"92","Bel":"70","Bo''y":"165"}'),
      ('Madina Yusupova','+998901280002','Kelin libosi',3500000,1500000,20,'fitting','{"Ko''krak":"88","Bel":"64","Son":"94"}'),
      ('Zarina Ismoilova','+998901280003','Maktab formasi (2 ta)',480000,480000,1,'ready','{"Bel":"58","Bo''y":"140"}'),
      ('Nargiza Sobirova','+998901280004','Parda tikish',900000,300000,-2,'work','{"Eni":"320","Bo''yi":"270"}'),
      ('Feruza Tursunova','+998901280005','Palto',1200000,0,12,'new','{"Ko''krak":"96","Yelka":"42"}')) AS x(n, ph, ti, pr, pre, due, st, m) LOOP
      o := (at_order_create(jsonb_build_object('customer', jsonb_build_object('name', r.n, 'phone', r.ph, 'measurements', r.m::jsonb), 'title', r.ti, 'price', r.pr,
            'due_on', today + greatest(r.due, 0), 'master_id', w1, 'prepay', r.pre, 'payment_type', 'naqd'))->>'id')::uuid;
      IF r.due < 0 THEN UPDATE at_orders SET due_on = today + r.due WHERE tenant_id = t AND id = o; END IF;
      IF r.st IN ('work', 'fitting', 'ready') THEN PERFORM at_status(jsonb_build_object('id', o, 'status', 'work')); END IF;
      IF r.st = 'fitting' THEN PERFORM at_status(jsonb_build_object('id', o, 'status', 'fitting')); END IF;
      IF r.st = 'ready' THEN PERFORM at_status(jsonb_build_object('id', o, 'status', 'ready')); END IF;
      IF r.pre > 0 THEN PERFORM at_cost_add(jsonb_build_object('order_id', o, 'name', 'Mato', 'amount', r.pr / 4, 'method', 'naqd')); END IF;
    END LOOP;
  ELSE
    RAISE NOTICE 'atelye allaqachon bor — o''tkazib yuborildi';
  END IF;

  -- ---------------------------------------------------------------- suv yetkazish
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'suv') THEN
    t := (admin_create_tenant(jsonb_build_object('slug','suv','name','Demo suv "Toza Buloq"','plan','pilot','modules', jsonb_build_array('water','staff'), 'subscription_until', today + 90,
          'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000301','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
    SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000301';
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
    desk := (create_user(jsonb_build_object('name','Malika (operator)','phone','+998900000302','role','cashier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    w1 := (create_user(jsonb_build_object('name','Doniyor (kuryer)','phone','+998900000303','role','courier','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
    PERFORM wd_settings_save('{"price":18000,"interval_days":7}');
    PERFORM set_config('app.user_id', desk::text, true);
    i := 0;
    FOR r IN SELECT * FROM (VALUES ('Ofis "Mega"','+998901290001','Chilonzor 5-kvartal',NULL,3,5,2),('Kafe "Bahor"','+998901290002','Yunusobod 12',15000,5,4,2),('Karim aka','+998901290003','Sergeli 7, 14-uy',NULL,2,12,1),
      ('Sartaroshxona "Stil"','+998901290004','Chilonzor 19',NULL,1,9,0),('Maktab 45','+998901290005','Yashnobod',14000,10,3,0),('Dilshod','+998901290006','Olmazor 3',NULL,2,1,2)) AS x(n, ph, ad, pr, q, ago, bk) LOOP
      i := i + 1;
      c := (wd_client_save(jsonb_build_object('name', r.n, 'phone', r.ph, 'address', r.ad, 'price', r.pr))->>'id')::uuid;
      o := (wd_order_create(jsonb_build_object('client_id', c, 'qty', r.q, 'courier_id', w1))->>'id')::uuid;
      PERFORM set_config('app.user_id', w1::text, true);
      PERFORM wd_deliver(jsonb_build_object('id', o, 'bottles_back', r.bk, 'cash', CASE WHEN i % 3 = 0 THEN 0 ELSE r.q * coalesce(r.pr, 18000) END));
      PERFORM set_config('app.user_id', desk::text, true);
      UPDATE wd_orders SET created_at = now() - make_interval(days => r.ago), done_at = now() - make_interval(days => r.ago) WHERE tenant_id = t AND id = o;
      UPDATE wd_payments SET created_at = now() - make_interval(days => r.ago) WHERE tenant_id = t AND order_id = o;
    END LOOP;
    SELECT id INTO c FROM wd_clients WHERE tenant_id = t AND phone = '+998901290001';
    PERFORM wd_order_create(jsonb_build_object('client_id', c, 'qty', 4, 'courier_id', w1, 'note', '3-qavat'));
    SELECT id INTO c FROM wd_clients WHERE tenant_id = t AND phone = '+998901290005';
    PERFORM wd_order_create(jsonb_build_object('client_id', c, 'qty', 10));
    PERFORM set_config('app.user_id', owner::text, true);
    PERFORM wd_handover(jsonb_build_object('courier_id', w1, 'amount', 100000));
  ELSE
    RAISE NOTICE 'suv allaqachon bor — o''tkazib yuborildi';
  END IF;
END $aaw$;
