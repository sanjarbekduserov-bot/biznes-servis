-- Demo do'konga (kod "demo"): qarz eslatmasi sozlamalari (056) — karta va aloqa telefoni. Bir marta.
DO $rem$
DECLARE
  t uuid; owner uuid;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR (SELECT settings ? 'contact_phone' FROM tenants WHERE id = t) THEN
    RAISE NOTICE 'demo eslatma sozlamalari allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  PERFORM update_tenant_texts('{"pay_card":"8600 1234 5678 9012","contact_phone":"+998900000001"}');
END $rem$;
