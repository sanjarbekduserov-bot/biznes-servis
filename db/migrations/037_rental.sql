-- 037: Ijara (ERPNext Real Estate / Property). Modul rental. Ijaraga beruvchi: savdo markazi, ofis binosi, kvartiralar, ombor.
-- Obyekt (raqam, turi, maydon, taklif narxi) → ijarachi → shartnoma (oylik ijara, garov, to'lov kuni, boshlanish va tugash).
-- Bir obyektda faol shartnomalar ustma-ust tushmaydi. Oylik hisoblash (rt_generate(oy)): shu oyni qamragan faol shartnomalarga
-- bitta hisob (takrorlanmaydi). Qarz = hisoblangan − to'langan; muddati: to'lov kunidan o'tsa — kechikkan.
-- To'lovlar va mehmonxona/klinika to'lovlari buxgalteriyada: Dt kassa/schyot — Kt 9030 (acc_auto_lines yangilanadi).

CREATE TABLE rt_units (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind      text NOT NULL DEFAULT 'dokon' CHECK (kind IN ('dokon','ofis','kvartira','ombor','boshqa')),
  area      numeric(10,2) CHECK (area > 0),
  rent      bigint NOT NULL DEFAULT 0 CHECK (rent >= 0),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE rt_renters (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  phone     text CHECK (phone ~ '^\+998[0-9]{9}$'),
  inn       text NOT NULL DEFAULT '' CHECK (inn ~ '^([0-9]{9}|[0-9]{14})?$'),
  note      text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE rt_leases (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  number     int NOT NULL,
  unit_id    uuid NOT NULL,
  renter_id  uuid NOT NULL,
  start_on   date NOT NULL,
  end_on     date,
  rent       bigint NOT NULL CHECK (rent > 0),
  deposit    bigint NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  due_day    smallint NOT NULL DEFAULT 5 CHECK (due_day BETWEEN 1 AND 28),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, unit_id) REFERENCES rt_units (tenant_id, id),
  FOREIGN KEY (tenant_id, renter_id) REFERENCES rt_renters (tenant_id, id),
  CHECK (end_on IS NULL OR end_on >= start_on)
);

CREATE TABLE rt_charges (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  lease_id   uuid NOT NULL,
  month      date NOT NULL CHECK (month = date_trunc('month', month)::date),
  amount     bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, lease_id, month),
  FOREIGN KEY (tenant_id, lease_id) REFERENCES rt_leases (tenant_id, id)
);

CREATE TABLE rt_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  lease_id     uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  paid_on      date NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, lease_id) REFERENCES rt_leases (tenant_id, id)
);
CREATE UNIQUE INDEX rt_payments_idem ON rt_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rt_units', 'rt_renters', 'rt_leases', 'rt_charges', 'rt_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION rt_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

