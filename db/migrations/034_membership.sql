-- 034: A'zolik va abonementlar (ERPNext: Membership). Sport zali, klub, basseyn, kurslar.
-- Tarif: kunlar soni va (ixtiyoriy) tashriflar soni, narx. A'zo: ism, telefon, karta kodi.
-- Abonement sotish (ms_sell): boshlanishi — bugun yoki faol abonement tugagan kundan keyin (uzaytirish), to'lov idempotent.
-- Kirish (ms_checkin): karta kodi, telefon yoki a'zo raqami → bugun amal qiladigan, tashrifi qolgan abonement (eng tez tugaydigani),
-- tashrif yoziladi; 60 soniya ichida takroriy skan — o'sha tashrif. To'lov buxgalteriyada: Dt kassa/schyot — Kt 9030.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman','bookkeeper','accountant','receptionist'));

CREATE TABLE ms_plans (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  id        uuid NOT NULL DEFAULT uuid_v7(),
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  days      smallint NOT NULL CHECK (days BETWEEN 1 AND 1100),
  visits    smallint CHECK (visits BETWEEN 1 AND 1000),          -- NULL — cheksiz
  price     bigint NOT NULL CHECK (price >= 0),
  archived  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE ms_members (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  number     int NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone      text CHECK (phone ~ '^\+998[0-9]{9}$'),
  card_code  text CHECK (card_code ~ '^[0-9A-Za-z-]{3,40}$'),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number)
);
CREATE UNIQUE INDEX ms_members_phone ON ms_members (tenant_id, phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX ms_members_card ON ms_members (tenant_id, card_code) WHERE card_code IS NOT NULL;

CREATE TABLE ms_subs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  member_id    uuid NOT NULL,
  plan_id      uuid NOT NULL,
  start_on     date NOT NULL,
  end_on       date NOT NULL,
  visits_total smallint,
  visits_used  smallint NOT NULL DEFAULT 0 CHECK (visits_used >= 0),
  price        bigint NOT NULL CHECK (price >= 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme')),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, member_id) REFERENCES ms_members (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES ms_plans (tenant_id, id),
  CHECK (end_on >= start_on),
  CHECK (visits_total IS NULL OR visits_used <= visits_total)
);
CREATE INDEX ms_subs_member ON ms_subs (tenant_id, member_id, end_on DESC);
CREATE UNIQUE INDEX ms_subs_idem ON ms_subs (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE ms_visits (
  tenant_id uuid NOT NULL,
  id        uuid NOT NULL DEFAULT uuid_v7(),
  member_id uuid NOT NULL,
  sub_id    uuid NOT NULL,
  at        timestamptz NOT NULL DEFAULT now(),
  user_id   uuid NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, sub_id) REFERENCES ms_subs (tenant_id, id)
);
CREATE INDEX ms_visits_member ON ms_visits (tenant_id, member_id, at DESC);
CREATE INDEX ms_visits_at ON ms_visits (tenant_id, at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ms_plans', 'ms_members', 'ms_subs', 'ms_visits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION ms_today() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- p: {id?, name, days, visits?, price, archived?}
CREATE FUNCTION ms_plan_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('membership');
  IF pid IS NULL THEN
    INSERT INTO ms_plans (tenant_id, name, days, visits, price) VALUES (t, btrim(p->>'name'), (p->>'days')::smallint, (p->>'visits')::smallint, (p->>'price')::bigint)
    RETURNING id INTO pid;
  ELSE
    UPDATE ms_plans SET name = coalesce(btrim(p->>'name'), name), days = coalesce((p->>'days')::smallint, days),
      visits = CASE WHEN p ? 'visits' THEN (p->>'visits')::smallint ELSE visits END, price = coalesce((p->>'price')::bigint, price),
      archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = pid;
    IF NOT FOUND THEN PERFORM app_error('plan_not_found'); END IF;
  END IF;
  PERFORM audit('ms.plan', 'ms_plan', pid, p);
  RETURN jsonb_build_object('id', pid);
END $$;

-- p: {id?, name, phone?, card_code?, note?}
CREATE FUNCTION ms_member_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); mid uuid := (p->>'id')::uuid; num int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('membership');
  IF mid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('ms_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM ms_members WHERE tenant_id = t;
    INSERT INTO ms_members (tenant_id, number, name, phone, card_code, note)
    VALUES (t, num, btrim(p->>'name'), nullif(p->>'phone', ''), nullif(btrim(p->>'card_code'), ''), coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO mid;
  ELSE
    UPDATE ms_members SET name = coalesce(btrim(p->>'name'), name), phone = CASE WHEN p ? 'phone' THEN nullif(p->>'phone', '') ELSE phone END,
      card_code = CASE WHEN p ? 'card_code' THEN nullif(btrim(p->>'card_code'), '') ELSE card_code END, note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = mid;
    IF NOT FOUND THEN PERFORM app_error('member_not_found'); END IF;
  END IF;
  PERFORM audit('ms.member', 'ms_member', mid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM ms_members WHERE tenant_id = t AND id = mid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('member_exists');
END $$;

-- Abonement sotish. p: {member_id, plan_id, start_on?, payment_type, idempotency_key?}
CREATE FUNCTION ms_sell(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); m uuid := (p->>'member_id')::uuid; pl record; s date; sid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('membership');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO sid FROM ms_subs WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF sid IS NOT NULL THEN RETURN (SELECT jsonb_build_object('id', id, 'start_on', start_on, 'end_on', end_on, 'replayed', true) FROM ms_subs WHERE tenant_id = t AND id = sid); END IF;
  END IF;
  PERFORM 1 FROM ms_members WHERE tenant_id = t AND id = m FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('member_not_found'); END IF;
  SELECT * INTO pl FROM ms_plans WHERE tenant_id = t AND id = (p->>'plan_id')::uuid AND NOT archived;
  IF pl.id IS NULL THEN PERFORM app_error('plan_not_found'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  s := coalesce((p->>'start_on')::date,
    greatest(ms_today(), (SELECT max(end_on) + 1 FROM ms_subs WHERE tenant_id = t AND member_id = m AND status = 'active'
                          AND (visits_total IS NULL OR visits_used < visits_total))));
  IF s < ms_today() - 366 THEN PERFORM app_error('invalid_date'); END IF;   -- eski daftardan ko'chirish uchun yil orqagacha
  INSERT INTO ms_subs (tenant_id, member_id, plan_id, start_on, end_on, visits_total, price, payment_type, created_by, idem_key)
  VALUES (t, m, pl.id, s, s + pl.days - 1, pl.visits, pl.price, p->>'payment_type', app_user_id(), p->>'idempotency_key')
  RETURNING id INTO sid;
  PERFORM audit('ms.sell', 'ms_member', m, p - 'idempotency_key');
  RETURN jsonb_build_object('id', sid, 'start_on', s, 'end_on', s + pl.days - 1, 'price', pl.price);
END $$;

CREATE FUNCTION ms_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('membership');
  SELECT status INTO st FROM ms_subs WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('sub_not_found'); END IF;
  IF st = 'cancelled' THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE ms_subs SET status = 'cancelled', cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('ms.cancel', 'ms_sub', p_id, '{}'::jsonb);
  RETURN jsonb_build_object('id', p_id);
END $$;

-- Kirish. p: {code} — karta kodi, telefon (+998…) yoki a'zo raqami
CREATE FUNCTION ms_checkin(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c text := btrim(p->>'code'); mb record; s record; v record; last_end date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('membership');
  SELECT * INTO mb FROM ms_members WHERE tenant_id = t
    AND (card_code = c OR phone = c OR (c ~ '^[0-9]{1,9}$' AND number = c::int)) ORDER BY card_code = c DESC LIMIT 1;
  IF mb.id IS NULL THEN PERFORM app_error('member_not_found'); END IF;
  PERFORM 1 FROM ms_members WHERE tenant_id = t AND id = mb.id FOR UPDATE;
  SELECT * INTO v FROM ms_visits WHERE tenant_id = t AND member_id = mb.id AND at > now() - interval '60 seconds' ORDER BY at DESC LIMIT 1;
  IF v.id IS NOT NULL THEN
    SELECT * INTO s FROM ms_subs WHERE tenant_id = t AND id = v.sub_id;
  ELSE
    SELECT * INTO s FROM ms_subs WHERE tenant_id = t AND member_id = mb.id AND status = 'active'
      AND ms_today() BETWEEN start_on AND end_on AND (visits_total IS NULL OR visits_used < visits_total)
    ORDER BY end_on, created_at LIMIT 1;
    IF s.id IS NULL THEN
      SELECT max(end_on) INTO last_end FROM ms_subs WHERE tenant_id = t AND member_id = mb.id AND status = 'active';
      PERFORM app_error('no_active_sub', jsonb_build_object('member', mb.name, 'last_end', last_end));
    END IF;
    UPDATE ms_subs SET visits_used = visits_used + 1 WHERE tenant_id = t AND id = s.id RETURNING * INTO s;
    INSERT INTO ms_visits (tenant_id, member_id, sub_id, user_id) VALUES (t, mb.id, s.id, app_user_id());
  END IF;
  RETURN jsonb_build_object('member_id', mb.id, 'name', mb.name, 'number', mb.number, 'sub_id', s.id, 'end_on', s.end_on,
    'days_left', s.end_on - ms_today(), 'visits_left', CASE WHEN s.visits_total IS NULL THEN NULL ELSE s.visits_total - s.visits_used END,
    'repeat', v.id IS NOT NULL);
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
  FROM ms_subs s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'active' AND s.price > 0;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON ms_plans, ms_members, ms_subs TO app_user;
GRANT SELECT, INSERT ON ms_visits TO app_user;
GRANT SELECT ON ms_plans, ms_members, ms_subs, ms_visits TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION ms_today(), ms_plan_save(jsonb), ms_member_save(jsonb), ms_sell(jsonb), ms_cancel(uuid), ms_checkin(jsonb) TO app_user;
