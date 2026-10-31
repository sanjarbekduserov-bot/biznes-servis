-- 029: Asosiy vositalar (ERPNext: Asset, Depreciation Schedule). Moliya moduli ichida.
-- Vosita: toifa = BHMS hisobi (0130 bino, 0150 uskuna, 0160 mebel, 0170 kompyuter, 0180 transport), narx, qoldiq (tugatish)
-- qiymati, foydalanish muddati (oy), qanday olingani. Eskirish — to'g'ri chiziqli: (narx − qoldiq) / oy, olingan oydan keyingi
-- oydan boshlab, har oy oxirida (oxirgi oy — qoldiq tiyin bilan). Provodkalar (acc_auto_lines, saqlanmaydi):
--   olish:      Dt 01xx  Kt 5010/5110/6010/8330 (naqd / o'tkazma / qarzga / boshlang'ich — ta'sischi hissasi)
--   eskirish:   Dt 9420  Kt 02xx
--   chiqarish:  Dt 02xx  Kt 01xx (to'plangan eskirish), Dt 9430 Kt 01xx (qoldiq qiymat), sotilsa Dt 5010/5110 Kt 9390.

CREATE TABLE fa_assets (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  category      text NOT NULL CHECK (category IN ('0130','0150','0160','0170','0180')),
  inv_no        text NOT NULL DEFAULT '' CHECK (length(inv_no) <= 40),       -- inventar raqami
  cost          bigint NOT NULL CHECK (cost > 0),
  salvage       bigint NOT NULL DEFAULT 0 CHECK (salvage >= 0),
  acquired_on   date NOT NULL,
  useful_months smallint NOT NULL CHECK (useful_months BETWEEN 1 AND 600),
  pay_method    text NOT NULL CHECK (pay_method IN ('naqd','otkazma','nasiya','boshlangich')),
  location      text NOT NULL DEFAULT '' CHECK (length(location) <= 120),
  employee_id   uuid,                                                        -- mas'ul xodim
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disposed')),
  disposed_on   date,
  dispose_kind  text CHECK (dispose_kind IN ('sold','written_off')),
  sale_price    bigint CHECK (sale_price >= 0),
  sale_method   text CHECK (sale_method IN ('naqd','otkazma')),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  CHECK (salvage < cost),
  CHECK ((status = 'disposed') = (disposed_on IS NOT NULL)),
  CHECK (disposed_on IS NULL OR disposed_on >= acquired_on)
);
CREATE INDEX fa_assets_status ON fa_assets (tenant_id, status);

ALTER TABLE fa_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE fa_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fa_assets USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Eskirish jadvali: k-oy (1..n), oy oxiri sanasi, summa; faqat p_until gacha tugagan oylar
CREATE FUNCTION fa_schedule(p_cost bigint, p_salvage bigint, p_acquired date, p_months int, p_until date)
RETURNS TABLE (k int, day date, amount bigint)
LANGUAGE sql IMMUTABLE AS $$
  SELECT k, (date_trunc('month', p_acquired) + (k + 1) * interval '1 month' - interval '1 day')::date,
         (round((p_cost - p_salvage)::numeric * k / p_months) - round((p_cost - p_salvage)::numeric * (k - 1) / p_months))::bigint
  FROM generate_series(1, p_months) k
  WHERE (date_trunc('month', p_acquired) + (k + 1) * interval '1 month' - interval '1 day')::date <= p_until
$$;

CREATE FUNCTION fa_accum(p_cost bigint, p_salvage bigint, p_acquired date, p_months int, p_until date) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM fa_schedule(p_cost, p_salvage, p_acquired, p_months, p_until) $$;

CREATE FUNCTION fa_pay_account(m text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE m WHEN 'naqd' THEN '5010' WHEN 'otkazma' THEN '5110' WHEN 'nasiya' THEN '6010' ELSE '8330' END $$;

-- Vosita. p: {id?, name, category, inv_no?, cost, salvage?, acquired_on, useful_months, pay_method, location?, employee_id?, note?}
-- Narx, sana, muddat va to'lov — faqat yopilmagan davrda va hali chiqarilmagan vositada o'zgaradi.
CREATE FUNCTION fa_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); aid uuid := (p->>'id')::uuid; a record; num int; acq date := (p->>'acquired_on')::date; lk date := acc_locked_until();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  IF p->>'employee_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM employees WHERE tenant_id = t AND id = (p->>'employee_id')::uuid) THEN
    PERFORM app_error('employee_not_found');
  END IF;
  IF aid IS NULL THEN
    IF acq IS NULL OR acq > local_day(now(), (SELECT timezone FROM tenants WHERE id = t)) THEN PERFORM app_error('invalid_date'); END IF;
    IF acq <= lk THEN PERFORM app_error('period_locked', jsonb_build_object('locked_until', lk)); END IF;
    PERFORM pg_advisory_xact_lock(hashtext('fa_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM fa_assets WHERE tenant_id = t;
    INSERT INTO fa_assets (tenant_id, number, name, category, inv_no, cost, salvage, acquired_on, useful_months, pay_method, location, employee_id, note, created_by)
    VALUES (t, num, btrim(p->>'name'), p->>'category', coalesce(btrim(p->>'inv_no'), ''), (p->>'cost')::bigint, coalesce((p->>'salvage')::bigint, 0),
            acq, (p->>'useful_months')::smallint, p->>'pay_method', coalesce(btrim(p->>'location'), ''), (p->>'employee_id')::uuid,
            coalesce(btrim(p->>'note'), ''), app_user_id())
    RETURNING id INTO aid;
  ELSE
    SELECT * INTO a FROM fa_assets WHERE tenant_id = t AND id = aid FOR UPDATE;
    IF a.id IS NULL THEN PERFORM app_error('asset_not_found'); END IF;
    IF (p ? 'cost' OR p ? 'salvage' OR p ? 'acquired_on' OR p ? 'useful_months' OR p ? 'pay_method' OR p ? 'category')
       AND (a.status = 'disposed' OR a.acquired_on <= lk OR coalesce(acq, a.acquired_on) <= lk) THEN
      PERFORM app_error('asset_locked');
    END IF;
    UPDATE fa_assets SET name = coalesce(btrim(p->>'name'), name), category = coalesce(p->>'category', category),
      inv_no = coalesce(btrim(p->>'inv_no'), inv_no), cost = coalesce((p->>'cost')::bigint, cost), salvage = coalesce((p->>'salvage')::bigint, salvage),
      acquired_on = coalesce(acq, acquired_on), useful_months = coalesce((p->>'useful_months')::smallint, useful_months),
      pay_method = coalesce(p->>'pay_method', pay_method), location = coalesce(btrim(p->>'location'), location),
      employee_id = CASE WHEN p ? 'employee_id' THEN (p->>'employee_id')::uuid ELSE employee_id END, note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = aid;
  END IF;
  PERFORM audit('fa.save', 'fa_asset', aid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM fa_assets WHERE tenant_id = t AND id = aid);
END $$;

-- Chiqarish (sotish yoki hisobdan chiqarish). p: {id, disposed_on, kind, sale_price?, sale_method?}
CREATE FUNCTION fa_dispose(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); a record; d date := (p->>'disposed_on')::date; lk date := acc_locked_until();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  SELECT * INTO a FROM fa_assets WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF a.id IS NULL THEN PERFORM app_error('asset_not_found'); END IF;
  IF a.status = 'disposed' THEN PERFORM app_error('asset_disposed'); END IF;
  IF d IS NULL OR d < a.acquired_on OR d > local_day(now(), (SELECT timezone FROM tenants WHERE id = t)) THEN PERFORM app_error('invalid_date'); END IF;
  IF d <= lk THEN PERFORM app_error('period_locked', jsonb_build_object('locked_until', lk)); END IF;
  IF p->>'kind' NOT IN ('sold', 'written_off') THEN PERFORM app_error('validation'); END IF;
  IF p->>'kind' = 'sold' AND (coalesce((p->>'sale_price')::bigint, 0) <= 0 OR p->>'sale_method' NOT IN ('naqd', 'otkazma')) THEN PERFORM app_error('validation'); END IF;
  UPDATE fa_assets SET status = 'disposed', disposed_on = d, dispose_kind = p->>'kind',
         sale_price = CASE WHEN p->>'kind' = 'sold' THEN (p->>'sale_price')::bigint END, sale_method = CASE WHEN p->>'kind' = 'sold' THEN p->>'sale_method' END
  WHERE tenant_id = t AND id = a.id;
  PERFORM audit('fa.dispose', 'fa_asset', a.id, p);
  RETURN jsonb_build_object('id', a.id, 'accumulated', fa_accum(a.cost, a.salvage, a.acquired_on, a.useful_months, d),
    'residual', a.cost - fa_accum(a.cost, a.salvage, a.acquired_on, a.useful_months, d));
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
  FROM fa_assets f WHERE f.status = 'disposed' AND f.dispose_kind = 'sold' AND f.sale_price > 0;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON fa_assets TO app_user;
GRANT SELECT ON fa_assets TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION fa_schedule(bigint, bigint, date, int, date), fa_accum(bigint, bigint, date, int, date), fa_pay_account(text),
  fa_save(jsonb), fa_dispose(jsonb) TO app_user;
