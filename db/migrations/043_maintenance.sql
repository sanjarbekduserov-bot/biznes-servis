-- 043: Texnik xizmat shartnomalari (ERPNext Maintenance Schedule / Maintenance Visit). Modul maintenance, rol technician.
-- Konditsioner, lift, qozon, generator, kamera servisi: mijoz → shartnoma (obyekt, har necha oyda tashrif, bir tashrif narxi,
-- mas'ul usta) → rejalashtirilgan tashriflar (mt_generate(gacha): boshlanish sanasidan har N oyda, takrorlanmaydi) →
-- usta bajardi (hisobot) / o'tkazib yuborildi / bekor. Hisoblangan = bajarilgan tashriflar narxi; qarz = hisoblangan − to'langan.
-- To'lovlar: Dt kassa — Kt 9030. Shu yerda acc_auto_lines ga to'yxona (041) va turizm (042) to'lovlari ham qo'shiladi.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman','bookkeeper','accountant','receptionist','doctor','courier','driver','technician'));

CREATE TABLE mt_clients (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  phone     text CHECK (phone ~ '^\+998[0-9]{9}$'),
  address   text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE mt_contracts (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  client_id     uuid NOT NULL,
  object        text NOT NULL CHECK (length(object) BETWEEN 1 AND 200),
  every_months  smallint NOT NULL CHECK (every_months IN (1, 2, 3, 6, 12)),
  fee           bigint NOT NULL CHECK (fee >= 0),
  start_on      date NOT NULL,
  end_on        date,
  technician_id uuid,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, client_id) REFERENCES mt_clients (tenant_id, id),
  FOREIGN KEY (tenant_id, technician_id) REFERENCES users (tenant_id, id),
  CHECK (end_on IS NULL OR end_on >= start_on)
);

CREATE TABLE mt_visits (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  contract_id   uuid NOT NULL,
  planned_on    date NOT NULL,
  technician_id uuid,
  status        text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','missed','cancelled')),
  amount        bigint NOT NULL DEFAULT 0 CHECK (amount >= 0),
  report        text NOT NULL DEFAULT '' CHECK (length(report) <= 2000),
  done_on       date,
  done_by       uuid,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, contract_id, planned_on),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES mt_contracts (tenant_id, id),
  FOREIGN KEY (tenant_id, technician_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX mt_visits_day ON mt_visits (tenant_id, planned_on);

CREATE TABLE mt_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  contract_id  uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contract_id) REFERENCES mt_contracts (tenant_id, id)
);
CREATE UNIQUE INDEX mt_payments_idem ON mt_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mt_clients', 'mt_contracts', 'mt_visits', 'mt_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION mt_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;
CREATE FUNCTION mt_balance(p_contract uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('charged', c.s, 'paid', p.s, 'debt', c.s - p.s)
  FROM (SELECT coalesce(sum(amount), 0)::bigint AS s FROM mt_visits WHERE tenant_id = app_tenant() AND contract_id = p_contract AND status = 'done') c,
       (SELECT coalesce(sum(amount), 0)::bigint AS s FROM mt_payments WHERE tenant_id = app_tenant() AND contract_id = p_contract AND cancelled_at IS NULL) p
$$;

-- p: {id?, name, phone?, address?}
CREATE FUNCTION mt_client_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  IF cid IS NULL THEN
    INSERT INTO mt_clients (tenant_id, name, phone, address) VALUES (t, btrim(p->>'name'), nullif(p->>'phone', ''), coalesce(btrim(p->>'address'), ''))
    RETURNING id INTO cid;
  ELSE
    UPDATE mt_clients SET name = coalesce(btrim(p->>'name'), name), phone = CASE WHEN p ? 'phone' THEN nullif(p->>'phone', '') ELSE phone END,
      address = coalesce(btrim(p->>'address'), address)
    WHERE tenant_id = t AND id = cid;
    IF NOT FOUND THEN PERFORM app_error('mt_client_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', cid);
END $$;

-- Tashriflarni rejalashtirish: faol shartnomalar, boshlanishdan har N oyda, gacha (bugundan 1 yil ichida), takrorlanmaydi
CREATE FUNCTION mt_generate(p_until date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); n int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  IF p_until IS NULL OR p_until > mt_today() + 366 THEN PERFORM app_error('invalid_date'); END IF;
  WITH ins AS (
    INSERT INTO mt_visits (tenant_id, contract_id, planned_on, technician_id)
    SELECT t, c.id, d.day, c.technician_id
    FROM mt_contracts c
    CROSS JOIN LATERAL (SELECT (c.start_on + make_interval(months => c.every_months * g))::date AS day FROM generate_series(0, 240) g) d
    WHERE c.tenant_id = t AND c.status = 'active' AND d.day <= p_until AND (c.end_on IS NULL OR d.day <= c.end_on)
    ON CONFLICT (tenant_id, contract_id, planned_on) DO NOTHING RETURNING 1
  ) SELECT count(*) INTO n FROM ins;
  RETURN jsonb_build_object('visits', n);
END $$;

-- Shartnoma. p: {client_id, object, every_months, fee, start_on, end_on?, technician_id?, note?} — 3 oylik tashriflar darhol rejalashtiriladi
CREATE FUNCTION mt_contract_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid; num int; s date := (p->>'start_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  IF NOT EXISTS (SELECT 1 FROM mt_clients WHERE tenant_id = t AND id = (p->>'client_id')::uuid) THEN PERFORM app_error('mt_client_not_found'); END IF;
  IF p->>'technician_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'technician_id')::uuid AND status = 'active') THEN
    PERFORM app_error('user_not_found');
  END IF;
  IF s IS NULL OR s < mt_today() - 366 OR ((p->>'end_on')::date IS NOT NULL AND (p->>'end_on')::date < s) THEN PERFORM app_error('invalid_date'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mt_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM mt_contracts WHERE tenant_id = t;
  INSERT INTO mt_contracts (tenant_id, number, client_id, object, every_months, fee, start_on, end_on, technician_id, note)
  VALUES (t, num, (p->>'client_id')::uuid, btrim(p->>'object'), (p->>'every_months')::smallint, (p->>'fee')::bigint, s, (p->>'end_on')::date,
          (p->>'technician_id')::uuid, coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO cid;
  PERFORM mt_generate(greatest(mt_today(), s) + 92);
  PERFORM audit('mt.contract', 'mt_contract', cid, p);
  RETURN jsonb_build_object('id', cid, 'number', num);
END $$;

-- Tahrir / tugatish. p: {id, technician_id?, fee?, note?, end_on?} — end_on berilsa tugaydi, keyingi rejadagi tashriflar bekor
CREATE FUNCTION mt_contract_update(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record; e date := (p->>'end_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  SELECT * INTO c FROM mt_contracts WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('contract_not_found'); END IF;
  IF c.status = 'ended' THEN PERFORM app_error('lease_ended'); END IF;
  IF e IS NOT NULL AND e < c.start_on THEN PERFORM app_error('invalid_date'); END IF;
  UPDATE mt_contracts SET technician_id = CASE WHEN p ? 'technician_id' THEN (p->>'technician_id')::uuid ELSE technician_id END,
    fee = coalesce((p->>'fee')::bigint, fee), note = coalesce(btrim(p->>'note'), note),
    end_on = coalesce(e, end_on), status = CASE WHEN e IS NOT NULL THEN 'ended' ELSE status END
  WHERE tenant_id = t AND id = c.id;
  -- Yangi usta — kelgusi rejadagi tashriflarga ham
  IF p ? 'technician_id' THEN
    UPDATE mt_visits SET technician_id = (p->>'technician_id')::uuid WHERE tenant_id = t AND contract_id = c.id AND status = 'planned';
  END IF;
  IF e IS NOT NULL THEN
    UPDATE mt_visits SET status = 'cancelled' WHERE tenant_id = t AND contract_id = c.id AND status = 'planned' AND planned_on > e;
  END IF;
  PERFORM audit('mt.contract_update', 'mt_contract', c.id, p);
  RETURN jsonb_build_object('id', c.id, 'balance', mt_balance(c.id));
END $$;

-- Tashrif holati. p: {id, status, report?, amount?, planned_on?} — done: summa shartnoma narxidan (o'zgartirsa bo'ladi); missed/cancelled; planned — boshqa kunga
CREATE FUNCTION mt_visit_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); v record; fee bigint; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  SELECT * INTO v FROM mt_visits WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF v.id IS NULL THEN PERFORM app_error('visit_not_found'); END IF;
  IF v.status <> 'planned' AND NOT (v.status = 'done' AND ns = 'done') THEN PERFORM app_error('visit_closed'); END IF;
  IF ns NOT IN ('done', 'missed', 'cancelled', 'planned') THEN PERFORM app_error('invalid_status'); END IF;
  SELECT c.fee INTO fee FROM mt_contracts c WHERE c.tenant_id = t AND c.id = v.contract_id;
  IF ns = 'done' AND v.planned_on > mt_today() + 7 THEN PERFORM app_error('too_early'); END IF;
  IF ns = 'planned' THEN
    IF (p->>'planned_on')::date IS NULL OR (p->>'planned_on')::date < mt_today() THEN PERFORM app_error('invalid_date'); END IF;
    UPDATE mt_visits SET planned_on = (p->>'planned_on')::date WHERE tenant_id = t AND id = v.id;
  ELSE
    UPDATE mt_visits SET status = ns, report = coalesce(btrim(p->>'report'), report),
      amount = CASE WHEN ns = 'done' THEN coalesce((p->>'amount')::bigint, CASE WHEN v.status = 'done' THEN v.amount ELSE fee END) ELSE 0 END,
      done_on = CASE WHEN ns = 'done' THEN coalesce(done_on, mt_today()) END, done_by = CASE WHEN ns = 'done' THEN coalesce(done_by, app_user_id()) END
    WHERE tenant_id = t AND id = v.id;
  END IF;
  PERFORM audit('mt.visit', 'mt_visit', v.id, jsonb_build_object('from', v.status, 'to', ns));
  RETURN jsonb_build_object('id', v.id, 'status', ns);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('visit_exists');
END $$;

-- To'lov. p: {contract_id, amount, payment_type, paid_on?, idempotency_key?}
CREATE FUNCTION mt_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'contract_id')::uuid; pid uuid; d date := coalesce((p->>'paid_on')::date, mt_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM mt_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'balance', mt_balance(cid), 'replayed', true); END IF;
  END IF;
  PERFORM 1 FROM mt_contracts WHERE tenant_id = t AND id = cid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('contract_not_found'); END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > mt_today() OR d < mt_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO mt_payments (tenant_id, contract_id, amount, payment_type, paid_on, user_id, idem_key)
  VALUES (t, cid, (p->>'amount')::bigint, p->>'payment_type', d, app_user_id(), p->>'idempotency_key') RETURNING id INTO pid;
  PERFORM audit('mt.pay', 'mt_contract', cid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'balance', mt_balance(cid));
END $$;

CREATE FUNCTION mt_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('maintenance');
  SELECT cancelled_at, contract_id INTO c, cid FROM mt_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF cid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE mt_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('mt.pay_cancel', 'mt_contract', cid, jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('id', p_id, 'balance', mt_balance(cid));
END $$;

CREATE OR REPLACE VIEW acc_auto_lines WITH (security_invoker = true) AS
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone) AS day, 'sotuv'::text AS source, s.id AS ref_id,
         CASE WHEN s.payment_type = 'nasiya' THEN '4010' ELSE acc_cash(s.payment_type) END AS dt, '9020'::text AS ct, s.total AS amount
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.total > 0
  UNION ALL
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'tannarx', s.id, '9120', '2910', s.cost
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.cost > 0
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'mijoz_tolovi', p.id, acc_cash(p.method), '4010', p.amount
  FROM payments p JOIN tenants tn ON tn.id = p.tenant_id
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'kirim', p.id, '2910',
         CASE WHEN p.payment_type = 'nasiya' THEN '6010' ELSE acc_cash(p.payment_type) END, p.total
  FROM purchases p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.total > 0
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'taminotchi_tolovi', p.id, '6010', acc_cash(p.method), p.amount
  FROM supplier_payments p JOIN tenants tn ON tn.id = p.tenant_id
  UNION ALL
  SELECT e.tenant_id, e.day, 'xarajat', e.id, acc_expense_account(e.category), acc_cash(e.method), e.amount
  FROM expenses e WHERE e.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'oylik', p.id, '9420', acc_cash(p.method), p.amount
  FROM salary_payments p JOIN tenants tn ON tn.id = p.tenant_id
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'oquv_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM edu_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'loyiha_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM proj_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT c.tenant_id, c.spent_on, 'loyiha_xarajati', c.id, '9130', CASE WHEN c.product_id IS NOT NULL THEN '2910' ELSE '5010' END, c.amount
  FROM proj_costs c WHERE c.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'abonent_tolovi', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM bk_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT m.tenant_id, local_day(m.created_at, tn.timezone), CASE m.kind WHEN 'boshlangich' THEN 'boshlangich' ELSE 'ombor_tuzatish' END, m.id,
         CASE WHEN m.qty > 0 THEN '2910' ELSE '9430' END,
         CASE WHEN m.qty < 0 THEN '2910' WHEN m.kind = 'boshlangich' THEN '8330' ELSE '9390' END,
         round(abs(m.qty) * pr.buy_price)::bigint
  FROM stock_moves m JOIN tenants tn ON tn.id = m.tenant_id JOIN products pr ON pr.tenant_id = m.tenant_id AND pr.id = m.product_id
  WHERE m.kind IN ('boshlangich', 'tuzatish') AND round(abs(m.qty) * pr.buy_price) > 0
  UNION ALL
  -- Ishlab chiqarish: xom ashyo sexga, qo'shimcha xarajat tannarxga (Xarajatlar bo'limida yozilgan bo'lsa — 9420 dan o'tadi),
  -- tayyor mahsulot omborga (mahsulot ham kassada sotiladi — 2910)
  SELECT o.tenant_id, local_day(o.closed_at, tn.timezone), 'ishlab_chiqarish', o.id, '2010', '2910', o.material_cost
  FROM prod_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'done' AND o.material_cost > 0
  UNION ALL
  SELECT o.tenant_id, local_day(o.closed_at, tn.timezone), 'ishlab_chiqarish_xarajati', o.id, '2010', '9420', o.extra_cost
  FROM prod_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'done' AND o.extra_cost > 0
  UNION ALL
  SELECT o.tenant_id, local_day(o.closed_at, tn.timezone), 'ishlab_chiqarish_mahsulot', o.id, '2910', '2010', coalesce(o.material_cost, 0) + o.extra_cost
  FROM prod_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'done' AND coalesce(o.material_cost, 0) + o.extra_cost > 0
  UNION ALL
  -- Asosiy vositalar (029): olish, oylik eskirish, chiqarish
  SELECT f.tenant_id, f.acquired_on, 'asosiy_vosita', f.id, f.category, fa_pay_account(f.pay_method), f.cost FROM fa_assets f
  UNION ALL
  SELECT f.tenant_id, s.day, 'eskirish', f.id, '9420', '02' || substr(f.category, 3), s.amount
  FROM fa_assets f JOIN tenants tn ON tn.id = f.tenant_id
  CROSS JOIN LATERAL fa_schedule(f.cost, f.salvage, f.acquired_on, f.useful_months, coalesce(f.disposed_on, local_day(now(), tn.timezone))) s
  WHERE s.amount > 0
  UNION ALL
  SELECT f.tenant_id, f.disposed_on, 'vosita_chiqarish', f.id, '02' || substr(f.category, 3), f.category, fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on)
  FROM fa_assets f WHERE f.status = 'disposed' AND fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on) > 0
  UNION ALL
  SELECT f.tenant_id, f.disposed_on, 'vosita_chiqarish', f.id, '9430', f.category, f.cost - fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on)
  FROM fa_assets f WHERE f.status = 'disposed' AND f.cost - fa_accum(f.cost, f.salvage, f.acquired_on, f.useful_months, f.disposed_on) > 0
  UNION ALL
  SELECT f.tenant_id, f.disposed_on, 'vosita_sotuvi', f.id, CASE f.sale_method WHEN 'naqd' THEN '5010' ELSE '5110' END, '9390', f.sale_price
  FROM fa_assets f WHERE f.status = 'disposed' AND f.dispose_kind = 'sold' AND f.sale_price > 0
  UNION ALL
  -- A'zolik abonementlari (034)
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'abonement', s.id, acc_cash(s.payment_type), '9030', s.price
  FROM ms_subs s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'active' AND s.price > 0
  UNION ALL
  -- Mehmonxona (035), klinika (036), ijara (037) to'lovlari
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'mehmonxona', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM hb_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'klinika', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM cl_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'ijara', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM rt_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Kafolatdan tashqari ta'mir (039), transport (040)
  SELECT c.tenant_id, local_day(c.closed_at, tn.timezone), 'kafolat_tamiri', c.id, acc_cash(c.payment_type), '9030', c.cost
  FROM wc_claims c JOIN tenants tn ON tn.id = c.tenant_id WHERE c.status = 'closed' AND c.cost > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'transport', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM fl_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT c.tenant_id, c.spent_on, 'transport_xarajati', c.id, '9130', acc_cash(c.method), c.amount
  FROM fl_costs c WHERE c.cancelled_at IS NULL
  UNION ALL
  -- To'yxona (041), turizm (042), texnik xizmat (043) to'lovlari
  SELECT p.tenant_id, p.paid_on, 'tadbir', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM ev_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'turizm', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM tr_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'texnik_xizmat', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM mt_payments p WHERE p.cancelled_at IS NULL;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON mt_clients, mt_contracts, mt_visits, mt_payments TO app_user;
GRANT SELECT ON mt_clients, mt_contracts, mt_visits, mt_payments TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION mt_today(), mt_balance(uuid), mt_client_save(jsonb), mt_generate(date), mt_contract_create(jsonb), mt_contract_update(jsonb),
  mt_visit_status(jsonb), mt_pay(jsonb), mt_pay_cancel(uuid) TO app_user;
