-- Demo do'konga (kod "demo"): asosiy vositalar (029), tijorat takliflari (030), ta'tillar (031).
-- Bir marta ishlaydi: demo'da asosiy vosita bo'lsa hech narsa qilmaydi.
DO $erp$
DECLARE
  t uuid; owner uuid; q uuid; e1 uuid; e2 uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  y int := extract(year FROM (now() AT TIME ZONE 'Asia/Tashkent'))::int;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR EXISTS (SELECT 1 FROM fa_assets WHERE tenant_id = t) THEN
    RAISE NOTICE 'demo qo''shimcha ERP ma''lumotlari allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  SELECT id INTO e1 FROM employees WHERE tenant_id = t AND status = 'active' ORDER BY name LIMIT 1;
  SELECT id INTO e2 FROM employees WHERE tenant_id = t AND status = 'active' ORDER BY name OFFSET 1 LIMIT 1;

  -- Asosiy vositalar: eskirish o'tgan oylar uchun avtomatik provodka bo'ladi
  PERFORM fa_save(jsonb_build_object('name', 'Muzlatgich vitrina (ichimliklar)', 'category', '0150', 'inv_no', 'INV-001', 'cost', 18500000,
    'acquired_on', today - 210, 'useful_months', 60, 'pay_method', 'otkazma', 'location', 'Savdo zali'));
  PERFORM fa_save(jsonb_build_object('name', 'Gazel (yuk tashish)', 'category', '0180', 'inv_no', 'INV-002', 'cost', 95000000, 'salvage', 15000000,
    'acquired_on', today - 420, 'useful_months', 96, 'pay_method', 'boshlangich', 'location', 'Hovli', 'employee_id', e1));
  PERFORM fa_save(jsonb_build_object('name', 'Kassa terminali va printer', 'category', '0170', 'inv_no', 'INV-003', 'cost', 6200000,
    'acquired_on', today - 95, 'useful_months', 36, 'pay_method', 'naqd', 'location', 'Kassa'));

  -- Tijorat takliflari: kafe uchun (yuborilgan), ofis uchun (qabul qilingan)
  q := (q_save(jsonb_build_object('customer_name', '"Bahor" kafesi', 'customer_phone', '+998935557788', 'valid_until', today + 10,
    'note', 'Har hafta yetkazib berish, to''lov 7 kun ichida',
    'items', jsonb_build_array(
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T013'), 'qty', 48, 'price', 13000),
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T014'), 'qty', 60, 'price', 3600),
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T012'), 'qty', 200, 'price', 2300))))->>'id')::uuid;
  PERFORM q_status(q, 'sent');
  q := (q_save(jsonb_build_object('customer_name', '"Smart Ofis" MChJ', 'customer_phone', '+998712001122',
    'items', jsonb_build_array(
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T010'), 'qty', 20, 'price', 11000),
      jsonb_build_object('product_id', (SELECT id FROM products WHERE tenant_id = t AND code = 'T016'), 'qty', 30, 'price', 9000))))->>'id')::uuid;
  PERFORM q_status(q, 'accepted');

  -- Ta'tillar: biri tasdiqlangan (yozda), biri kutilmoqda
  IF e1 IS NOT NULL THEN
    PERFORM hr_leave_request(jsonb_build_object('employee_id', e1, 'kind', 'tatil', 'from_on', make_date(y, 7, 1), 'to_on', make_date(y, 7, 14), 'approve', true));
  END IF;
  IF e2 IS NOT NULL THEN
    PERFORM hr_leave_request(jsonb_build_object('employee_id', e2, 'kind', 'tatil', 'from_on', today + 20, 'to_on', today + 26, 'note', 'Oilaviy sabab'));
  END IF;
  RAISE NOTICE 'demo do''koniga asosiy vositalar, takliflar va ta''tillar qo''shildi';
END $erp$;