CREATE FUNCTION rt_balance(p_lease uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('charged', c.s, 'paid', p.s, 'debt', c.s - p.s)
  FROM (SELECT coalesce(sum(amount), 0)::bigint AS s FROM rt_charges WHERE tenant_id = app_tenant() AND lease_id = p_lease) c,
       (SELECT coalesce(sum(amount), 0)::bigint AS s FROM rt_payments WHERE tenant_id = app_tenant() AND lease_id = p_lease AND cancelled_at IS NULL) p
$$;

-- p: {id?, name, kind?, area?, rent?, archived?}
CREATE FUNCTION rt_unit_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); uid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  IF uid IS NULL THEN
    INSERT INTO rt_units (tenant_id, name, kind, area, rent) VALUES (t, btrim(p->>'name'), coalesce(p->>'kind', 'dokon'), (p->>'area')::numeric, coalesce((p->>'rent')::bigint, 0))
    RETURNING id INTO uid;
  ELSE
    UPDATE rt_units SET name = coalesce(btrim(p->>'name'), name), kind = coalesce(p->>'kind', kind), area = CASE WHEN p ? 'area' THEN (p->>'area')::numeric ELSE area END,
      rent = coalesce((p->>'rent')::bigint, rent), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = uid;
    IF NOT FOUND THEN PERFORM app_error('unit_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', uid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('unit_exists');
END $$;

-- p: {id?, name, phone?, inn?, note?}
CREATE FUNCTION rt_renter_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); rid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  IF rid IS NULL THEN
    INSERT INTO rt_renters (tenant_id, name, phone, inn, note) VALUES (t, btrim(p->>'name'), nullif(p->>'phone', ''), coalesce(p->>'inn', ''), coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO rid;
  ELSE
    UPDATE rt_renters SET name = coalesce(btrim(p->>'name'), name), phone = CASE WHEN p ? 'phone' THEN nullif(p->>'phone', '') ELSE phone END,
      inn = coalesce(p->>'inn', inn), note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = rid;
    IF NOT FOUND THEN PERFORM app_error('renter_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', rid);
END $$;

-- Shartnoma. p: {unit_id, renter_id, start_on, end_on?, rent, deposit?, due_day?, note?}
CREATE FUNCTION rt_lease_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); lid uuid; num int; s date := (p->>'start_on')::date; e date := (p->>'end_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  PERFORM 1 FROM rt_units WHERE tenant_id = t AND id = (p->>'unit_id')::uuid AND NOT archived FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('unit_not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM rt_renters WHERE tenant_id = t AND id = (p->>'renter_id')::uuid) THEN PERFORM app_error('renter_not_found'); END IF;
  IF s IS NULL OR (e IS NOT NULL AND e < s) THEN PERFORM app_error('invalid_date'); END IF;
  IF EXISTS (SELECT 1 FROM rt_leases WHERE tenant_id = t AND unit_id = (p->>'unit_id')::uuid AND status = 'active'
             AND start_on <= coalesce(e, 'infinity'::date) AND coalesce(end_on, 'infinity'::date) >= s) THEN
    PERFORM app_error('unit_busy');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('rt_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM rt_leases WHERE tenant_id = t;
  INSERT INTO rt_leases (tenant_id, number, unit_id, renter_id, start_on, end_on, rent, deposit, due_day, note)
  VALUES (t, num, (p->>'unit_id')::uuid, (p->>'renter_id')::uuid, s, e, (p->>'rent')::bigint, coalesce((p->>'deposit')::bigint, 0),
          coalesce((p->>'due_day')::smallint, 5), coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO lid;
  PERFORM audit('rt.lease', 'rt_lease', lid, p);
  RETURN jsonb_build_object('id', lid, 'number', num);
END $$;

-- Tugatish: p: {id, end_on}. Tugash oyidan keyin hisoblanmaydi.
CREATE FUNCTION rt_lease_end(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); l record; e date := (p->>'end_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  SELECT * INTO l FROM rt_leases WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF l.id IS NULL THEN PERFORM app_error('lease_not_found'); END IF;
  IF l.status = 'ended' THEN PERFORM app_error('lease_ended'); END IF;
  IF e IS NULL OR e < l.start_on THEN PERFORM app_error('invalid_date'); END IF;
  UPDATE rt_leases SET status = 'ended', end_on = e WHERE tenant_id = t AND id = l.id;
  PERFORM audit('rt.lease_end', 'rt_lease', l.id, p);
  RETURN jsonb_build_object('id', l.id, 'balance', rt_balance(l.id));
END $$;

-- Oy uchun ijara hisoblash (takrorlanmaydi). Kelajak oy — mumkin emas.
CREATE FUNCTION rt_generate(p_month date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); m date := date_trunc('month', p_month)::date; n int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  IF m > date_trunc('month', rt_today()) OR m < date_trunc('month', rt_today()) - interval '24 months' THEN PERFORM app_error('invalid_date'); END IF;
  WITH ins AS (
    INSERT INTO rt_charges (tenant_id, lease_id, month, amount)
    SELECT t, l.id, m, l.rent FROM rt_leases l
    WHERE l.tenant_id = t AND l.start_on <= (m + interval '1 month' - interval '1 day')::date AND (l.end_on IS NULL OR l.end_on >= m)
      AND (l.status = 'active' OR l.end_on >= m)
    ON CONFLICT (tenant_id, lease_id, month) DO NOTHING RETURNING 1
  ) SELECT count(*) INTO n FROM ins;
  IF n > 0 THEN PERFORM audit('rt.generate', 'tenant', t, jsonb_build_object('month', m, 'count', n)); END IF;
  RETURN jsonb_build_object('month', m, 'charges', n);
END $$;

-- To'lov. p: {lease_id, amount, payment_type, paid_on?, note?, idempotency_key?}
CREATE FUNCTION rt_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); lid uuid := (p->>'lease_id')::uuid; pid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM rt_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'balance', rt_balance(lid), 'replayed', true); END IF;
  END IF;
  PERFORM 1 FROM rt_leases WHERE tenant_id = t AND id = lid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('lease_not_found'); END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  -- Kelajak sanasi bilan to'lov yo'q (hisobot va kassa buziladi)
  IF (p->>'paid_on')::date > rt_today() THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO rt_payments (tenant_id, lease_id, amount, payment_type, paid_on, note, user_id, idem_key)
  VALUES (t, lid, (p->>'amount')::bigint, p->>'payment_type', coalesce((p->>'paid_on')::date, rt_today()), coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pid;
  PERFORM audit('rt.pay', 'rt_lease', lid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'balance', rt_balance(lid));
END $$;

CREATE FUNCTION rt_pay_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c timestamptz; lid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('rental');
  SELECT cancelled_at, lease_id INTO c, lid FROM rt_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF lid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE rt_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  RETURN jsonb_build_object('id', p_id, 'balance', rt_balance(lid));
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
  FROM rt_payments p WHERE p.cancelled_at IS NULL;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON rt_units, rt_renters, rt_leases, rt_charges, rt_payments TO app_user;
GRANT SELECT ON rt_units, rt_renters, rt_leases, rt_charges, rt_payments TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION rt_today(), rt_balance(uuid), rt_unit_save(jsonb), rt_renter_save(jsonb), rt_lease_create(jsonb), rt_lease_end(jsonb),
  rt_generate(date), rt_pay(jsonb), rt_pay_cancel(uuid) TO app_user;
