-- 059: Soatlik klub (PlayStation, bilyard, kompyuter klubi, sauna). Modul timeclub.
-- Joylar (soatlik narx) → seans: boshlash — taymer, to'xtatish — daqiqa bo'yicha hisob (100 so'mga yaxlit, yuqoriga), bar (ichimlik, gazak) qo'shiladi.
-- Bir joyda bitta ochiq seans (station_busy). Narx seans boshida qotadi. Bekor qilish: kassir 5 daqiqagacha va bar yozilmagan bo'lsa, keyin — egasi.
-- To'lov provodkasi Dt kassa — Kt 9030 (061 dagi acc_auto_lines).

CREATE TABLE tc_stations (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  kind       text NOT NULL DEFAULT 'playstation' CHECK (kind IN ('playstation', 'bilyard', 'kompyuter', 'sauna', 'boshqa')),
  hour_price bigint NOT NULL CHECK (hour_price >= 0),
  archived   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE tc_items (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  price     bigint NOT NULL CHECK (price >= 0),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE tc_sessions (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  station_id    uuid NOT NULL,
  hour_price    bigint NOT NULL,
  customer      text NOT NULL DEFAULT '' CHECK (length(customer) <= 120),
  planned_min   int CHECK (planned_min BETWEEN 5 AND 1440),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  ended_at      timestamptz,
  minutes       int,
  time_amount   bigint,
  extras_amount bigint NOT NULL DEFAULT 0,
  discount      bigint NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total         bigint,
  payment_type  text CHECK (payment_type IN ('naqd', 'karta', 'click_payme')),
  cancel_reason text,
  user_id       uuid NOT NULL,
  closed_by     uuid,
  idem_key      text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, station_id) REFERENCES tc_stations (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX tc_sessions_open ON tc_sessions (tenant_id, station_id) WHERE status = 'open';
CREATE UNIQUE INDEX tc_sessions_idem ON tc_sessions (tenant_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX tc_sessions_day ON tc_sessions (tenant_id, ended_at) WHERE status = 'paid';

CREATE TABLE tc_extras (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL,
  line_no    smallint NOT NULL,
  item_id    uuid NOT NULL,
  name       text NOT NULL,
  qty        int NOT NULL CHECK (qty BETWEEN 1 AND 1000),
  price      bigint NOT NULL,
  PRIMARY KEY (tenant_id, session_id, line_no),
  FOREIGN KEY (tenant_id, session_id) REFERENCES tc_sessions (tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES tc_items (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tc_stations', 'tc_items', 'tc_sessions', 'tc_extras'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Vaqt puli: daqiqa yuqoriga yaxlitlanadi (kamida 1), summa 100 so'mga yuqoriga
CREATE FUNCTION tc_minutes(p_from timestamptz, p_to timestamptz) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT greatest(1, ceil(extract(epoch FROM p_to - p_from) / 60))::int $$;
CREATE FUNCTION tc_amount(p_hour_price bigint, p_minutes int) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT (ceil(p_hour_price * p_minutes / 60.0 / 100) * 100)::bigint $$;

-- p: {id?, name, kind?, hour_price, archived?}
CREATE FUNCTION tc_station_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('timeclub');
  IF sid IS NULL THEN
    INSERT INTO tc_stations (tenant_id, name, kind, hour_price) VALUES (t, btrim(p->>'name'), coalesce(p->>'kind', 'playstation'), (p->>'hour_price')::bigint)
    RETURNING id INTO sid;
  ELSE
    UPDATE tc_stations SET name = coalesce(btrim(p->>'name'), name), kind = coalesce(p->>'kind', kind), hour_price = coalesce((p->>'hour_price')::bigint, hour_price),
      archived = coalesce((p->>'archived')::boolean, archived) WHERE tenant_id = t AND id = sid;
    IF NOT FOUND THEN PERFORM app_error('station_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', sid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('station_exists');
END $$;

-- p: {id?, name, price, archived?}
CREATE FUNCTION tc_item_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); iid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('timeclub');
  IF iid IS NULL THEN
    INSERT INTO tc_items (tenant_id, name, price) VALUES (t, btrim(p->>'name'), (p->>'price')::bigint) RETURNING id INTO iid;
  ELSE
    UPDATE tc_items SET name = coalesce(btrim(p->>'name'), name), price = coalesce((p->>'price')::bigint, price), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = iid;
    IF NOT FOUND THEN PERFORM app_error('tc_item_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', iid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('tc_item_exists');
END $$;

-- p: {station_id, customer?, planned_min?, idempotency_key?}
CREATE FUNCTION tc_start(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid; price bigint; num int; st uuid := (p->>'station_id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('timeclub');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO sid FROM tc_sessions WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF sid IS NOT NULL THEN RETURN jsonb_build_object('id', sid, 'replayed', true); END IF;
  END IF;
  SELECT hour_price INTO price FROM tc_stations WHERE tenant_id = t AND id = st AND NOT archived FOR UPDATE;
  IF price IS NULL THEN PERFORM app_error('station_not_found'); END IF;
  IF EXISTS (SELECT 1 FROM tc_sessions WHERE tenant_id = t AND station_id = st AND status = 'open') THEN PERFORM app_error('station_busy'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('tc_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM tc_sessions WHERE tenant_id = t;
  INSERT INTO tc_sessions (tenant_id, number, station_id, hour_price, customer, planned_min, user_id, idem_key)
  VALUES (t, num, st, price, coalesce(btrim(p->>'customer'), ''), (p->>'planned_min')::int, app_user_id(), p->>'idempotency_key')
  RETURNING id INTO sid;
  PERFORM audit('tc.start', 'tc_session', sid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', sid, 'number', num, 'hour_price', price);
END $$;

-- Bar: p: {session_id, item_id, qty}
CREATE FUNCTION tc_extra_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid := (p->>'session_id')::uuid; q int := coalesce((p->>'qty')::int, 1); s_status text; nm text; pr bigint; ln int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('timeclub');
  SELECT status INTO s_status FROM tc_sessions WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF s_status IS NULL THEN PERFORM app_error('session_not_found'); END IF;
  IF s_status <> 'open' THEN PERFORM app_error('session_closed'); END IF;
  SELECT name, price INTO nm, pr FROM tc_items WHERE tenant_id = t AND id = (p->>'item_id')::uuid AND NOT archived;
  IF nm IS NULL THEN PERFORM app_error('tc_item_not_found'); END IF;
  IF q NOT BETWEEN 1 AND 1000 THEN PERFORM app_error('invalid_qty'); END IF;
  SELECT coalesce(max(line_no), 0) + 1 INTO ln FROM tc_extras WHERE tenant_id = t AND session_id = sid;
  INSERT INTO tc_extras (tenant_id, session_id, line_no, item_id, name, qty, price) VALUES (t, sid, ln, (p->>'item_id')::uuid, nm, q, pr);
  UPDATE tc_sessions SET extras_amount = extras_amount + q * pr WHERE tenant_id = t AND id = sid;
  RETURN jsonb_build_object('line_no', ln, 'amount', q * pr);
END $$;

CREATE FUNCTION tc_extra_remove(p_session uuid, p_line int) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); s_status text; amt bigint;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO s_status FROM tc_sessions WHERE tenant_id = t AND id = p_session FOR UPDATE;
  IF s_status IS NULL THEN PERFORM app_error('session_not_found'); END IF;
  IF s_status <> 'open' THEN PERFORM app_error('session_closed'); END IF;
  DELETE FROM tc_extras WHERE tenant_id = t AND session_id = p_session AND line_no = p_line RETURNING qty * price INTO amt;
  IF amt IS NULL THEN PERFORM app_error('not_found'); END IF;
  UPDATE tc_sessions SET extras_amount = extras_amount - amt WHERE tenant_id = t AND id = p_session;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Boshqa joyga o'tkazish (narx — seans boshidagi)
CREATE FUNCTION tc_move(p_session uuid, p_station uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); s_status text;
BEGIN
  PERFORM tenant_writable();
  SELECT status INTO s_status FROM tc_sessions WHERE tenant_id = t AND id = p_session FOR UPDATE;
  IF s_status IS NULL THEN PERFORM app_error('session_not_found'); END IF;
  IF s_status <> 'open' THEN PERFORM app_error('session_closed'); END IF;
  PERFORM 1 FROM tc_stations WHERE tenant_id = t AND id = p_station AND NOT archived FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('station_not_found'); END IF;
  IF EXISTS (SELECT 1 FROM tc_sessions WHERE tenant_id = t AND station_id = p_station AND status = 'open') THEN PERFORM app_error('station_busy'); END IF;
  UPDATE tc_sessions SET station_id = p_station WHERE tenant_id = t AND id = p_session;
  PERFORM audit('tc.move', 'tc_session', p_session, jsonb_build_object('station_id', p_station));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Vaqtni to'xtatish va to'lov. p: {id, payment_type, discount?}
CREATE FUNCTION tc_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); s record; mins int; ta bigint; disc bigint := coalesce((p->>'discount')::bigint, 0); tot bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('timeclub');
  SELECT id, status, started_at, hour_price, extras_amount, minutes, time_amount, total INTO s FROM tc_sessions WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('session_not_found'); END IF;
  IF s.status = 'paid' THEN RETURN jsonb_build_object('id', s.id, 'minutes', s.minutes, 'time_amount', s.time_amount, 'total', s.total, 'replayed', true); END IF;
  IF s.status <> 'open' THEN PERFORM app_error('session_closed'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  mins := tc_minutes(s.started_at, now());
  ta := tc_amount(s.hour_price, mins);
  IF disc < 0 OR disc > ta + s.extras_amount THEN PERFORM app_error('invalid_discount'); END IF;
  tot := ta + s.extras_amount - disc;
  UPDATE tc_sessions SET status = 'paid', ended_at = now(), minutes = mins, time_amount = ta, discount = disc, total = tot,
    payment_type = p->>'payment_type', closed_by = app_user_id() WHERE tenant_id = t AND id = s.id;
  PERFORM audit('tc.pay', 'tc_session', s.id, jsonb_build_object('minutes', mins, 'total', tot, 'discount', disc, 'payment_type', p->>'payment_type'));
  RETURN jsonb_build_object('id', s.id, 'minutes', mins, 'time_amount', ta, 'extras', s.extras_amount, 'discount', disc, 'total', tot);
END $$;

-- Bekor: kassir — 5 daqiqagacha va bar yozilmagan; egasi/boshqaruvchi — istalgan payt, sabab bilan
CREATE FUNCTION tc_cancel(p_session uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); s record;
BEGIN
  PERFORM tenant_writable();
  SELECT id, status, started_at, extras_amount INTO s FROM tc_sessions WHERE tenant_id = t AND id = p_session FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('session_not_found'); END IF;
  IF s.status <> 'open' THEN PERFORM app_error('session_closed'); END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  IF coalesce(caller_role(), '') NOT IN ('owner', 'manager') AND (now() - s.started_at > interval '5 minutes' OR s.extras_amount > 0) THEN
    PERFORM app_error('cancel_too_late');
  END IF;
  UPDATE tc_sessions SET status = 'cancelled', ended_at = now(), cancel_reason = btrim(p_reason), closed_by = app_user_id() WHERE tenant_id = t AND id = s.id;
  PERFORM audit('tc.cancel', 'tc_session', s.id, jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON tc_stations, tc_items, tc_sessions TO app_user;
GRANT SELECT, INSERT, DELETE ON tc_extras TO app_user;
GRANT SELECT ON tc_stations, tc_items, tc_sessions, tc_extras TO app_worker;
GRANT EXECUTE ON FUNCTION tc_minutes(timestamptz, timestamptz), tc_amount(bigint, int), tc_station_save(jsonb), tc_item_save(jsonb), tc_start(jsonb),
  tc_extra_add(jsonb), tc_extra_remove(uuid, int), tc_move(uuid, uuid), tc_pay(jsonb), tc_cancel(uuid, text) TO app_user;
