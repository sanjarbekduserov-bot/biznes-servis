-- Demo do'konga (kod "demo"): tovar va xodimga izohlar (054). Bir marta: izoh bo'lsa o'tkazib yuboriladi.
DO $doc$
DECLARE
  t uuid; owner uuid; cash uuid; p uuid;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR EXISTS (SELECT 1 FROM doc_comments WHERE tenant_id = t) THEN
    RAISE NOTICE 'demo izohlari allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  SELECT id INTO cash FROM users WHERE tenant_id = t AND role = 'cashier' ORDER BY created_at LIMIT 1;
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  SELECT id INTO p FROM products WHERE tenant_id = t AND code = 'KRS';
  IF p IS NOT NULL THEN
    PERFORM doc_comment_add(jsonb_build_object('entity', 'product', 'entity_id', p,
      'body', 'Keyingi partiya 15-noyabrda keladi. 42 va 43 o''lchamlar ko''proq so''raladi — 2 barobar buyurtma qilish kerak.'));
    IF cash IS NOT NULL THEN
      PERFORM set_config('app.user_id', cash::text, true);
      PERFORM doc_comment_add(jsonb_build_object('entity', 'product', 'entity_id', p, 'body', 'Mijozlar oq rangni 44 o''lchamda so''rashyapti.'));
    END IF;
  END IF;
END $doc$;
