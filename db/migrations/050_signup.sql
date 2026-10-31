-- 050: Mijozning o'zi ro'yxatdan o'tishi (OLX'dan kelgan mijoz: soha tanlaydi → do'kon ochiladi → sinov muddati).
-- JWT konteksti yo'q (yangi mijoz), shuning uchun SECURITY DEFINER va faqat app_system'ga beriladi (AGENTS.md 2, 5).
-- Suiiste'molga qarshi: band va xizmat kodlari (admin, api, demo...) yopiq; bitta telefon egasi sifatida sutkasiga 3 tadan,
-- jami 5 tadan ko'p do'kon ocholmaydi (API'da yana IP bo'yicha cheklov). Sinov muddati 1–30 kun, tarif 'pilot'.

-- Kod bo'shmi (ro'yxatdan o'tish sahifasi uchun): band yoki yopiq kod — false
CREATE FUNCTION public_slug_free(p_slug text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT lower(p_slug) ~ '^[a-z0-9-]{3,40}$'
     AND lower(p_slug) NOT IN ('admin', 'api', 'www', 'app', 'demo', 'test', 'root', 'support', 'help', 'biznes', 'login', 'signup', 'royxat')
     AND NOT EXISTS (SELECT 1 FROM tenants WHERE slug = lower(p_slug))
$$;

-- Ro'yxatdan o'tish. p: {slug, name, modules: [..], trial_days, owner: {name, phone, pin_hash}}
CREATE FUNCTION public_signup(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s text := lower(btrim(p->>'slug')); ph text := p->'owner'->>'phone'; days int := (p->>'trial_days')::int; r jsonb;
BEGIN
  IF s IS NULL OR s !~ '^[a-z0-9-]{3,40}$' THEN PERFORM app_error('validation', jsonb_build_object('field', 'slug')); END IF;
  IF s IN ('admin', 'api', 'www', 'app', 'demo', 'test', 'root', 'support', 'help', 'biznes', 'login', 'signup', 'royxat') THEN
    PERFORM app_error('slug_reserved', jsonb_build_object('slug', s));
  END IF;
  IF coalesce(btrim(p->>'name'), '') = '' OR coalesce(ph, '') !~ '^\+998[0-9]{9}$' OR coalesce(p->'owner'->>'pin_hash', '') = '' THEN
    PERFORM app_error('validation');
  END IF;
  IF jsonb_typeof(p->'modules') <> 'array' OR jsonb_array_length(p->'modules') = 0 THEN PERFORM app_error('validation', jsonb_build_object('field', 'modules')); END IF;
  IF days IS NULL OR days < 1 OR days > 30 THEN PERFORM app_error('validation', jsonb_build_object('field', 'trial_days')); END IF;
  -- Bitta telefon: sutkasiga 3, jami 5 do'kon (bir vaqtda kelgan so'rovlar ketma-ket tekshiriladi)
  PERFORM pg_advisory_xact_lock(hashtext('signup:' || ph));
  IF (SELECT count(*) FROM users WHERE phone = ph AND role = 'owner' AND created_at > now() - interval '1 day') >= 3
     OR (SELECT count(*) FROM users WHERE phone = ph AND role = 'owner') >= 5 THEN
    PERFORM app_error('signup_limit');
  END IF;
  r := admin_create_tenant(jsonb_build_object('slug', s, 'name', btrim(p->>'name'), 'plan', 'pilot', 'modules', p->'modules',
         'subscription_until', (now() AT TIME ZONE 'Asia/Tashkent')::date + days,
         'owner', jsonb_build_object('name', btrim(p->'owner'->>'name'), 'phone', ph, 'pin_hash', p->'owner'->>'pin_hash')));
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, data)
  VALUES ((r->>'tenant_id')::uuid, (r->>'owner_id')::uuid, 'tenant.signup', 'tenant', (r->>'tenant_id')::uuid,
          jsonb_build_object('modules', p->'modules', 'trial_days', days, 'industry', p->>'industry'));
  RETURN r || jsonb_build_object('slug', s, 'trial_until', (now() AT TIME ZONE 'Asia/Tashkent')::date + days);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_slug_free(text), public_signup(jsonb) TO app_system;
