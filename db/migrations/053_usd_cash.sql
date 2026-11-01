-- 053: dollar kassa (ERPNext: POS multi-currency payment). Sotuv so'mda qoladi; naqd sotuvda mijoz dollar bilan to'lashi mumkin:
-- sales.usd_cash ($) va usd_rate (do'kon kiritgan kurslardan biri, oxirgi 30 kun). Qaytim — so'mda.
-- Smena: dollar alohida sanaladi (opening_usd, closing_usd, expected_usd); kutilgan so'm naqd dollar qismiga kamayadi.
-- Provodka: sotuv odatdagidek (Dt 5010 / Kt 9020) + dollar qismi Dt 5020 (valyuta kassasi) / Kt 5010.

INSERT INTO acc_std_accounts (code, name, kind) VALUES ('5020', 'Xorijiy valyutadagi kassa', 'A') ON CONFLICT (code) DO NOTHING;

ALTER TABLE sales ADD COLUMN usd_cash numeric(12,2) CHECK (usd_cash > 0 AND usd_cash < 100000);
ALTER TABLE sales ADD COLUMN usd_rate numeric(14,2) CHECK (usd_rate > 0);
ALTER TABLE sales ADD CONSTRAINT sales_usd_pair CHECK ((usd_cash IS NULL) = (usd_rate IS NULL));
ALTER TABLE sales ADD CONSTRAINT sales_usd_cash_only CHECK (usd_cash IS NULL OR payment_type = 'naqd');

ALTER TABLE cash_shifts ADD COLUMN opening_usd numeric(12,2) NOT NULL DEFAULT 0 CHECK (opening_usd >= 0);
ALTER TABLE cash_shifts ADD COLUMN closing_usd numeric(12,2) CHECK (closing_usd >= 0);
ALTER TABLE cash_shifts ADD COLUMN expected_usd numeric(12,2);

-- Sotuvning dollar qismi. p: {sale_id, usd_cash, usd_rate}. Sotuv bilan bir tranzaksiyada chaqiriladi (API);
-- takror chaqirilsa (idempotent sotuv) — o'sha qiymat bo'lsa hech narsa qilmaydi.
CREATE FUNCTION sale_set_usd(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  sid  uuid := (p->>'sale_id')::uuid;
  usd  numeric := round((p->>'usd_cash')::numeric, 2);
  rt   numeric := round((p->>'usd_rate')::numeric, 2);
  s_total bigint; s_pay text; s_status text; s_cashier uuid; s_usd numeric; s_rate numeric;
  uzs  bigint;
BEGIN
  PERFORM tenant_writable();
  SELECT total, payment_type, status, cashier_id, usd_cash, usd_rate INTO s_total, s_pay, s_status, s_cashier, s_usd, s_rate
  FROM sales WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF s_total IS NULL THEN PERFORM app_error('sale_not_found'); END IF;
  IF s_cashier <> app_user_id() AND coalesce(caller_role(), '') NOT IN ('owner', 'manager') THEN PERFORM app_error('forbidden'); END IF;
  IF s_usd IS NOT NULL THEN
    IF s_usd = usd AND s_rate = rt THEN
      RETURN jsonb_build_object('sale_id', sid, 'usd_cash', s_usd, 'usd_rate', s_rate, 'usd_uzs', round(s_usd * s_rate)::bigint,
                                'change', greatest(round(s_usd * s_rate)::bigint - s_total, 0));
    END IF;
    PERFORM app_error('usd_already_set');
  END IF;
  IF s_status <> 'done' OR s_pay <> 'naqd' THEN PERFORM app_error('usd_cash_only'); END IF;
  IF usd IS NULL OR usd <= 0 OR usd >= 100000 THEN PERFORM app_error('invalid_amount'); END IF;
  -- Kurs — do'kon kiritganlaridan biri (kassir o'zicha kurs yoza olmaydi; oflayn sotuv uchun 30 kun)
  IF rt IS NULL OR NOT EXISTS (SELECT 1 FROM currency_rates WHERE tenant_id = t AND currency = 'USD' AND rate = rt
                                 AND day >= (now() AT TIME ZONE 'Asia/Tashkent')::date - 30) THEN
    PERFORM app_error('invalid_rate');
  END IF;
  uzs := round(usd * rt)::bigint;
  -- Qaytim so'mda beriladi — 100 dollardan ortiq qaytim bo'lmaydi (xato kiritishdan himoya)
  IF uzs - s_total > rt * 100 THEN PERFORM app_error('usd_too_much'); END IF;
  UPDATE sales SET usd_cash = usd, usd_rate = rt WHERE tenant_id = t AND id = sid;
  PERFORM audit('sale.usd', 'sale', sid, jsonb_build_object('usd_cash', usd, 'usd_rate', rt, 'usd_uzs', uzs));
  RETURN jsonb_build_object('sale_id', sid, 'usd_cash', usd, 'usd_rate', rt, 'usd_uzs', uzs, 'change', greatest(uzs - s_total, 0));
END $$;

-- Smena hisobi: + dollar (kutilgan dollar, so'm naqddan dollar qismi ayiriladi)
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

  RETURN jsonb_build_object(
    'opening_cash', s.opening_cash, 'sales', pay, 'sales_count', cnt, 'payments', pmt,
    'cash_refunds', ref, 'cash_expenses', exp, 'expenses', exp_all,
    'usd_sales', usd, 'usd_sales_uzs', usd_uzs, 'opening_usd', s.opening_usd, 'expected_usd', s.opening_usd + usd,
    'expected_cash', s.opening_cash + coalesce((pay->>'naqd')::bigint, 0) + coalesce((pmt->>'naqd')::bigint, 0) - ref - exp - usd_uzs);
END $$;

-- p: {opening_cash, opening_usd?, note?}
CREATE OR REPLACE FUNCTION shift_open(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  sid uuid;
  amt bigint := (p->>'opening_cash')::bigint;
  usd numeric := round(coalesce((p->>'opening_usd')::numeric, 0), 2);
BEGIN
  PERFORM tenant_writable();
  IF amt IS NULL OR amt < 0 OR usd < 0 OR usd >= 10000000 THEN PERFORM app_error('invalid_amount'); END IF;
  IF EXISTS (SELECT 1 FROM cash_shifts WHERE tenant_id = t AND user_id = app_user_id() AND closed_at IS NULL) THEN
    PERFORM app_error('shift_already_open');
  END IF;
  INSERT INTO cash_shifts (tenant_id, user_id, opening_cash, opening_usd, note)
  VALUES (t, app_user_id(), amt, usd, coalesce(btrim(p->>'note'), ''))
  RETURNING id INTO sid;
  PERFORM audit('shift.open', 'shift', sid, jsonb_build_object('opening_cash', amt, 'opening_usd', usd));
  RETURN (SELECT to_jsonb(c) - 'tenant_id' FROM cash_shifts c WHERE tenant_id = t AND id = sid);
END $$;

-- p: {shift_id, closing_cash, closing_usd?, note?}. closing_usd bo'lmasa — kutilgandek (dollar ishlatilmagan do'kon).
CREATE OR REPLACE FUNCTION shift_close(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  sid uuid := (p->>'shift_id')::uuid;
  amt bigint := (p->>'closing_cash')::bigint;
  usd numeric := round((p->>'closing_usd')::numeric, 2);
  s   record;
  sm  jsonb;
  eu  numeric;
BEGIN
  PERFORM tenant_writable();
  IF amt IS NULL OR amt < 0 OR usd < 0 THEN PERFORM app_error('invalid_amount'); END IF;
  SELECT * INTO s FROM cash_shifts WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('shift_not_found'); END IF;
  IF s.closed_at IS NOT NULL THEN PERFORM app_error('shift_closed'); END IF;
  IF s.user_id <> app_user_id() AND coalesce(caller_role(), '') NOT IN ('owner', 'manager') THEN
    PERFORM app_error('forbidden');
  END IF;
  sm := shift_summary(sid);
  eu := (sm->>'expected_usd')::numeric;
  usd := coalesce(usd, eu);
  UPDATE cash_shifts SET closed_at = now(), closed_by = app_user_id(), closing_cash = amt,
         expected_cash = (sm->>'expected_cash')::bigint, summary = sm, closing_usd = usd, expected_usd = eu,
         note = CASE WHEN coalesce(btrim(p->>'note'), '') = '' THEN note ELSE btrim(p->>'note') END
  WHERE tenant_id = t AND id = sid;
  PERFORM audit('shift.close', 'shift', sid, jsonb_build_object(
    'closing_cash', amt, 'expected_cash', sm->'expected_cash', 'difference', amt - (sm->>'expected_cash')::bigint,
    'closing_usd', usd, 'expected_usd', eu));
  PERFORM emit('shift.closed', jsonb_build_object('shift_id', sid, 'user_id', s.user_id,
    'difference', amt - (sm->>'expected_cash')::bigint, 'difference_usd', usd - eu));
  RETURN (SELECT to_jsonb(c) - 'tenant_id' || jsonb_build_object('difference', c.closing_cash - c.expected_cash,
                                                                 'difference_usd', c.closing_usd - c.expected_usd)
          FROM cash_shifts c WHERE tenant_id = t AND id = sid);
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
  FROM sales s JOIN tenants tn ON tn.id = s.tenant_id WHERE s.status = 'done' AND s.usd_cash IS NOT NULL;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT ON acc_auto_lines TO app_user;
GRANT EXECUTE ON FUNCTION sale_set_usd(jsonb), shift_summary(uuid), shift_open(jsonb), shift_close(jsonb) TO app_user;
