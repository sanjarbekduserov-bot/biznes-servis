-- Test yordamchilari (superuser sifatida yaratiladi, keyingi testlar ishlatadi).
CREATE SCHEMA IF NOT EXISTS t;
GRANT USAGE ON SCHEMA t TO app_user, app_worker, app_system;

CREATE OR REPLACE FUNCTION t.eq(actual anyelement, expected anyelement, what text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'XATO: % — kutilgan %, olindi %', what, expected, actual;
  END IF;
END $$;

-- f ichidagi SQL xato bilan tugashi va xato kodi (MESSAGE) kutilgan bo'lishi kerak.
CREATE OR REPLACE FUNCTION t.raises(sql text, expected_message text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE msg text;
BEGIN
  BEGIN
    EXECUTE sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    IF msg NOT LIKE expected_message || '%' THEN
      RAISE EXCEPTION 'XATO: "%" — kutilgan xato "%", olindi "%"', sql, expected_message, msg;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'XATO: "%" xato bermadi (kutilgan "%")', sql, expected_message;
END $$;

CREATE OR REPLACE FUNCTION t.ctx(tenant uuid, usr uuid) RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('app.tenant_id', coalesce(tenant::text, ''), false),
         set_config('app.user_id', coalesce(usr::text, ''), false);
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO app_user, app_worker, app_system;

-- Ikki mijoz (tenant) va ularning egalari.
CREATE TABLE t.ids (k text PRIMARY KEY, v uuid);
GRANT SELECT ON t.ids TO app_user, app_worker, app_system;
INSERT INTO t.ids
SELECT 'ta', (r->>'tenant_id')::uuid FROM (SELECT admin_create_tenant(
  '{"slug":"dokon-a","name":"A do''kon","owner":{"name":"Ali","phone":"+998901111111","pin_hash":"x"}}') r) z;
INSERT INTO t.ids SELECT 'ua', id FROM users WHERE phone = '+998901111111';
INSERT INTO t.ids
SELECT 'tb', (r->>'tenant_id')::uuid FROM (SELECT admin_create_tenant(
  '{"slug":"dokon-b","name":"B do''kon","owner":{"name":"Bek","phone":"+998902222222","pin_hash":"x"}}') r) z;
INSERT INTO t.ids SELECT 'ub', id FROM users WHERE phone = '+998902222222';
