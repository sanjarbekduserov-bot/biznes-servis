-- 046: Fermer xo'jaligi (ERPNext Agriculture: Land Unit, Crop Cycle). Modul farm.
-- Dala (maydoni gektar) → mavsum (ekin, yil, ekilgan kun) → xarajatlar (urug', o'g'it, kimyo, yoqilg'i, suv, ish haqi, texnika, boshqa) →
-- hosil (kg) → sotuv (xaridor, kg × narx; omborda yig'ilgandan ortiq emas). Mavsum hisoboti: xarajat, hosil, gektaridan hosil,
-- 1 kg tannarxi, sotuv, foyda. Buxgalteriya: xarajat Dt 9110 — Kt kassa, sotuv Dt kassa — Kt 9010.
-- Shu yerda acc_auto_lines'ga muddatli to'lov (044) va lombard (045) provodkalari ham qo'shiladi.

CREATE TABLE fm_fields (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  area_ha   numeric(10,2) NOT NULL CHECK (area_ha > 0),
  location  text NOT NULL DEFAULT '' CHECK (length(location) <= 200),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE fm_seasons (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  field_id  uuid NOT NULL,
  crop      text NOT NULL CHECK (length(crop) BETWEEN 1 AND 60),
  year      smallint NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  sown_on   date,
  status    text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  note      text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, field_id, year, crop),
  FOREIGN KEY (tenant_id, field_id) REFERENCES fm_fields (tenant_id, id)
);

CREATE TABLE fm_costs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  season_id    uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('urug','ogit','kimyo','yoqilgi','suv','ish_haqi','texnika','boshqa')),
  amount       bigint NOT NULL CHECK (amount > 0),
  qty          numeric(14,3) CHECK (qty > 0),
  unit         text NOT NULL DEFAULT '' CHECK (length(unit) <= 10),
  method       text NOT NULL CHECK (method IN ('naqd','karta','click_payme','otkazma')),
  spent_on     date NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, season_id) REFERENCES fm_seasons (tenant_id, id)
);
CREATE UNIQUE INDEX fm_costs_idem ON fm_costs (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE fm_harvests (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  season_id    uuid NOT NULL,
  qty_kg       numeric(14,2) NOT NULL CHECK (qty_kg > 0),
  harvested_on date NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  user_id      uuid NOT NULL,
  cancelled_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, season_id) REFERENCES fm_seasons (tenant_id, id)
);

