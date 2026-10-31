-- 048: Uy-joy mulkdorlari shirkati (TSJ). Modul hoa.
-- Xonadonlar (raqami, podyezd, qavat, maydon m², egasi, telefon, yashovchilar) → tariflar (m² ga, xonadonga, kishiga) →
-- oylik hisoblash (hoa_generate(oy): har tarif × har xonadon, takrorlanmaydi) → to'lovlar. Qarz = hisoblangan − to'langan.
-- Xarajatlar (tozalash, lift, elektr, suv, ta'mir, qorovul, boshqa) — shirkat pulining qayerga ketgani hisoboti.
-- Buxgalteriya: to'lov Dt kassa — Kt 9030; xarajat Dt 9420 — Kt kassa.

CREATE TABLE hoa_units (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  number     text NOT NULL CHECK (length(number) BETWEEN 1 AND 20),
  entrance   smallint CHECK (entrance BETWEEN 1 AND 50),
  floor      smallint CHECK (floor BETWEEN -5 AND 200),
  area_m2    numeric(8,2) NOT NULL CHECK (area_m2 > 0),
  owner_name text NOT NULL DEFAULT '' CHECK (length(owner_name) <= 160),
  phone      text CHECK (phone ~ '^\+998[0-9]{9}$'),
  residents  smallint NOT NULL DEFAULT 1 CHECK (residents BETWEEN 0 AND 50),
  archived   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number)
);

CREATE TABLE hoa_tariffs (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  basis     text NOT NULL CHECK (basis IN ('m2','unit','person')),
  rate      bigint NOT NULL CHECK (rate > 0),
  active    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE hoa_charges (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  unit_id   uuid NOT NULL,
  tariff_id uuid NOT NULL,
  month     date NOT NULL CHECK (month = date_trunc('month', month)::date),
  amount    bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, unit_id, tariff_id, month),
  FOREIGN KEY (tenant_id, unit_id) REFERENCES hoa_units (tenant_id, id),
  FOREIGN KEY (tenant_id, tariff_id) REFERENCES hoa_tariffs (tenant_id, id)
);

