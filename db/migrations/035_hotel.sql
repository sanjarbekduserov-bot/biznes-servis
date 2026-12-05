-- 035: Mehmonxona (ERPNext Hospitality: Hotel Room, Hotel Room Reservation). Modul hotel.
-- Xona: raqam, turi, kechalik narx, tozalik holati (clean / dirty / repair). Bron: mehmon, xona, kelish va ketish sanalari
-- (kechalar = ketish − kelish), summa = kechalar × narx (bron paytidagi), holat booked → checked_in → checked_out; cancelled.
-- Bir xonada faol bronlar kunlari ustma-ust tushmaydi. Chiqishda xona "dirty" bo'ladi. To'lovlar (avans ham) — hb_payments.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman','bookkeeper','accountant','receptionist','doctor'));

CREATE TABLE hb_rooms (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  number    text NOT NULL CHECK (length(number) BETWEEN 1 AND 20),
  kind      text NOT NULL DEFAULT '' CHECK (length(kind) <= 60),          -- Standart, Lyuks, Oilaviy…
  beds      smallint NOT NULL DEFAULT 2 CHECK (beds BETWEEN 1 AND 20),
  price     bigint NOT NULL CHECK (price >= 0),                            -- bir kecha
  state     text NOT NULL DEFAULT 'clean' CHECK (state IN ('clean','dirty','repair')),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number)
);

CREATE TABLE hb_bookings (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  number      int NOT NULL,
  room_id     uuid NOT NULL,
  guest_name  text NOT NULL CHECK (length(guest_name) BETWEEN 1 AND 160),
  guest_phone text NOT NULL DEFAULT '' CHECK (guest_phone = '' OR guest_phone ~ '^\+998[0-9]{9}$'),
  document    text NOT NULL DEFAULT '' CHECK (length(document) <= 40),    -- pasport seriya/raqam
  guests      smallint NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 20),
  check_in    date NOT NULL,
  check_out   date NOT NULL,
  nights      int GENERATED ALWAYS AS (check_out - check_in) STORED,
  price       bigint NOT NULL CHECK (price >= 0),                          -- kechalik (bron paytidagi)
  total       bigint NOT NULL CHECK (total >= 0),
  status      text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','checked_in','checked_out','cancelled')),
  source      text NOT NULL DEFAULT 'qongiroq' CHECK (source IN ('qongiroq','keldi','booking','telegram','boshqa')),
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, room_id) REFERENCES hb_rooms (tenant_id, id),
  CHECK (check_out > check_in AND check_out - check_in <= 365)
);
CREATE INDEX hb_bookings_room ON hb_bookings (tenant_id, room_id, check_in);

CREATE TABLE hb_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  booking_id   uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme')),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES hb_bookings (tenant_id, id)
);
CREATE UNIQUE INDEX hb_payments_idem ON hb_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hb_rooms', 'hb_bookings', 'hb_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION hb_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

