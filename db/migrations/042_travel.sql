-- 042: Turizm agentligi (ERPNext — yo'q; Sales Order + Project o'xshashi). Modul travel.
-- Tur (yo'nalish, sanalar, joylar soni, narx, kishi boshiga tannarx — mehmonxona, chipta, transfer) → bron (turist, telefon,
-- pasport, kishilar soni, kishi boshiga narx — chegirma bilan). Joylar yetmasa — no_seats. Jami = kishilar × narx.
-- Tur foydasi = sotilgan − kishilar × tannarx. Qarz = jami − to'langan. To'lovlar: Dt kassa — Kt 9030.

CREATE TABLE tr_tours (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  destination text NOT NULL CHECK (length(destination) BETWEEN 1 AND 120),
  start_on    date NOT NULL,
  end_on      date NOT NULL,
  seats       int NOT NULL CHECK (seats BETWEEN 1 AND 1000),
  price       bigint NOT NULL CHECK (price >= 0),
  cost        bigint NOT NULL DEFAULT 0 CHECK (cost >= 0),
  includes    text NOT NULL DEFAULT '' CHECK (length(includes) <= 1000),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (end_on >= start_on)
);

CREATE TABLE tr_bookings (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  tour_id       uuid NOT NULL,
  customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  phone         text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  passport      text NOT NULL DEFAULT '' CHECK (passport ~ '^([A-Z]{2}[0-9]{7})?$'),
  persons       int NOT NULL CHECK (persons BETWEEN 1 AND 100),
  price         bigint NOT NULL CHECK (price >= 0),
  total         bigint GENERATED ALWAYS AS (persons * price) STORED,
  status        text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, tour_id) REFERENCES tr_tours (tenant_id, id)
);
CREATE INDEX tr_bookings_tour ON tr_bookings (tenant_id, tour_id);

CREATE TABLE tr_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  booking_id   uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES tr_bookings (tenant_id, id)
);
CREATE UNIQUE INDEX tr_payments_idem ON tr_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tr_tours', 'tr_bookings', 'tr_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION tr_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
CREATE FUNCTION tr_paid(p_booking uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM tr_payments WHERE tenant_id = app_tenant() AND booking_id = p_booking AND cancelled_at IS NULL $$;
-- Turda band joylar
CREATE FUNCTION tr_sold(p_tour uuid) RETURNS int
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(persons), 0)::int FROM tr_bookings WHERE tenant_id = app_tenant() AND tour_id = p_tour AND status = 'booked' $$;

-- p: {id?, name, destination, start_on, end_on, seats, price, cost?, includes?, status?}
CREATE FUNCTION tr_tour_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'id')::uuid; s date; e date; nseats int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('travel');
  IF tid IS NULL THEN
    s := (p->>'start_on')::date; e := (p->>'end_on')::date;
    IF s IS NULL OR e IS NULL OR e < s OR s < tr_today() THEN PERFORM app_error('invalid_date'); END IF;
    INSERT INTO tr_tours (tenant_id, name, destination, start_on, end_on, seats, price, cost, includes)
    VALUES (t, btrim(p->>'name'), btrim(p->>'destination'), s, e, (p->>'seats')::int, (p->>'price')::bigint, coalesce((p->>'cost')::bigint, 0), coalesce(btrim(p->>'includes'), ''))
    RETURNING id INTO tid;
    PERFORM audit('tr.tour', 'tr_tour', tid, p);
  ELSE
    PERFORM 1 FROM tr_tours WHERE tenant_id = t AND id = tid FOR UPDATE;
    IF NOT FOUND THEN PERFORM app_error('tour_not_found'); END IF;
    nseats := (p->>'seats')::int;
    IF nseats IS NOT NULL AND nseats < tr_sold(tid) THEN PERFORM app_error('no_seats', jsonb_build_object('sold', tr_sold(tid))); END IF;
    IF p->>'status' = 'cancelled' AND EXISTS (SELECT 1 FROM tr_bookings WHERE tenant_id = t AND tour_id = tid AND status = 'booked') THEN
      PERFORM app_error('tour_has_bookings');
    END IF;
    UPDATE tr_tours SET name = coalesce(btrim(p->>'name'), name), destination = coalesce(btrim(p->>'destination'), destination),
      start_on = coalesce((p->>'start_on')::date, start_on), end_on = coalesce((p->>'end_on')::date, end_on), seats = coalesce(nseats, tr_tours.seats),
      price = coalesce((p->>'price')::bigint, price), cost = coalesce((p->>'cost')::bigint, cost), includes = coalesce(btrim(p->>'includes'), includes),
      status = coalesce(p->>'status', status)
    WHERE tenant_id = t AND id = tid;
    PERFORM audit('tr.tour_edit', 'tr_tour', tid, p);
  END IF;
  RETURN jsonb_build_object('id', tid, 'sold', tr_sold(tid));
