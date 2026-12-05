-- Namunaviy buxgalteriya firmasi (022): 8 ta mijoz korxona (umumiy, aylanma, YaTT), 2 buxgalter, oxirgi 4 oy
-- hisobot kalendari (o'tganlari topshirilgan, 2 ta korxonada kechikkan), abonent to'lovlari va qarzdorlar.
-- Bir marta ishlaydi: "buxgalteriya" bo'lsa hech narsa qilmaydi.
-- Kirish: kod "buxgalteriya"; egasi +998900000081 / 1111, buxgalterlar +998900000082 / 2222 va +998900000083 / 3333.
DO $bk$
DECLARE
  t uuid; owner uuid; a1 uuid; a2 uuid; c uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  r record; i int := 0; ids uuid[] := '{}';
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = 'buxgalteriya') THEN
    RAISE NOTICE 'buxgalteriya allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  t := (admin_create_tenant(jsonb_build_object('slug','buxgalteriya','name','Demo buxgalteriya firmasi','plan','pilot',
        'modules', jsonb_build_array('bookkeeping','staff'), 'subscription_until', today + 90,
        'owner', jsonb_build_object('name','Suxrobbek','phone','+998900000081','pin_hash', current_setting('demo.h_owner'))))->>'tenant_id')::uuid;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000081';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  a1 := (create_user(jsonb_build_object('name','Malika (buxgalter)','phone','+998900000082','role','bookkeeper','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;
  a2 := (create_user(jsonb_build_object('name','Jasur (buxgalter)','phone','+998900000083','role','bookkeeper','pin_hash', current_setting('demo.h_staff')))->>'id')::uuid;

  -- nomi, STIR, rejim, xodimi, rahbar, telefon, buxgalter (1/2), abonent
  FOR r IN SELECT * FROM (VALUES
    ('"Orient Trade" MChJ',      '301234567',      'umumiy',  true,  'Aliyev Rustam',     '+998901112233', 1, 2500000),
    ('"Baraka Savdo" MChJ',      '302345678',      'aylanma', true,  'Karimova Nodira',   '+998935554433', 1, 1200000),
    ('"Tashkent Logistic" MChJ', '303456789',      'umumiy',  true,  'Sobirov Anvar',     '+998977771122', 2, 3000000),
    ('"Ilm Ziyo" o''quv markazi','304567890',      'aylanma', false, 'Rahimov Bekzod',    '+998998887766', 2, 800000),
    ('YaTT Toshmatov Sherzod',   '31501198700123', 'yatt',    false, 'Toshmatov Sherzod', '+998901234567', 1, 400000),
    ('"Mebel Lux" MChJ',         '305678901',      'umumiy',  true,  'Yusupov Doniyor',   '+998946665544', 2, 2000000),
    ('"Gulzor" oilaviy korxona', '306789012',      'aylanma', true,  'Gulomova Zarina',   '+998903332211', 1, 900000),
    ('"Nur Farm" dorixonasi',    '307890123',      'aylanma', true,  'Hasanov Olim',      '+998911119988', 2, 1100000)
  ) AS x(name, inn, regime, staff, director, phone, acc, fee) LOOP
    i := i + 1;
    c := (bk_client_save(jsonb_build_object('name', r.name, 'inn', r.inn, 'regime', r.regime, 'has_staff', r.staff, 'director', r.director,
          'phone', r.phone, 'accountant_id', CASE r.acc WHEN 1 THEN a1 ELSE a2 END, 'fee', r.fee,
          'start_on', CASE WHEN i = 8 THEN date_trunc('month', today)::date ELSE today - 400 END))->>'id')::uuid;
    ids := ids || c;
  END LOOP;

  -- Oxirgi 4 oy kalendari va abonent to'lovi
  FOR i IN REVERSE 3..0 LOOP
    PERFORM bk_generate((date_trunc('month', today) - i * interval '1 month')::date);
  END LOOP;

  -- Muddati o'tganlar topshirilgan (buxgalter nomidan), 2 tasi kechikkan; shu oydagilarning bir qismi jarayonda
  FOR r IN SELECT k.id, k.assignee_id, k.due_on, k.rule_code, c.number FROM bk_tasks k JOIN bk_clients c ON c.tenant_id = k.tenant_id AND c.id = k.client_id
           WHERE k.tenant_id = t ORDER BY k.due_on LOOP
    PERFORM set_config('app.user_id', coalesce(r.assignee_id, owner)::text, true);
    IF r.due_on < today AND NOT (r.number IN (3, 6) AND r.rule_code IN ('qqs', 'jshds') AND r.due_on >= today - 31) THEN
      PERFORM bk_task_save(jsonb_build_object('id', r.id, 'status', 'done'));
    ELSIF r.due_on >= today AND r.due_on < today + 10 AND r.number % 2 = 1 THEN
      PERFORM bk_task_save(jsonb_build_object('id', r.id, 'status', 'doing'));
    END IF;
  END LOOP;
  PERFORM set_config('app.user_id', owner::text, true);

  -- Qo'lda vazifalar
  PERFORM bk_task_save(jsonb_build_object('client_id', ids[1], 'title', 'Bank ko''chirmasini olish', 'due_on', today + 2));
  PERFORM bk_task_save(jsonb_build_object('client_id', ids[3], 'title', 'Soliq inspeksiyasi xatiga javob', 'due_on', today + 4, 'note', 'QQS bo''yicha tushuntirish'));
  PERFORM bk_task_save(jsonb_build_object('client_id', ids[6], 'title', 'Yangi xodimlarni ro''yxatga olish (my.mehnat.uz)', 'due_on', today + 1));

  -- Abonent to'lovlari: ko'pchilik to'lagan, 3 tasi qarzdor
  FOR i IN 1..array_length(ids, 1) LOOP
    IF i IN (2, 4, 7) THEN
      PERFORM bk_payment_add(jsonb_build_object('client_id', ids[i], 'amount', (SELECT fee FROM bk_clients WHERE id = ids[i]) * 2,
        'payment_type', 'otkazma', 'paid_on', today - 50, 'note', 'Ikki oy uchun'));
    ELSE
      PERFORM bk_payment_add(jsonb_build_object('client_id', ids[i], 'amount', (bk_balance(ids[i])->>'charged')::bigint,
        'payment_type', CASE WHEN i % 3 = 0 THEN 'naqd' ELSE 'otkazma' END, 'paid_on', today - 3));
    END IF;
  END LOOP;
  RAISE NOTICE 'buxgalteriya yaratildi: kod "buxgalteriya", egasi +998900000081 / 1111';
END $bk$;
