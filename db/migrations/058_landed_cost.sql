-- 058: kirim xarajatlari (ERPNext: Landed Cost Voucher). Yo'l haqi, bojxona, yuklash — kirim tovarlariga summa yoki miqdor bo'yicha
-- taqsimlanadi va o'rtacha tannarxni oshiradi. Kirimdan qolgan qismi tannarxga (Dt 2910), sotilib ketgan qismi darhol sotilgan
-- tovar tannarxiga (Dt 9120) va sof foydaga. To'lov — kassadan/hisobdan (Kt 5010/5110), smena naqdini kamaytiradi.
-- Bekor qilish: tovarlarda keyin harakat bo'lmagan bo'lsa — eski tannarx qaytadi.

CREATE TABLE landed_costs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  purchase_id  uuid NOT NULL,
  branch_id    uuid NOT NULL DEFAULT current_branch(),
  day          date NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('transport', 'bojxona', 'yuklash', 'boshqa')),
  amount       bigint NOT NULL CHECK (amount > 0),
  method       text NOT NULL CHECK (method IN ('naqd', 'karta', 'click_payme')),
  split        text NOT NULL CHECK (split IN ('amount', 'qty')),
  to_stock     bigint NOT NULL,
  to_cogs      bigint NOT NULL,
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  user_id      uuid NOT NULL,
  idem_key     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  CHECK (to_stock + to_cogs = amount)
);
CREATE INDEX landed_costs_purchase ON landed_costs (tenant_id, purchase_id);
CREATE INDEX landed_costs_day ON landed_costs (tenant_id, day) WHERE cancelled_at IS NULL;
CREATE UNIQUE INDEX landed_costs_idem ON landed_costs (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE landed_cost_lines (
  tenant_id  uuid NOT NULL,
  landed_id  uuid NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL,
  share      bigint NOT NULL,
  to_stock   bigint NOT NULL,
  to_cogs    bigint NOT NULL,
  prev_price bigint NOT NULL,
  new_price  bigint NOT NULL,
  PRIMARY KEY (tenant_id, landed_id, product_id),
  FOREIGN KEY (tenant_id, landed_id) REFERENCES landed_costs (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX landed_lines_product ON landed_cost_lines (tenant_id, product_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['landed_costs', 'landed_cost_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Taqsimlash (hisob-kitob yagona: ko'rsatish va saqlash). Yig'indi aynan p_amount: yaxlitlash farqi qolmaydi.
CREATE FUNCTION landed_alloc(p_purchase uuid, p_amount bigint, p_split text)
RETURNS TABLE (product_id uuid, name text, unit text, qty numeric, share bigint, to_stock bigint, to_cogs bigint, prev_price bigint, new_price bigint)
LANGUAGE sql STABLE AS $$
  WITH g AS (
    SELECT i.product_id, sum(i.qty) AS q, sum(i.amount) AS a
    FROM purchase_items i WHERE i.tenant_id = app_tenant() AND i.purchase_id = p_purchase GROUP BY i.product_id
  ), tot AS (SELECT sum(a) AS sa FROM g),
  -- Summa bo'yicha; hammasi bepul bo'lsa (summa 0) — miqdor bo'yicha
  b AS (SELECT g.*, CASE WHEN p_split = 'amount' AND tot.sa > 0 THEN g.a::numeric ELSE g.q END AS base FROM g, tot),
  c AS (SELECT b.*, sum(base) OVER (ORDER BY product_id) AS cum, sum(base) OVER () AS total FROM b),
  s AS (SELECT c.product_id, c.q,
          round(p_amount * c.cum / c.total)::bigint
          - round(p_amount * (c.cum - c.base) / c.total)::bigint AS share
        FROM c),
  r AS (SELECT s.*, pr.name, pr.unit, pr.buy_price, pr.stock,
          CASE WHEN pr.track_stock THEN least(greatest(pr.stock, 0), s.q) ELSE 0 END AS rem
        FROM s JOIN products pr ON pr.tenant_id = app_tenant() AND pr.id = s.product_id),
  v AS (SELECT r.*, round(r.share * r.rem / r.q)::bigint AS st FROM r)
  SELECT v.product_id, v.name, v.unit, v.q, v.share, v.st, v.share - v.st, v.buy_price,
         CASE WHEN v.st > 0 AND v.stock > 0 THEN round((v.buy_price * v.stock + v.st) / v.stock)::bigint ELSE v.buy_price END
  FROM v ORDER BY v.name
$$;

-- p: {purchase_id, kind, amount, method, split, note?, idempotency_key}
CREATE FUNCTION landed_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  pid  uuid := (p->>'purchase_id')::uuid;
  amt  bigint := (p->>'amount')::bigint;
  spl  text := coalesce(p->>'split', 'amount');
  k    text := p->>'idempotency_key';
  lid  uuid;
  ts   bigint;
  tc   bigint;
BEGIN
  PERFORM tenant_writable();
  IF k IS NOT NULL THEN
    SELECT id INTO lid FROM landed_costs WHERE tenant_id = t AND idem_key = k;
    IF lid IS NOT NULL THEN
      RETURN (SELECT jsonb_build_object('id', id, 'amount', amount, 'to_stock', to_stock, 'to_cogs', to_cogs, 'replayed', true)
              FROM landed_costs WHERE tenant_id = t AND id = lid);
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM purchases WHERE tenant_id = t AND id = pid) THEN PERFORM app_error('purchase_not_found'); END IF;
  IF amt IS NULL OR amt <= 0 OR amt > 100000000000 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'method', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  IF spl NOT IN ('amount', 'qty') OR coalesce(p->>'kind', '') NOT IN ('transport', 'bojxona', 'yuklash', 'boshqa') THEN PERFORM app_error('invalid_item'); END IF;
  -- Tannarx va qoldiq qulf ostida
  PERFORM 1 FROM products pr WHERE pr.tenant_id = t
    AND pr.id IN (SELECT i.product_id FROM purchase_items i WHERE i.tenant_id = t AND i.purchase_id = pid) ORDER BY pr.id FOR UPDATE;
  SELECT coalesce(sum(a.to_stock), 0), coalesce(sum(a.to_cogs), 0) INTO ts, tc FROM landed_alloc(pid, amt, spl) a;
  IF ts + tc <> amt THEN PERFORM app_error('purchase_not_found'); END IF;
  INSERT INTO landed_costs (tenant_id, purchase_id, day, kind, amount, method, split, to_stock, to_cogs, note, user_id, idem_key)
  VALUES (t, pid, local_day(now(), (SELECT timezone FROM tenants WHERE id = t)), p->>'kind', amt, p->>'method', spl, ts, tc,
          left(coalesce(btrim(p->>'note'), ''), 300), app_user_id(), k)
  RETURNING id INTO lid;
  INSERT INTO landed_cost_lines (tenant_id, landed_id, product_id, qty, share, to_stock, to_cogs, prev_price, new_price)
  SELECT t, lid, a.product_id, a.qty, a.share, a.to_stock, a.to_cogs, a.prev_price, a.new_price FROM landed_alloc(pid, amt, spl) a;
  UPDATE products pr SET buy_price = l.new_price, updated_at = now()
  FROM landed_cost_lines l WHERE l.tenant_id = t AND l.landed_id = lid AND pr.tenant_id = t AND pr.id = l.product_id AND l.new_price <> l.prev_price;
  PERFORM audit('purchase.landed', 'purchase', pid, jsonb_build_object('landed_id', lid, 'kind', p->>'kind', 'amount', amt, 'to_stock', ts, 'to_cogs', tc));
  RETURN jsonb_build_object('id', lid, 'amount', amt, 'to_stock', ts, 'to_cogs', tc);
END $$;

CREATE FUNCTION landed_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  pid uuid;
  at0 timestamptz;
  ca  timestamptz;
BEGIN
  PERFORM tenant_writable();
  SELECT purchase_id, created_at, cancelled_at INTO pid, at0, ca FROM landed_costs WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF pid IS NULL THEN PERFORM app_error('not_found'); END IF;
  IF ca IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'replayed', true); END IF;
  PERFORM 1 FROM products pr WHERE pr.tenant_id = t
    AND pr.id IN (SELECT l.product_id FROM landed_cost_lines l WHERE l.tenant_id = t AND l.landed_id = p_id) ORDER BY pr.id FOR UPDATE;
  -- Keyin harakat yoki yangi xarajat bo'lsa eski tannarxga qaytib bo'lmaydi: hisob buziladi
  IF EXISTS (SELECT 1 FROM stock_moves m JOIN landed_cost_lines l ON l.tenant_id = m.tenant_id AND l.product_id = m.product_id
             WHERE m.tenant_id = t AND l.landed_id = p_id AND m.created_at > at0)
     OR EXISTS (SELECT 1 FROM landed_cost_lines l JOIN landed_cost_lines o ON o.tenant_id = l.tenant_id AND o.product_id = l.product_id
                JOIN landed_costs c ON c.tenant_id = o.tenant_id AND c.id = o.landed_id
                WHERE l.tenant_id = t AND l.landed_id = p_id AND c.id <> p_id AND c.cancelled_at IS NULL AND c.created_at > at0) THEN
    PERFORM app_error('landed_has_moves');
  END IF;
  UPDATE products pr SET buy_price = l.prev_price, updated_at = now()
  FROM landed_cost_lines l WHERE l.tenant_id = t AND l.landed_id = p_id AND pr.tenant_id = t AND pr.id = l.product_id;
  UPDATE landed_costs SET cancelled_at = now(), cancelled_by = app_user_id() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('purchase.landed_cancel', 'purchase', pid, jsonb_build_object('landed_id', p_id));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Smena: naqd kirim xarajati kassadan chiqadi
CREATE OR REPLACE FUNCTION shift_summary(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t   uuid := ctx_require();
  s   record;
  f   timestamptz;
  e   timestamptz;
  pay jsonb;
  cnt int;
  pmt jsonb;
  ref bigint;
  exp bigint;
  exp_all bigint;
  usd numeric;
  usd_uzs bigint;
  land bigint;
BEGIN
  SELECT * INTO s FROM cash_shifts WHERE tenant_id = t AND id = p_shift;
  IF NOT FOUND THEN PERFORM app_error('shift_not_found'); END IF;
  f := s.opened_at; e := coalesce(s.closed_at, now());

  SELECT coalesce(jsonb_object_agg(payment_type, total), '{}'::jsonb), coalesce(sum(n), 0)::int INTO pay, cnt
  FROM (SELECT payment_type, sum(total)::bigint AS total, count(*) AS n FROM sales
        WHERE tenant_id = t AND cashier_id = s.user_id AND status = 'done'
          AND coalesce(offline_created_at, created_at) >= f AND coalesce(offline_created_at, created_at) < e
        GROUP BY payment_type) x;

  -- Dollar bilan to'langan qism
  SELECT coalesce(sum(usd_cash), 0), coalesce(sum(round(usd_cash * usd_rate)), 0)::bigint INTO usd, usd_uzs FROM sales
  WHERE tenant_id = t AND cashier_id = s.user_id AND status = 'done' AND usd_cash IS NOT NULL
    AND coalesce(offline_created_at, created_at) >= f AND coalesce(offline_created_at, created_at) < e;

  SELECT coalesce(jsonb_object_agg(method, amount), '{}'::jsonb) INTO pmt
  FROM (SELECT method, sum(amount)::bigint AS amount FROM payments
        WHERE tenant_id = t AND user_id = s.user_id AND created_at >= f AND created_at < e GROUP BY method) x;

  SELECT coalesce(sum(total), 0) INTO ref FROM sales
  WHERE tenant_id = t AND cancelled_by = s.user_id AND status = 'cancelled' AND payment_type = 'naqd'
    AND cancelled_at >= f AND cancelled_at < e AND coalesce(offline_created_at, created_at) < f;
  ref := ref + coalesce((
    SELECT sum((a.data->>'refund')::bigint) FROM audit_log a
    JOIN sales sl ON sl.tenant_id = a.tenant_id AND sl.id = a.entity_id
    WHERE a.tenant_id = t AND a.action = 'sale.return' AND a.user_id = s.user_id AND a.at >= f AND a.at < e
      AND sl.payment_type = 'naqd' AND coalesce(sl.offline_created_at, sl.created_at) < f), 0);

  SELECT coalesce(sum(amount) FILTER (WHERE method = 'naqd'), 0), coalesce(sum(amount), 0) INTO exp, exp_all
  FROM expenses WHERE tenant_id = t AND user_id = s.user_id AND cancelled_at IS NULL AND created_at >= f AND created_at < e;

  -- Kirim xarajatlari (058) naqd to'lovi
  SELECT coalesce(sum(amount), 0) INTO land FROM landed_costs
  WHERE tenant_id = t AND user_id = s.user_id AND method = 'naqd' AND cancelled_at IS NULL AND created_at >= f AND created_at < e;

  RETURN jsonb_build_object(
    'opening_cash', s.opening_cash, 'sales', pay, 'sales_count', cnt, 'payments', pmt,
    'cash_refunds', ref, 'cash_expenses', exp, 'cash_landed', land, 'expenses', exp_all,
    'usd_sales', usd, 'usd_sales_uzs', usd_uzs, 'opening_usd', s.opening_usd, 'expected_usd', s.opening_usd + usd,
    'expected_cash', s.opening_cash + coalesce((pay->>'naqd')::bigint, 0) + coalesce((pmt->>'naqd')::bigint, 0) - ref - exp - land - usd_uzs);
END $$;

-- Sof foyda: sotilib ketgan tovar ulushi xarajatga qo'shiladi
CREATE OR REPLACE FUNCTION expenses_period(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH e AS (
    SELECT category, sum(amount)::bigint AS s FROM expenses
    WHERE tenant_id = app_tenant() AND cancelled_at IS NULL AND day BETWEEN p_from AND p_to
      AND (p_branch IS NULL OR branch_id = p_branch) GROUP BY category
    UNION ALL
    SELECT 'kirim_xarajati', sum(to_cogs)::bigint FROM landed_costs
    WHERE tenant_id = app_tenant() AND cancelled_at IS NULL AND day BETWEEN p_from AND p_to
      AND (p_branch IS NULL OR branch_id = p_branch) HAVING sum(to_cogs) > 0
  )
  SELECT jsonb_build_object('total', coalesce(sum(s), 0), 'by_category', coalesce(jsonb_object_agg(category, s), '{}'::jsonb)) FROM e;
$$;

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
  SELECT s.tenant_id, s.sold_on, 'fermer_sotuv', s.id, acc_cash(s.payment_type), '9010', s.total FROM fm_sales s WHERE s.cancelled_at IS NULL
  UNION ALL
  -- Avtoyuvish (047), TSJ (048), kir yuvish (049)
  SELECT o.tenant_id, local_day(o.paid_at, tn.timezone), 'avtoyuvish', o.id, acc_cash(o.payment_type), '9030', o.total - o.discount
  FROM cw_orders o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.status = 'paid' AND o.total - o.discount > 0
  UNION ALL
  SELECT p.tenant_id, p.paid_on, 'tsj_badal', p.id, acc_cash(p.payment_type), '9030', p.amount FROM hoa_payments p WHERE p.cancelled_at IS NULL
  UNION ALL
  SELECT e.tenant_id, e.spent_on, 'tsj_xarajat', e.id, '9420', acc_cash(e.method), e.amount FROM hoa_expenses e WHERE e.cancelled_at IS NULL
  UNION ALL
  SELECT p.tenant_id, local_day(p.created_at, tn.timezone), 'kir_yuvish', p.id, acc_cash(p.payment_type), '9030', p.amount
  FROM ld_payments p JOIN tenants tn ON tn.id = p.tenant_id WHERE p.cancelled_at IS NULL
  UNION ALL
  -- Ta'minotchiga qaytarish (051): qarzdan ayiriladi (6010) yoki pul qaytadi (kassa); tovar ombordan (2910)
  SELECT r.tenant_id, local_day(r.created_at, tn.timezone), 'taminotchiga_qaytarish', r.id,
         CASE WHEN r.refund_method = 'nasiya' THEN '6010' ELSE acc_cash(r.refund_method) END, '2910', r.total
  FROM purchase_returns r JOIN tenants tn ON tn.id = r.tenant_id WHERE r.total > 0
  UNION ALL
  -- Dollar kassa (053): naqd sotuvning dollar qismi so'm kassadan valyuta kassasiga
  SELECT s.tenant_id, local_day(s.created_at, tn.timezone), 'valyuta_kassa', s.id, '5020', '5010', round(s.usd_cash * s.usd_rate)::bigint
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.usd_cash IS NOT NULL
  UNION ALL
  -- Kirim xarajatlari (058): qoldiqdagi qism — ombor tannarxiga, sotilgani — sotilgan tovar tannarxiga
  SELECT c.tenant_id, c.day, 'kirim_xarajati', c.id, '2910', acc_cash(c.method), c.to_stock
  FROM landed_costs c WHERE c.cancelled_at IS NULL AND c.to_stock > 0
  UNION ALL
  SELECT c.tenant_id, c.day, 'kirim_xarajati', c.id, '9120', acc_cash(c.method), c.to_cogs
  FROM landed_costs c WHERE c.cancelled_at IS NULL AND c.to_cogs > 0;

-- Tuzatish: variantli tovarning shablonida o'z qoldig'i yo'q — "kam qolgan" ro'yxatiga kirmasin (052 dan)
CREATE OR REPLACE FUNCTION low_stock_list(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'stock', stock, 'min_stock', min_stock, 'unit', unit)
                  ORDER BY stock / nullif(min_stock, 0)), '[]'::jsonb)
  FROM (SELECT * FROM products
        WHERE tenant_id = p_tenant AND NOT archived AND NOT has_variants AND min_stock > 0 AND stock <= min_stock
        LIMIT 50) z;
$$;

CREATE OR REPLACE FUNCTION dashboard_day(p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  t  uuid := ctx_require();
  tz text;
  d0 timestamptz;
  d1 timestamptz;
  res jsonb;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = t;
  d0 := p_day::timestamp AT TIME ZONE tz;
  d1 := (p_day + 1)::timestamp AT TIME ZONE tz;
  SELECT jsonb_build_object(
    'day', p_day,
    'revenue', coalesce(sum(total), 0),
    'profit', coalesce(sum(profit), 0),
    'sales_count', count(*))
  || jsonb_build_object('by_payment', coalesce((
       SELECT jsonb_object_agg(payment_type, s) FROM (
         SELECT payment_type, sum(total) s FROM sales
         WHERE tenant_id = t AND status = 'done' AND created_at >= d0 AND created_at < d1
         GROUP BY payment_type) z), '{}'::jsonb))
  || jsonb_build_object('low_stock', (
       SELECT count(*) FROM products
       WHERE tenant_id = t AND NOT archived AND NOT has_variants AND min_stock > 0 AND stock <= min_stock))
  INTO res
  FROM sales
  WHERE tenant_id = t AND status = 'done' AND created_at >= d0 AND created_at < d1;
  RETURN res;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON landed_costs TO app_user;
GRANT SELECT, INSERT ON landed_cost_lines TO app_user;
GRANT SELECT ON landed_costs, landed_cost_lines TO app_worker;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION landed_alloc(uuid, bigint, text), landed_add(jsonb), landed_cancel(uuid), shift_summary(uuid),
  expenses_period(date, date, uuid) TO app_user;