EXCEPTION WHEN check_violation THEN
  PERFORM app_error('invalid_date');
END $$;

-- Bron. p: {tour_id, customer_name, phone, passport?, persons, price?, note?}
CREATE FUNCTION tr_book(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tr record; bid uuid; num int; n int := (p->>'persons')::int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('travel');
  SELECT * INTO tr FROM tr_tours WHERE tenant_id = t AND id = (p->>'tour_id')::uuid FOR UPDATE;
  IF tr.id IS NULL THEN PERFORM app_error('tour_not_found'); END IF;
  IF tr.status <> 'open' OR tr.start_on < tr_today() THEN PERFORM app_error('tour_closed'); END IF;
  IF n IS NULL OR n < 1 THEN PERFORM app_error('invalid_amount'); END IF;
  IF tr_sold(tr.id) + n > tr.seats THEN PERFORM app_error('no_seats', jsonb_build_object('free', tr.seats - tr_sold(tr.id))); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('tr_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM tr_bookings WHERE tenant_id = t;
  INSERT INTO tr_bookings (tenant_id, number, tour_id, customer_name, phone, passport, persons, price, note, created_by)
  VALUES (t, num, tr.id, btrim(p->>'customer_name'), p->>'phone', upper(coalesce(btrim(p->>'passport'), '')), n, coalesce((p->>'price')::bigint, tr.price),
          coalesce(btrim(p->>'note'), ''), app_user_id())
  RETURNING id INTO bid;
  PERFORM audit('tr.book', 'tr_booking', bid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'total', total, 'free', tr.seats - tr_sold(tr.id)) FROM tr_bookings WHERE tenant_id = t AND id = bid);
END $$;

-- Bronni bekor qilish (to'lovlar avval bekor qilinadi)
CREATE FUNCTION tr_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('travel');
  SELECT status INTO st FROM tr_bookings WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('tr_booking_not_found'); END IF;
  IF st = 'cancelled' THEN PERFORM app_error('already_cancelled'); END IF;
  IF tr_paid(p_id) > 0 THEN PERFORM app_error('event_has_payments'); END IF;
  UPDATE tr_bookings SET status = 'cancelled' WHERE tenant_id = t AND id = p_id;
  PERFORM audit('tr.cancel', 'tr_booking', p_id, '{}');
  RETURN jsonb_build_object('id', p_id, 'status', 'cancelled');
END $$;

-- To'lov. p: {booking_id, amount?, payment_type, paid_on?, idempotency_key?}
CREATE FUNCTION tr_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); b record; pid uuid; amt bigint; d date := coalesce((p->>'paid_on')::date, tr_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('travel');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM tr_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO b FROM tr_bookings WHERE tenant_id = t AND id = (p->>'booking_id')::uuid FOR UPDATE;
  IF b.id IS NULL THEN PERFORM app_error('tr_booking_not_found'); END IF;
  IF b.status = 'cancelled' THEN PERFORM app_error('already_cancelled'); END IF;
  amt := coalesce((p->>'amount')::bigint, b.total - tr_paid(b.id));
  IF amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > tr_today() OR d < tr_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO tr_payments (tenant_id, booking_id, amount, payment_type, paid_on, user_id, idem_key)
  VALUES (t, b.id, amt, p->>'payment_type', d, app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('tr.pay', 'tr_booking', b.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'paid', tr_paid(b.id), 'debt', b.total - tr_paid(b.id));
END $$;

CREATE FUNCTION tr_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; bid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('travel');
  SELECT cancelled_at, booking_id INTO c, bid FROM tr_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF bid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE tr_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('tr.pay_cancel', 'tr_booking', bid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'paid', tr_paid(bid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON tr_tours, tr_bookings, tr_payments TO app_user;
GRANT SELECT ON tr_tours, tr_bookings, tr_payments TO app_worker;
GRANT EXECUTE ON FUNCTION tr_today(), tr_paid(uuid), tr_sold(uuid), tr_tour_save(jsonb), tr_book(jsonb), tr_cancel(uuid), tr_pay(jsonb), tr_pay_cancel(uuid) TO app_user;
