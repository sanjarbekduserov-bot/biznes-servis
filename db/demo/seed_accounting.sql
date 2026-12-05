-- Demo do'konga (kod "demo") moliya-buxgalteriya moduli (023): modul yoqiladi, hisobchi qo'shiladi, sotuv/kirim/xarajatlar
-- provodkalari avtomatik; qo'lda — ustav kapitali, asosiy vositalar, kassadan bankka, ish haqi hisoblash.
-- Bir marta ishlaydi: demo'da "accounting" yoqilgan bo'lsa hech narsa qilmaydi.
-- Kirish: hisobchi +998900000005 / 2222.
DO $acc$
DECLARE
  t uuid; owner uuid; acc uuid;
  today date := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  first_day date;
BEGIN
  SELECT id INTO t FROM tenants WHERE slug = 'demo';
  IF t IS NULL OR EXISTS (SELECT 1 FROM tenants WHERE id = t AND 'accounting' = ANY (modules)) THEN
    RAISE NOTICE 'demo moliya moduli allaqachon bor — o''tkazib yuborildi';
    RETURN;
  END IF;
  SELECT id INTO owner FROM users WHERE tenant_id = t AND phone = '+998900000001';
  PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner::text, true);
  UPDATE tenants SET modules = array_append(modules, 'accounting') WHERE id = t;
  acc := (create_user(jsonb_build_object('name','Dilfuza (hisobchi)','phone','+998900000005','role','accountant','pin_hash', current_setting('demo.h_cashier')))->>'id')::uuid;

  -- Eng birinchi amal kunidan oldin: ustav kapitali va jihozlar
  SELECT least(today - 60, coalesce(min(local_day(created_at, 'Asia/Tashkent')), today)) - 1 INTO first_day FROM sales WHERE tenant_id = t;
  PERFORM acc_post(jsonb_build_object('day', first_day, 'memo', 'Ta''sischi ustav kapitaliga pul kiritdi',
    'lines', jsonb_build_array(jsonb_build_object('dt','5010','ct','8330','amount',20000000), jsonb_build_object('dt','5110','ct','8330','amount',30000000))));
  PERFORM acc_post(jsonb_build_object('day', first_day, 'memo', 'Do''kon jihozlari sotib olindi',
    'lines', jsonb_build_array(jsonb_build_object('dt','0160','ct','5110','amount',9500000,'note','Peshtaxta va javonlar'),
                               jsonb_build_object('dt','0170','ct','5110','amount',4200000,'note','Kassa kompyuteri, skaner, printer'))));
  PERFORM set_config('app.user_id', acc::text, true);
  PERFORM acc_post(jsonb_build_object('day', today - 20, 'memo', 'Kassadan bankka topshirildi',
    'lines', jsonb_build_array(jsonb_build_object('dt','5110','ct','5010','amount',8000000))));
  PERFORM acc_post(jsonb_build_object('day', (date_trunc('month', today) - interval '1 day')::date, 'memo', 'Asosiy vositalar eskirishi (oylik)',
    'lines', jsonb_build_array(jsonb_build_object('dt','9420','ct','0260','amount',160000), jsonb_build_object('dt','9420','ct','0270','amount',175000))));
  PERFORM acc_post(jsonb_build_object('day', today - 1, 'memo', 'Bank xizmati haqi',
    'lines', jsonb_build_array(jsonb_build_object('dt','9430','ct','5110','amount',85000))));
  RAISE NOTICE 'demo do''koniga moliya moduli qo''shildi: hisobchi +998900000005 / 2222';
END $acc$;