CREATE FUNCTION hb_paid(p_booking uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM hb_payments WHERE tenant_id = app_tenant() AND booking_id = p_booking AND cancelled_at IS NULL $$;

-- p: {id?, number, kind?, beds?, price, state?, archived?}
CREATE FUNCTION hb_room_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); rid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hotel');
  IF rid IS NULL THEN
    INSERT INTO hb_rooms (tenant_id, number, kind, beds, price) VALUES (t, btrim(p->>'number'), coalesce(btrim(p->>'kind'), ''), coalesce((p->>'beds')::smallint, 2), (p->>'price')::bigint)
    RETURNING id INTO rid;
  ELSE
    UPDATE hb_rooms SET number = coalesce(btrim(p->>'number'), number), kind = coalesce(btrim(p->>'kind'), kind), beds = coalesce((p->>'beds')::smallint, beds),
      price = coalesce((p->>'price')::bigint, price), state = coalesce(p->>'state', state), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = rid;
    IF NOT FOUND THEN PERFORM app_error('room_not_found'); END IF;
  END IF;
  PERFORM audit('hb.room', 'hb_room', rid, p);
  RETURN jsonb_build_object('id', rid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('room_exists');
END $$;

-- Bron. p: {id?, room_id, guest_name, guest_phone?, document?, guests?, check_in, check_out, price?, source?, note?}
CREATE FUNCTION hb_book(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); bid uuid := (p->>'id')::uuid; r record; ci date := (p->>'check_in')::date; co date := (p->>'check_out')::date; pr bigint; num int; st text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hotel');
  SELECT * INTO r FROM hb_rooms WHERE tenant_id = t AND id = (p->>'room_id')::uuid AND NOT archived FOR UPDATE;
  IF r.id IS NULL THEN PERFORM app_error('room_not_found'); END IF;
  IF ci IS NULL OR co IS NULL OR co <= ci OR co - ci > 365 THEN PERFORM app_error('invalid_date'); END IF;
  IF bid IS NULL AND ci < hb_today() - 30 THEN PERFORM app_error('invalid_date'); END IF;   -- kechikib kiritilgan mehmon — oy orqagacha
  IF bid IS NOT NULL THEN
    SELECT status INTO st FROM hb_bookings WHERE tenant_id = t AND id = bid FOR UPDATE;
    IF st IS NULL THEN PERFORM app_error('booking_not_found'); END IF;
    IF st IN ('checked_out', 'cancelled') THEN PERFORM app_error('booking_closed'); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM hb_bookings WHERE tenant_id = t AND room_id = r.id AND status IN ('booked', 'checked_in')
             AND id IS DISTINCT FROM bid AND check_in < co AND check_out > ci) THEN
    PERFORM app_error('room_busy');
  END IF;
  pr := coalesce((p->>'price')::bigint, r.price);
  IF bid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('hb_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM hb_bookings WHERE tenant_id = t;
    INSERT INTO hb_bookings (tenant_id, number, room_id, guest_name, guest_phone, document, guests, check_in, check_out, price, total, source, note, created_by)
    VALUES (t, num, r.id, btrim(p->>'guest_name'), coalesce(p->>'guest_phone', ''), coalesce(btrim(p->>'document'), ''), coalesce((p->>'guests')::smallint, 1),
            ci, co, pr, pr * (co - ci), coalesce(p->>'source', 'qongiroq'), coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO bid;
  ELSE
    UPDATE hb_bookings SET room_id = r.id, guest_name = coalesce(btrim(p->>'guest_name'), guest_name), guest_phone = coalesce(p->>'guest_phone', guest_phone),
      document = coalesce(btrim(p->>'document'), document), guests = coalesce((p->>'guests')::smallint, guests), check_in = ci, check_out = co,
      price = pr, total = pr * (co - ci), source = coalesce(p->>'source', source), note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = bid;
  END IF;
  PERFORM audit('hb.book', 'hb_booking', bid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'nights', nights, 'total', total) FROM hb_bookings WHERE tenant_id = t AND id = bid);
END $$;

-- Holat: booked → checked_in (kelish kuni yoki undan keyin) → checked_out (xona dirty); booked → cancelled.
-- Chiqishda qarz qolsa — booking_unpaid (force: true bilan baribir chiqariladi).
CREATE FUNCTION hb_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); b record; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hotel');
  SELECT * INTO b FROM hb_bookings WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF b.id IS NULL THEN PERFORM app_error('booking_not_found'); END IF;
  IF NOT ((b.status = 'booked' AND ns IN ('checked_in', 'cancelled')) OR (b.status = 'checked_in' AND ns = 'checked_out')) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', b.status, 'to', ns));
  END IF;
  IF ns = 'checked_in' AND b.check_in > hb_today() THEN PERFORM app_error('too_early'); END IF;
  IF ns = 'checked_out' AND hb_paid(b.id) < b.total AND NOT coalesce((p->>'force')::boolean, false) THEN
    PERFORM app_error('booking_unpaid', jsonb_build_object('debt', b.total - hb_paid(b.id)));
  END IF;
  UPDATE hb_bookings SET status = ns WHERE tenant_id = t AND id = b.id;
  IF ns = 'checked_out' THEN UPDATE hb_rooms SET state = 'dirty' WHERE tenant_id = t AND id = b.room_id; END IF;
  PERFORM audit('hb.status', 'hb_booking', b.id, jsonb_build_object('from', b.status, 'to', ns));
  RETURN jsonb_build_object('id', b.id, 'status', ns);
END $$;

-- To'lov. p: {booking_id, amount, payment_type, idempotency_key?}
CREATE FUNCTION hb_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); b record; pid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hotel');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM hb_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO b FROM hb_bookings WHERE tenant_id = t AND id = (p->>'booking_id')::uuid FOR UPDATE;
  IF b.id IS NULL THEN PERFORM app_error('booking_not_found'); END IF;
  IF b.status = 'cancelled' THEN PERFORM app_error('booking_closed'); END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO hb_payments (tenant_id, booking_id, amount, payment_type, user_id, idem_key)
  VALUES (t, b.id, (p->>'amount')::bigint, p->>'payment_type', app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('hb.pay', 'hb_booking', b.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'paid', hb_paid(b.id), 'debt', b.total - hb_paid(b.id));
END $$;

CREATE FUNCTION hb_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; bid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hotel');
  SELECT cancelled_at, booking_id INTO c, bid FROM hb_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF bid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE hb_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('hb.pay_cancel', 'hb_booking', bid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('id', p_id);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON hb_rooms, hb_bookings, hb_payments TO app_user;
GRANT SELECT ON hb_rooms, hb_bookings, hb_payments TO app_worker;
GRANT EXECUTE ON FUNCTION hb_today(), hb_paid(uuid), hb_room_save(jsonb), hb_book(jsonb), hb_status(jsonb), hb_pay(jsonb), hb_pay_cancel(uuid) TO app_user;
