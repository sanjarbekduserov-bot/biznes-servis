-- 041: To'yxona va tadbirlar (ERPNext Event / Venue Booking). Modul events: to'yxona, restoran zali, banket zali.
-- Zal (sig'imi, ijara narxi) → bron: sana va smena (kunduzi / kechqurun), tadbir turi, mehmonlar soni, menyu (kishi boshiga narx),
-- qo'shimcha xizmatlar. Jami = mehmonlar × kishi boshiga + zal + qo'shimcha. Bir zalda bir kun bir smenada faqat bitta faol bron.
-- Holat: bron → tasdiqlandi → o'tkazildi / bekor. To'lovlar (avans, qolgani) buxgalteriyada Dt kassa — Kt 9030.

CREATE TABLE ev_halls (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  capacity  int NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
  price     bigint NOT NULL DEFAULT 0 CHECK (price >= 0),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE ev_menus (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  price     bigint NOT NULL CHECK (price >= 0),
  items     text NOT NULL DEFAULT '' CHECK (length(items) <= 1000),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE ev_bookings (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  hall_id       uuid NOT NULL,
  event_on      date NOT NULL,
  shift         text NOT NULL DEFAULT 'kechqurun' CHECK (shift IN ('kunduzi','kechqurun')),
  kind          text NOT NULL DEFAULT 'toy' CHECK (kind IN ('toy','nahor','tugilgan_kun','korporativ','boshqa')),
  customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  phone         text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  guests        int NOT NULL CHECK (guests BETWEEN 1 AND 10000),
  menu_id       uuid,
  per_person    bigint NOT NULL DEFAULT 0 CHECK (per_person >= 0),
  hall_price    bigint NOT NULL DEFAULT 0 CHECK (hall_price >= 0),
  extras        bigint NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extras_note   text NOT NULL DEFAULT '' CHECK (length(extras_note) <= 500),
  total         bigint GENERATED ALWAYS AS (guests * per_person + hall_price + extras) STORED,
  status        text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','confirmed','done','cancelled')),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, hall_id) REFERENCES ev_halls (tenant_id, id),
  FOREIGN KEY (tenant_id, menu_id) REFERENCES ev_menus (tenant_id, id)
);
-- Bir zal, bir kun, bir smena — bitta faol bron
CREATE UNIQUE INDEX ev_bookings_slot ON ev_bookings (tenant_id, hall_id, event_on, shift) WHERE status <> 'cancelled';
CREATE INDEX ev_bookings_day ON ev_bookings (tenant_id, event_on);

CREATE TABLE ev_payments (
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
  FOREIGN KEY (tenant_id, booking_id) REFERENCES ev_bookings (tenant_id, id)
);
CREATE UNIQUE INDEX ev_payments_idem ON ev_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ev_halls', 'ev_menus', 'ev_bookings', 'ev_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION ev_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
CREATE FUNCTION ev_paid(p_booking uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM ev_payments WHERE tenant_id = app_tenant() AND booking_id = p_booking AND cancelled_at IS NULL $$;

-- p: {id?, name, capacity, price?, archived?}
CREATE FUNCTION ev_hall_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); hid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('events');
  IF hid IS NULL THEN
    INSERT INTO ev_halls (tenant_id, name, capacity, price) VALUES (t, btrim(p->>'name'), (p->>'capacity')::int, coalesce((p->>'price')::bigint, 0))
    RETURNING id INTO hid;
  ELSE
    UPDATE ev_halls SET name = coalesce(btrim(p->>'name'), name), capacity = coalesce((p->>'capacity')::int, capacity), price = coalesce((p->>'price')::bigint, price),
      archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = hid;
    IF NOT FOUND THEN PERFORM app_error('hall_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', hid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('hall_exists');
END $$;

-- p: {id?, name, price, items?, archived?}
CREATE FUNCTION ev_menu_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); mid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('events');
  IF mid IS NULL THEN
    INSERT INTO ev_menus (tenant_id, name, price, items) VALUES (t, btrim(p->>'name'), (p->>'price')::bigint, coalesce(btrim(p->>'items'), ''))
    RETURNING id INTO mid;
  ELSE
    UPDATE ev_menus SET name = coalesce(btrim(p->>'name'), name), price = coalesce((p->>'price')::bigint, price), items = coalesce(btrim(p->>'items'), items),
      archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = mid;
    IF NOT FOUND THEN PERFORM app_error('menu_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', mid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('menu_exists');
END $$;

-- Bron (yaratish yoki o'zgartirish). p: {id?, hall_id, event_on, shift?, kind?, customer_name, phone, guests, menu_id?, per_person?, hall_price?, extras?, extras_note?, note?}
-- Narxlar berilmasa — menyu va zaldan. O'tgan kunga yangi bron yo'q; mehmonlar zal sig'imidan oshmaydi.
CREATE FUNCTION ev_book(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); bid uuid := (p->>'id')::uuid; bst text; bhall uuid; bday date; bguests int; hid uuid; hcap int; hprice bigint; mprice bigint; num int; d date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('events');
  IF bid IS NOT NULL THEN
    SELECT status, hall_id, event_on, guests INTO bst, bhall, bday, bguests FROM ev_bookings WHERE tenant_id = t AND id = bid FOR UPDATE;
    IF bst IS NULL THEN PERFORM app_error('event_not_found'); END IF;
    IF bst IN ('done', 'cancelled') THEN PERFORM app_error('event_closed'); END IF;
  END IF;
  SELECT id, capacity, price INTO hid, hcap, hprice FROM ev_halls WHERE tenant_id = t AND id = coalesce((p->>'hall_id')::uuid, bhall) AND NOT archived;
  IF hid IS NULL THEN PERFORM app_error('hall_not_found'); END IF;
  IF p->>'menu_id' IS NOT NULL THEN
    SELECT price INTO mprice FROM ev_menus WHERE tenant_id = t AND id = (p->>'menu_id')::uuid;
    IF NOT FOUND THEN PERFORM app_error('menu_not_found'); END IF;
  END IF;
  d := coalesce((p->>'event_on')::date, bday);
  IF d IS NULL OR (bid IS NULL AND d < ev_today()) OR d > ev_today() + 730 THEN PERFORM app_error('invalid_date'); END IF;
  IF coalesce((p->>'guests')::int, bguests) > hcap THEN PERFORM app_error('hall_too_small', jsonb_build_object('capacity', hcap)); END IF;
  IF bid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('ev_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM ev_bookings WHERE tenant_id = t;
    INSERT INTO ev_bookings (tenant_id, number, hall_id, event_on, shift, kind, customer_name, phone, guests, menu_id, per_person, hall_price, extras, extras_note, note, created_by)
    VALUES (t, num, hid, d, coalesce(p->>'shift', 'kechqurun'), coalesce(p->>'kind', 'toy'), btrim(p->>'customer_name'), p->>'phone', (p->>'guests')::int,
            (p->>'menu_id')::uuid, coalesce((p->>'per_person')::bigint, mprice, 0), coalesce((p->>'hall_price')::bigint, hprice), coalesce((p->>'extras')::bigint, 0),
            coalesce(btrim(p->>'extras_note'), ''), coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO bid;
    PERFORM audit('ev.book', 'ev_booking', bid, p);
  ELSE
    UPDATE ev_bookings SET hall_id = hid, event_on = d, shift = coalesce(p->>'shift', shift), kind = coalesce(p->>'kind', kind),
      customer_name = coalesce(btrim(p->>'customer_name'), customer_name), phone = coalesce(p->>'phone', phone), guests = coalesce((p->>'guests')::int, guests),
      menu_id = CASE WHEN p ? 'menu_id' THEN (p->>'menu_id')::uuid ELSE menu_id END,
      per_person = coalesce((p->>'per_person')::bigint, CASE WHEN p ? 'menu_id' THEN mprice END, per_person),
      hall_price = coalesce((p->>'hall_price')::bigint, hall_price), extras = coalesce((p->>'extras')::bigint, extras),
      extras_note = coalesce(btrim(p->>'extras_note'), extras_note), note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = bid;
    PERFORM audit('ev.edit', 'ev_booking', bid, p);
  END IF;
  RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'total', total) FROM ev_bookings WHERE tenant_id = t AND id = bid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('hall_busy');
END $$;

-- Holat. p: {id, status}. reserved → confirmed | cancelled; confirmed → done | cancelled | reserved. O'tkazildi — kuni kelgach.
-- Bekor qilish — to'lovlar bekor qilingach (pul qaytarilgani aniq bo'lsin).
CREATE FUNCTION ev_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); b record; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('events');
  SELECT * INTO b FROM ev_bookings WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF b.id IS NULL THEN PERFORM app_error('event_not_found'); END IF;
  IF NOT ((b.status = 'reserved' AND ns IN ('confirmed', 'cancelled')) OR (b.status = 'confirmed' AND ns IN ('done', 'cancelled', 'reserved'))) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', b.status, 'to', ns));
  END IF;
  IF ns = 'done' AND b.event_on > ev_today() THEN PERFORM app_error('too_early'); END IF;
  IF ns = 'cancelled' AND ev_paid(b.id) > 0 THEN PERFORM app_error('event_has_payments'); END IF;
  UPDATE ev_bookings SET status = ns WHERE tenant_id = t AND id = b.id;
  PERFORM audit('ev.status', 'ev_booking', b.id, jsonb_build_object('from', b.status, 'to', ns));
  RETURN jsonb_build_object('id', b.id, 'status', ns);
END $$;

-- To'lov. p: {booking_id, amount?, payment_type, paid_on?, idempotency_key?} — summa berilmasa qolgan qarz
CREATE FUNCTION ev_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); b record; pid uuid; amt bigint; d date := coalesce((p->>'paid_on')::date, ev_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('events');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM ev_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO b FROM ev_bookings WHERE tenant_id = t AND id = (p->>'booking_id')::uuid FOR UPDATE;
  IF b.id IS NULL THEN PERFORM app_error('event_not_found'); END IF;
  IF b.status = 'cancelled' THEN PERFORM app_error('event_closed'); END IF;
  amt := coalesce((p->>'amount')::bigint, b.total - ev_paid(b.id));
  IF amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > ev_today() OR d < ev_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO ev_payments (tenant_id, booking_id, amount, payment_type, paid_on, user_id, idem_key)
  VALUES (t, b.id, amt, p->>'payment_type', d, app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('ev.pay', 'ev_booking', b.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'paid', ev_paid(b.id), 'debt', b.total - ev_paid(b.id));
END $$;

CREATE FUNCTION ev_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; bid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('events');
  SELECT cancelled_at, booking_id INTO c, bid FROM ev_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF bid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE ev_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('ev.pay_cancel', 'ev_booking', bid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'paid', ev_paid(bid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON ev_halls, ev_menus, ev_bookings, ev_payments TO app_user;
GRANT SELECT ON ev_halls, ev_menus, ev_bookings, ev_payments TO app_worker;
GRANT EXECUTE ON FUNCTION ev_today(), ev_paid(uuid), ev_hall_save(jsonb), ev_menu_save(jsonb), ev_book(jsonb), ev_status(jsonb), ev_pay(jsonb), ev_pay_cancel(uuid) TO app_user;
