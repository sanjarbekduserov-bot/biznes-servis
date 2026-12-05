-- 060: Avtoturargoh (parkovka). Modul parking.
-- Kirish: davlat raqami (bir mashina ichkarida bitta — car_inside; joy to'lsa — parking_full). Chiqish: bepul daqiqalar, soatlik narx,
-- sutkalik chegara (har sutka narxi sutkalik narxdan oshmaydi). Abonent (oylik) — amal qilayotgan mashina bepul chiqadi.
-- Tushum provodkasi Dt kassa — Kt 9030 (061 dagi acc_auto_lines).

CREATE TABLE pk_settings (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants(id),
  capacity   int NOT NULL DEFAULT 50 CHECK (capacity BETWEEN 1 AND 100000),
  free_min   int NOT NULL DEFAULT 15 CHECK (free_min BETWEEN 0 AND 600),
  hour_price bigint NOT NULL DEFAULT 5000 CHECK (hour_price >= 0),
  day_price  bigint NOT NULL DEFAULT 40000 CHECK (day_price >= 0),
  sub_price  bigint NOT NULL DEFAULT 500000 CHECK (sub_price >= 0)
);

CREATE TABLE pk_entries (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  number       int NOT NULL,
  plate        text NOT NULL CHECK (plate ~ '^[0-9A-Z]{4,12}$'),
  status       text NOT NULL DEFAULT 'in' CHECK (status IN ('in', 'out', 'cancelled')),
  entered_at   timestamptz NOT NULL DEFAULT now(),
  exited_at    timestamptz,
  minutes      int,
  amount       bigint,
  discount     bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
  subscribed   boolean NOT NULL DEFAULT false,
  payment_type text CHECK (payment_type IN ('naqd', 'karta', 'click_payme')),
  user_id      uuid NOT NULL,
  closed_by    uuid,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX pk_entries_inside ON pk_entries (tenant_id, plate) WHERE status = 'in';
CREATE UNIQUE INDEX pk_entries_idem ON pk_entries (tenant_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX pk_entries_day ON pk_entries (tenant_id, exited_at) WHERE status = 'out';
CREATE INDEX pk_entries_plate ON pk_entries (tenant_id, plate, entered_at DESC);

CREATE TABLE pk_subs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  plate        text NOT NULL CHECK (plate ~ '^[0-9A-Z]{4,12}$'),
  owner_name   text NOT NULL DEFAULT '' CHECK (length(owner_name) <= 160),
  phone        text CHECK (phone ~ '^\+998[0-9]{9}$'),
  start_on     date NOT NULL,
  end_on       date NOT NULL,
  amount       bigint NOT NULL CHECK (amount >= 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd', 'karta', 'click_payme')),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  CHECK (end_on >= start_on)
);
CREATE INDEX pk_subs_plate ON pk_subs (tenant_id, plate, end_on DESC);
CREATE UNIQUE INDEX pk_subs_idem ON pk_subs (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pk_settings', 'pk_entries', 'pk_subs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION pk_plate(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v text := upper(regexp_replace(coalesce(p, ''), '\s', '', 'g'));
BEGIN
  IF v !~ '^[0-9A-Z]{4,12}$' THEN PERFORM app_error('invalid_plate'); END IF;
  RETURN v;
END $$;

-- Tarif: bepul vaqt ichida 0; to'liq sutkalar × sutkalik + qolgan soatlar (yuqoriga), lekin sutkalik narxdan oshmaydi
CREATE FUNCTION pk_fee(p_minutes int, p_free int, p_hour bigint, p_day bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_minutes <= p_free THEN 0::bigint
    ELSE (p_minutes / 1440) * p_day + least(p_day, ceil((p_minutes % 1440) / 60.0)::bigint * p_hour) END
$$;

CREATE FUNCTION pk_conf() RETURNS pk_settings
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c pk_settings;
BEGIN
  SELECT * INTO c FROM pk_settings WHERE tenant_id = t;
  IF NOT FOUND THEN
    INSERT INTO pk_settings (tenant_id) VALUES (t) ON CONFLICT (tenant_id) DO NOTHING;
    SELECT * INTO c FROM pk_settings WHERE tenant_id = t;
  END IF;
  RETURN c;
END $$;

-- p: {capacity?, free_min?, hour_price?, day_price?, sub_price?}
CREATE FUNCTION pk_settings_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c pk_settings;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('parking');
  PERFORM pk_conf();
  UPDATE pk_settings SET capacity = coalesce((p->>'capacity')::int, capacity), free_min = coalesce((p->>'free_min')::int, free_min),
    hour_price = coalesce((p->>'hour_price')::bigint, hour_price), day_price = coalesce((p->>'day_price')::bigint, day_price),
    sub_price = coalesce((p->>'sub_price')::bigint, sub_price) WHERE tenant_id = t RETURNING * INTO c;
  PERFORM audit('pk.settings', 'tenant', t, p);
  RETURN to_jsonb(c) - 'tenant_id';
EXCEPTION WHEN check_violation THEN
  PERFORM app_error('invalid_setting');
END $$;

-- Mashina abonentmi (bugun amal qiladi)
CREATE FUNCTION pk_sub_active(p_plate text) RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT max(s.end_on) FROM pk_subs s JOIN tenants tn ON tn.id = s.tenant_id
  WHERE s.tenant_id = app_tenant() AND s.plate = p_plate AND s.cancelled_at IS NULL
    AND local_day(now(), tn.timezone) BETWEEN s.start_on AND s.end_on
$$;

-- p: {plate, idempotency_key?}
CREATE FUNCTION pk_enter(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pl text := pk_plate(p->>'plate'); eid uuid; num int; c pk_settings; ins int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('parking');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO eid FROM pk_entries WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF eid IS NOT NULL THEN RETURN jsonb_build_object('id', eid, 'replayed', true); END IF;
  END IF;
  c := pk_conf();
  -- Raqam va joylar soni bir vaqtda tekshiriladi
  PERFORM pg_advisory_xact_lock(hashtext('pk_number:' || t::text));
  IF EXISTS (SELECT 1 FROM pk_entries WHERE tenant_id = t AND plate = pl AND status = 'in') THEN PERFORM app_error('car_inside'); END IF;
  SELECT count(*) INTO ins FROM pk_entries WHERE tenant_id = t AND status = 'in';
  IF ins >= c.capacity THEN PERFORM app_error('parking_full'); END IF;
  SELECT coalesce(max(number), 0) + 1 INTO num FROM pk_entries WHERE tenant_id = t;
  INSERT INTO pk_entries (tenant_id, number, plate, user_id, idem_key) VALUES (t, num, pl, app_user_id(), p->>'idempotency_key') RETURNING id INTO eid;
  RETURN jsonb_build_object('id', eid, 'number', num, 'plate', pl, 'sub_until', pk_sub_active(pl), 'free_places', c.capacity - ins - 1);
END $$;

-- Chiqish narxi (ko'rsatish uchun ham)
CREATE FUNCTION pk_bill(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); e record; c pk_settings; mins int; sub date; fee bigint;
BEGIN
  SELECT id, plate, status, entered_at INTO e FROM pk_entries WHERE tenant_id = t AND id = p_id;
  IF NOT FOUND THEN PERFORM app_error('pk_entry_not_found'); END IF;
  c := pk_conf();
  mins := greatest(1, ceil(extract(epoch FROM now() - e.entered_at) / 60))::int;
  sub := pk_sub_active(e.plate);
  fee := CASE WHEN sub IS NOT NULL THEN 0 ELSE pk_fee(mins, c.free_min, c.hour_price, c.day_price) END;
  RETURN jsonb_build_object('id', e.id, 'plate', e.plate, 'minutes', mins, 'amount', fee, 'sub_until', sub);
END $$;

-- p: {id, payment_type?, discount?}. To'lov 0 bo'lsa (bepul vaqt, abonent) payment_type kerak emas.
CREATE FUNCTION pk_exit(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); e record; b jsonb; fee bigint; disc bigint := coalesce((p->>'discount')::bigint, 0); pay text := p->>'payment_type';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('parking');
  SELECT id, status, minutes, amount, discount INTO e FROM pk_entries WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('pk_entry_not_found'); END IF;
  IF e.status = 'out' THEN RETURN jsonb_build_object('id', e.id, 'minutes', e.minutes, 'amount', e.amount - e.discount, 'replayed', true); END IF;
  IF e.status <> 'in' THEN PERFORM app_error('invalid_status'); END IF;
  b := pk_bill(e.id);
  fee := (b->>'amount')::bigint;
  IF disc < 0 OR disc > fee THEN PERFORM app_error('invalid_discount'); END IF;
  IF fee - disc > 0 AND coalesce(pay, '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  UPDATE pk_entries SET status = 'out', exited_at = now(), minutes = (b->>'minutes')::int, amount = fee, discount = disc,
    subscribed = b->>'sub_until' IS NOT NULL, payment_type = CASE WHEN fee - disc > 0 THEN pay END, closed_by = app_user_id()
  WHERE tenant_id = t AND id = e.id;
  PERFORM audit('pk.exit', 'pk_entry', e.id, jsonb_build_object('minutes', b->'minutes', 'amount', fee, 'discount', disc));
  RETURN jsonb_build_object('id', e.id, 'minutes', (b->>'minutes')::int, 'amount', fee - disc, 'subscribed', b->>'sub_until' IS NOT NULL);
END $$;

-- Xato yozilgan kirish: to'lovsiz bekor
CREATE FUNCTION pk_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO st FROM pk_entries WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('pk_entry_not_found'); END IF;
  IF st <> 'in' THEN PERFORM app_error('invalid_status'); END IF;
  UPDATE pk_entries SET status = 'cancelled', exited_at = now(), closed_by = app_user_id() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('pk.cancel', 'pk_entry', p_id, '{}');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Abonent: p: {plate, owner_name?, phone?, months (1–12), amount?, payment_type, idempotency_key?}. Amaldagisi tugagach ulanadi.
CREATE FUNCTION pk_sub_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pl text := pk_plate(p->>'plate'); m int := coalesce((p->>'months')::int, 1); c pk_settings; sid uuid; today date; st date; en date; amt bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('parking');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO sid FROM pk_subs WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF sid IS NOT NULL THEN RETURN jsonb_build_object('id', sid, 'replayed', true); END IF;
  END IF;
  IF m NOT BETWEEN 1 AND 12 THEN PERFORM app_error('invalid_qty'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  c := pk_conf();
  amt := coalesce((p->>'amount')::bigint, c.sub_price * m);
  IF amt < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  today := local_day(now(), (SELECT timezone FROM tenants WHERE id = t));
  SELECT greatest(today, max(end_on) + 1) INTO st FROM pk_subs WHERE tenant_id = t AND plate = pl AND cancelled_at IS NULL;
  st := coalesce(st, today);
  en := (st + make_interval(months => m))::date - 1;
  INSERT INTO pk_subs (tenant_id, plate, owner_name, phone, start_on, end_on, amount, payment_type, user_id, idem_key)
  VALUES (t, pl, coalesce(btrim(p->>'owner_name'), ''), nullif(p->>'phone', ''), st, en, amt, p->>'payment_type', app_user_id(), p->>'idempotency_key')
  RETURNING id INTO sid;
  PERFORM audit('pk.sub', 'pk_sub', sid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', sid, 'start_on', st, 'end_on', en, 'amount', amt);
END $$;

CREATE FUNCTION pk_sub_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  UPDATE pk_subs SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL;
  IF NOT FOUND THEN PERFORM app_error('not_found'); END IF;
  PERFORM audit('pk.sub_cancel', 'pk_sub', p_id, '{}');
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON pk_settings, pk_entries, pk_subs TO app_user;
GRANT SELECT ON pk_settings, pk_entries, pk_subs TO app_worker;
GRANT EXECUTE ON FUNCTION pk_plate(text), pk_fee(int, int, bigint, bigint), pk_conf(), pk_settings_save(jsonb), pk_sub_active(text), pk_enter(jsonb),
  pk_bill(uuid), pk_exit(jsonb), pk_cancel(uuid), pk_sub_add(jsonb), pk_sub_cancel(uuid) TO app_user;