CREATE TABLE fm_sales (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  season_id    uuid NOT NULL,
  buyer        text NOT NULL CHECK (length(buyer) BETWEEN 1 AND 160),
  phone        text CHECK (phone ~ '^\+998[0-9]{9}$'),
  qty_kg       numeric(14,2) NOT NULL CHECK (qty_kg > 0),
  price        bigint NOT NULL CHECK (price > 0),
  total        bigint GENERATED ALWAYS AS (round(qty_kg * price)::bigint) STORED,
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  sold_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, season_id) REFERENCES fm_seasons (tenant_id, id)
);
CREATE UNIQUE INDEX fm_sales_idem ON fm_sales (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fm_fields', 'fm_seasons', 'fm_costs', 'fm_harvests', 'fm_sales'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION fm_today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- Mavsum hisoboti
CREATE FUNCTION fm_summary(p_season uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH c AS (SELECT coalesce(sum(amount), 0)::bigint AS s FROM fm_costs WHERE tenant_id = app_tenant() AND season_id = p_season AND cancelled_at IS NULL),
       h AS (SELECT coalesce(sum(qty_kg), 0)::numeric AS s FROM fm_harvests WHERE tenant_id = app_tenant() AND season_id = p_season AND cancelled_at IS NULL),
       sl AS (SELECT coalesce(sum(qty_kg), 0)::numeric AS kg, coalesce(sum(total), 0)::bigint AS s FROM fm_sales WHERE tenant_id = app_tenant() AND season_id = p_season AND cancelled_at IS NULL),
       f AS (SELECT fl.area_ha FROM fm_seasons se JOIN fm_fields fl ON fl.tenant_id = se.tenant_id AND fl.id = se.field_id WHERE se.tenant_id = app_tenant() AND se.id = p_season)
  SELECT jsonb_build_object('costs', c.s, 'harvest_kg', h.s, 'sold_kg', sl.kg, 'stock_kg', h.s - sl.kg, 'sales', sl.s, 'profit', sl.s - c.s,
    'yield_per_ha', round(h.s / f.area_ha, 1), 'cost_per_kg', CASE WHEN h.s > 0 THEN round(c.s / h.s) END)
  FROM c, h, sl, f
$$;

-- p: {id?, name, area_ha, location?, archived?}
CREATE FUNCTION fm_field_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); fid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  IF fid IS NULL THEN
    INSERT INTO fm_fields (tenant_id, name, area_ha, location) VALUES (t, btrim(p->>'name'), (p->>'area_ha')::numeric, coalesce(btrim(p->>'location'), ''))
    RETURNING id INTO fid;
  ELSE
    UPDATE fm_fields SET name = coalesce(btrim(p->>'name'), name), area_ha = coalesce((p->>'area_ha')::numeric, area_ha),
      location = coalesce(btrim(p->>'location'), location), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = fid;
    IF NOT FOUND THEN PERFORM app_error('field_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', fid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('field_exists');
END $$;

-- p: {field_id, crop, year, sown_on?, note?}
CREATE FUNCTION fm_season_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  IF NOT EXISTS (SELECT 1 FROM fm_fields WHERE tenant_id = t AND id = (p->>'field_id')::uuid AND NOT archived) THEN PERFORM app_error('field_not_found'); END IF;
  INSERT INTO fm_seasons (tenant_id, field_id, crop, year, sown_on, note)
  VALUES (t, (p->>'field_id')::uuid, btrim(p->>'crop'), (p->>'year')::smallint, (p->>'sown_on')::date, coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO sid;
  PERFORM audit('fm.season', 'fm_season', sid, p);
  RETURN jsonb_build_object('id', sid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('season_exists');
END $$;

CREATE FUNCTION fm_season_close(p_id uuid, p_closed boolean) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  UPDATE fm_seasons SET status = CASE WHEN p_closed THEN 'closed' ELSE 'active' END WHERE tenant_id = t AND id = p_id;
  IF NOT FOUND THEN PERFORM app_error('season_not_found'); END IF;
  RETURN jsonb_build_object('id', p_id, 'summary', fm_summary(p_id));
END $$;

-- Ochiq mavsumni tekshirish
CREATE FUNCTION fm_open_season(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM fm_seasons WHERE tenant_id = app_tenant() AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('season_not_found'); END IF;
  IF st <> 'active' THEN PERFORM app_error('season_closed'); END IF;
END $$;

-- Xarajat. p: {season_id, kind, amount, qty?, unit?, method, spent_on?, note?, idempotency_key?}
CREATE FUNCTION fm_cost_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid; d date := coalesce((p->>'spent_on')::date, fm_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO cid FROM fm_costs WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF cid IS NOT NULL THEN RETURN jsonb_build_object('id', cid, 'replayed', true); END IF;
  END IF;
  PERFORM fm_open_season((p->>'season_id')::uuid);
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'method', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > fm_today() OR d < fm_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO fm_costs (tenant_id, season_id, kind, amount, qty, unit, method, spent_on, note, user_id, idem_key)
  VALUES (t, (p->>'season_id')::uuid, p->>'kind', (p->>'amount')::bigint, (p->>'qty')::numeric, coalesce(btrim(p->>'unit'), ''), p->>'method', d,
          coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO cid;
  RETURN jsonb_build_object('id', cid, 'summary', fm_summary((p->>'season_id')::uuid));
END $$;

-- Hosil. p: {season_id, qty_kg, harvested_on?, note?}
CREATE FUNCTION fm_harvest_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); hid uuid; d date := coalesce((p->>'harvested_on')::date, fm_today());
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  PERFORM fm_open_season((p->>'season_id')::uuid);
  IF coalesce((p->>'qty_kg')::numeric, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF d > fm_today() OR d < fm_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO fm_harvests (tenant_id, season_id, qty_kg, harvested_on, note, user_id)
  VALUES (t, (p->>'season_id')::uuid, (p->>'qty_kg')::numeric, d, coalesce(btrim(p->>'note'), ''), app_user_id()) RETURNING id INTO hid;
  RETURN jsonb_build_object('id', hid, 'summary', fm_summary((p->>'season_id')::uuid));
END $$;

-- Sotuv. p: {season_id, buyer, phone?, qty_kg, price, payment_type, sold_on?, idempotency_key?} — omborda bor hosildan ortiq emas
CREATE FUNCTION fm_sell(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid; d date := coalesce((p->>'sold_on')::date, fm_today()); stock numeric;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO sid FROM fm_sales WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF sid IS NOT NULL THEN RETURN jsonb_build_object('id', sid, 'replayed', true); END IF;
  END IF;
  PERFORM fm_open_season((p->>'season_id')::uuid);
  stock := (fm_summary((p->>'season_id')::uuid)->>'stock_kg')::numeric;
  IF coalesce((p->>'qty_kg')::numeric, 0) <= 0 OR coalesce((p->>'price')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF (p->>'qty_kg')::numeric > stock THEN PERFORM app_error('not_enough_harvest', jsonb_build_object('stock_kg', stock)); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF d > fm_today() OR d < fm_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  INSERT INTO fm_sales (tenant_id, season_id, buyer, phone, qty_kg, price, payment_type, sold_on, user_id, idem_key)
  VALUES (t, (p->>'season_id')::uuid, btrim(p->>'buyer'), nullif(p->>'phone', ''), (p->>'qty_kg')::numeric, (p->>'price')::bigint, p->>'payment_type', d,
          app_user_id(), p->>'idempotency_key')
  RETURNING id INTO sid;
  PERFORM audit('fm.sell', 'fm_season', (p->>'season_id')::uuid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', sid, 'summary', fm_summary((p->>'season_id')::uuid));
END $$;

-- Bekor qilish: xarajat, hosil (sotilganidan kam qolmasa) yoki sotuv. p_kind: cost|harvest|sale
CREATE FUNCTION fm_cancel(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid; q numeric;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('farm');
  IF p_kind = 'cost' THEN
    UPDATE fm_costs SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL RETURNING season_id INTO sid;
  ELSIF p_kind = 'sale' THEN
    UPDATE fm_sales SET cancelled_at = now() WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL RETURNING season_id INTO sid;
  ELSIF p_kind = 'harvest' THEN
    SELECT season_id, qty_kg INTO sid, q FROM fm_harvests WHERE tenant_id = t AND id = p_id AND cancelled_at IS NULL FOR UPDATE;
    IF sid IS NOT NULL AND (fm_summary(sid)->>'stock_kg')::numeric < q THEN PERFORM app_error('not_enough_harvest'); END IF;
    UPDATE fm_harvests SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  ELSE
    PERFORM app_error('invalid_status');
  END IF;
  IF sid IS NULL THEN PERFORM app_error('already_cancelled'); END IF;
  PERFORM audit('fm.cancel', 'fm_season', sid, jsonb_build_object('kind', p_kind, 'id', p_id));
  RETURN jsonb_build_object('id', p_id, 'summary', fm_summary(sid));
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
  FROM mt_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Muddatli to'lov (044): shartnoma, tannarx, to'lovlar
  SELECT c.tenant_id, c.start_on, 'muddatli_savdo', c.id, '4010', '9020', c.total FROM in_contracts c WHERE c.status <> 'cancelled'
  UNION ALL
  SELECT c.tenant_id, c.start_on, 'muddatli_tannarx', c.id, '9120', '2910', c.cost FROM in_contracts c WHERE c.status <> 'cancelled' AND c.cost > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'muddatli_tolov', p.id, acc_cash(p.payment_type), '4010', p.amount FROM in_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Lombard (045): qarz berish, qaytarish, foiz, sotuv
  SELECT l.tenant_id, l.issued_on, 'lombard_qarz', l.id, '4790', acc_cash(l.issue_method), l.amount FROM pw_loans l
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'lombard_qaytarish', p.id, acc_cash(p.payment_type), '4790', p.principal FROM pw_payments p WHERE p.cancelled_at IS NULL AND p.principal > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'lombard_foiz', p.id, acc_cash(p.payment_type), '9390', p.interest FROM pw_payments p WHERE p.cancelled_at IS NULL AND p.interest > 0
  UNION ALL
  SELECT l.tenant_id, l.closed_on, 'lombard_sotuv', l.id, acc_cash(l.sold_method), '4790', least(l.sold_price, l.amount) FROM pw_loans l WHERE l.status = 'sold' AND l.sold_price > 0
  UNION ALL
  SELECT l.tenant_id, l.closed_on, 'lombard_sotuv_foyda', l.id, acc_cash(l.sold_method), '9390', l.sold_price - l.amount FROM pw_loans l WHERE l.status = 'sold' AND l.sold_price > l.amount
  UNION ALL
  SELECT l.tenant_id, l.closed_on, 'lombard_sotuv_zarar', l.id, '9430', '4790', l.amount - l.sold_price FROM pw_loans l WHERE l.status = 'sold' AND l.sold_price < l.amount
  UNION ALL
  -- Fermer xo'jaligi (046)
  SELECT c.tenant_id, c.spent_on, 'fermer_xarajati', c.id, '9110', acc_cash(c.method), c.amount FROM fm_costs c WHERE c.cancelled_at IS NULL
  UNION ALL
  SELECT s.tenant_id, s.sold_on, 'fermer_sotuv', s.id, acc_cash(s.payment_type), '9010', s.total FROM fm_sales s WHERE s.cancelled_at IS NULL;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON fm_fields, fm_seasons, fm_costs, fm_harvests, fm_sales TO app_user;
GRANT SELECT ON fm_fields, fm_seasons, fm_costs, fm_harvests, fm_sales TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION fm_today(), fm_summary(uuid), fm_field_save(jsonb), fm_season_create(jsonb), fm_season_close(uuid, boolean), fm_open_season(uuid),
  fm_cost_add(jsonb), fm_harvest_add(jsonb), fm_sell(jsonb), fm_cancel(text, uuid) TO app_user;