CREATE TABLE hoa_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  unit_id      uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, unit_id) REFERENCES hoa_units (tenant_id, id)
);
CREATE UNIQUE INDEX hoa_payments_idem ON hoa_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE hoa_expenses (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  kind         text NOT NULL CHECK (kind IN ('tozalash','lift','elektr','suv','tamir','qorovul','boshqa')),
  amount       bigint NOT NULL CHECK (amount > 0),
  method       text NOT NULL CHECK (method IN ('naqd','karta','click_payme','otkazma')),
  spent_on     date NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX hoa_expenses_idem ON hoa_expenses (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hoa_units', 'hoa_tariffs', 'hoa_charges', 'hoa_payments', 'hoa_expenses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION hoa_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
CREATE FUNCTION hoa_balance(p_unit uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('charged', c.s, 'paid', p.s, 'debt', c.s - p.s)
  FROM (SELECT coalesce(sum(amount), 0)::bigint AS s FROM hoa_charges WHERE tenant_id = app_tenant() AND unit_id = p_unit) c,
       (SELECT coalesce(sum(amount), 0)::bigint AS s FROM hoa_payments WHERE tenant_id = app_tenant() AND unit_id = p_unit AND cancelled_at IS NULL) p
$$;

-- p: {id?, number, entrance?, floor?, area_m2, owner_name?, phone?, residents?, archived?}
CREATE FUNCTION hoa_unit_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); uid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  IF uid IS NULL THEN
    INSERT INTO hoa_units (tenant_id, number, entrance, floor, area_m2, owner_name, phone, residents)
    VALUES (t, btrim(p->>'number'), (p->>'entrance')::smallint, (p->>'floor')::smallint, (p->>'area_m2')::numeric, coalesce(btrim(p->>'owner_name'), ''),
            nullif(p->>'phone', ''), coalesce((p->>'residents')::smallint, 1))
    RETURNING id INTO uid;
  ELSE
    UPDATE hoa_units SET number = coalesce(btrim(p->>'number'), number), entrance = CASE WHEN p ? 'entrance' THEN (p->>'entrance')::smallint ELSE entrance END,
      floor = CASE WHEN p ? 'floor' THEN (p->>'floor')::smallint ELSE floor END, area_m2 = coalesce((p->>'area_m2')::numeric, area_m2),
      owner_name = coalesce(btrim(p->>'owner_name'), owner_name), phone = CASE WHEN p ? 'phone' THEN nullif(p->>'phone', '') ELSE phone END,
      residents = coalesce((p->>'residents')::smallint, residents), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = uid;
    IF NOT FOUND THEN PERFORM app_error('hoa_unit_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', uid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('hoa_unit_exists');
END $$;

-- p: {id?, name, basis, rate, active?}
CREATE FUNCTION hoa_tariff_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  IF tid IS NULL THEN
    INSERT INTO hoa_tariffs (tenant_id, name, basis, rate) VALUES (t, btrim(p->>'name'), p->>'basis', (p->>'rate')::bigint) RETURNING id INTO tid;
  ELSE
    UPDATE hoa_tariffs SET name = coalesce(btrim(p->>'name'), name), rate = coalesce((p->>'rate')::bigint, rate), active = coalesce((p->>'active')::boolean, active)
    WHERE tenant_id = t AND id = tid;
    IF NOT FOUND THEN PERFORM app_error('tariff_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', tid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('tariff_exists');
END $$;

-- Oylik hisoblash: faol tariflar × faol xonadonlar; takrorlanmaydi; kelajak oy — yo'q
CREATE FUNCTION hoa_generate(p_month date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); m date := date_trunc('month', p_month)::date; n int; s bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  IF m > date_trunc('month', hoa_today()) OR m < date_trunc('month', hoa_today()) - interval '24 months' THEN PERFORM app_error('invalid_date'); END IF;
  WITH ins AS (
    INSERT INTO hoa_charges (tenant_id, unit_id, tariff_id, month, amount)
    SELECT t, u.id, tr.id, m, round(CASE tr.basis WHEN 'm2' THEN u.area_m2 * tr.rate WHEN 'person' THEN u.residents * tr.rate ELSE tr.rate END)::bigint
    FROM hoa_units u CROSS JOIN hoa_tariffs tr
    WHERE u.tenant_id = t AND tr.tenant_id = t AND NOT u.archived AND tr.active
    ON CONFLICT (tenant_id, unit_id, tariff_id, month) DO NOTHING RETURNING amount
  ) SELECT count(*), coalesce(sum(amount), 0) INTO n, s FROM ins;
  IF n > 0 THEN PERFORM audit('hoa.generate', 'tenant', t, jsonb_build_object('month', m, 'count', n, 'sum', s)); END IF;
  RETURN jsonb_build_object('month', m, 'charges', n, 'sum', s);
END $$;

-- To'lov. p: {unit_id, amount, payment_type, paid_on?, idempotency_key?}
CREATE FUNCTION hoa_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); uid uuid := (p->>'unit_id')::uuid; pid uuid; d date := coalesce((p->>'paid_on')::date, hoa_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM hoa_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'balance', hoa_balance(uid), 'replayed', true); END IF;
  END IF;
  PERFORM 1 FROM hoa_units WHERE tenant_id = t AND id = uid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('hoa_unit_not_found'); END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > hoa_today() OR d < hoa_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO hoa_payments (tenant_id, unit_id, amount, payment_type, paid_on, user_id, idem_key)
  VALUES (t, uid, (p->>'amount')::bigint, p->>'payment_type', d, app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('hoa.pay', 'hoa_unit', uid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'balance', hoa_balance(uid));
END $$;

CREATE FUNCTION hoa_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; uid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  SELECT cancelled_at, unit_id INTO c, uid FROM hoa_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF uid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE hoa_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('hoa.pay_cancel', 'hoa_unit', uid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'balance', hoa_balance(uid));
END $$;

-- Xarajat. p: {kind, amount, method, spent_on?, note?, idempotency_key?}
CREATE FUNCTION hoa_expense_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); eid uuid; d date := coalesce((p->>'spent_on')::date, hoa_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO eid FROM hoa_expenses WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF eid IS NOT NULL THEN RETURN jsonb_build_object('id', eid, 'replayed', true); END IF;
  END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'method', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > hoa_today() OR d < hoa_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO hoa_expenses (tenant_id, kind, amount, method, spent_on, note, user_id, idem_key)
  VALUES (t, p->>'kind', (p->>'amount')::bigint, p->>'method', d, coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key') RETURNING id INTO eid;
  PERFORM audit('hoa.expense', 'tenant', t, p - 'idempotency_key');
  RETURN jsonb_build_object('id', eid);
END $$;

CREATE FUNCTION hoa_expense_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('hoa');
  UPDATE hoa_expenses SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL;
  IF NOT FOUND THEN PERFORM app_error('already_cancelled'); END IF;
  RETURN jsonb_build_object('id', p_id);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON hoa_units, hoa_tariffs, hoa_charges, hoa_payments, hoa_expenses TO app_user;
GRANT SELECT ON hoa_units, hoa_tariffs, hoa_charges, hoa_payments, hoa_expenses TO app_worker;
GRANT EXECUTE ON FUNCTION hoa_today(), hoa_balance(uuid), hoa_unit_save(jsonb), hoa_tariff_save(jsonb), hoa_generate(date), hoa_pay(jsonb), hoa_pay_cancel(uuid),
  hoa_expense_add(jsonb), hoa_expense_cancel(uuid) TO app_user;
