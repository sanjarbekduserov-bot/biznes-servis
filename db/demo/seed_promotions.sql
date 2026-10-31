-- Demo do'konga (kod "demo") aksiyalar va bonus dasturi (025): Coca-Cola 2 + 1, sut mahsulotlari −10%,
-- 150 000 so'mdan xarid −3%; bonus 3% (chekning 50% gacha ball bilan). Telefonli bir mijozga sovg'a ball.
-- Bir marta ishlaydi: demo'da aksiya bo'lsa hech narsa qilmaydi.
DO $promo$
DECLARE
  t uuid; owner uuid; c uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR EXISTS (SELECT 1 FROM promotions WHERE tenant_id = t) THEN
    RAISE NOTICE 'demo aksiyalari allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  PERFORM promo_save(jsonb_build_object('name', 'Coca-Cola 2 + 1', 'kind', 'bundle', 'buy_qty', 2, 'free_qty', 1,
    'product_ids', jsonb_build_array((SELECT id FROM products WHERE tenant_id = t AND code = 'T013'))));
  PERFORM promo_save(jsonb_build_object('name', 'Sut mahsulotlari −10%', 'kind', 'percent', 'percent', 10, 'category', 'Sut mahsulotlari',
    'starts_on', today - 3, 'ends_on', today + 27));
  PERFORM promo_save(jsonb_build_object('name', '150 000 so''mdan −3%', 'kind', 'threshold', 'percent', 3, 'min_total', 150000));
  PERFORM promo_save(jsonb_build_object('name', 'Shirinliklar −15% (yangi yil)', 'kind', 'percent', 'percent', 15, 'category', 'Shirinliklar',
    'starts_on', make_date(extract(year FROM today)::int, 12, 25), 'ends_on', make_date(extract(year FROM today)::int + 1, 1, 5)));
  PERFORM update_tenant_settings('{"bonus_pct": 3, "bonus_max_pct": 50}');
  SELECT id INTO c FROM customers WHERE tenant_id = t AND phone IS NOT NULL ORDER BY created_at LIMIT 1;
  IF c IS NOT NULL THEN
    PERFORM bonus_adjust(jsonb_build_object('customer_id', c, 'amount', 15000, 'note', 'Doimiy mijozga sovg''a'));
  END IF;
  RAISE NOTICE 'demo do''koniga aksiyalar va bonus qo''shildi';
END $promo$;
