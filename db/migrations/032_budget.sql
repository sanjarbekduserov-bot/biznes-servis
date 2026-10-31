-- 032: Byudjet (ERPNext: Budget). Moliya moduli ichida. Hisob (9xxx — daromad va xarajatlar) bo'yicha oyma-oy reja;
-- haqiqiy summa provodkalardan (acc_lines_all): xarajat hisobi — debet − kredit, daromad (90, 93, 95) — kredit − debet.

CREATE TABLE acc_budgets (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  year       smallint NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month      smallint NOT NULL CHECK (month BETWEEN 1 AND 12),
  code       text NOT NULL CHECK (code ~ '^9[0-9]{3}$'),
  amount     bigint NOT NULL CHECK (amount >= 0 AND amount <= 1000000000000000),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, year, month, code)
);
ALTER TABLE acc_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE acc_budgets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON acc_budgets USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

CREATE FUNCTION acc_is_income(p_code text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT left(p_code, 2) IN ('90', '93', '95') $$;

-- Reja yozish. p: {year, items: [{code, month, amount}]}; amount 0 — reja olib tashlanadi
CREATE FUNCTION acc_budget_set(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); y int := (p->>'year')::int; e jsonb; n int := 0;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') > 1200 THEN PERFORM app_error('items_count', jsonb_build_object('max', 1200)); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    PERFORM acc_require_account(e->>'code');
    IF coalesce((e->>'amount')::bigint, 0) = 0 THEN
      DELETE FROM acc_budgets WHERE tenant_id = t AND year = y AND month = (e->>'month')::int AND code = e->>'code';
    ELSE
      INSERT INTO acc_budgets (tenant_id, year, month, code, amount, updated_by)
      VALUES (t, y, (e->>'month')::int, e->>'code', (e->>'amount')::bigint, app_user_id())
      ON CONFLICT (tenant_id, year, month, code) DO UPDATE SET amount = excluded.amount, updated_by = excluded.updated_by, updated_at = now();
    END IF;
    n := n + 1;
  END LOOP;
  PERFORM audit('acc.budget', 'tenant', t, jsonb_build_object('year', y, 'count', n));
  RETURN jsonb_build_object('year', y, 'saved', n);
END $$;

-- Reja va haqiqat: hisob × oy
CREATE FUNCTION acc_budget_report(p_year int)
RETURNS TABLE (code text, name text, income boolean, month int, plan bigint, actual bigint)
LANGUAGE sql STABLE AS $$
  WITH a AS (
    SELECT c AS code, extract(month FROM l.day)::int AS m, sum(s)::bigint AS v
    FROM acc_lines_all(make_date(p_year, 1, 1), make_date(p_year, 12, 31)) l
    CROSS JOIN LATERAL (VALUES (l.dt, l.amount), (l.ct, -l.amount)) x(c, s)
    WHERE c LIKE '9%' GROUP BY 1, 2
  ), b AS (SELECT code, month::int AS m, amount FROM acc_budgets WHERE tenant_id = app_tenant() AND year = p_year),
  k AS (SELECT code, m FROM a UNION SELECT code, m FROM b)
  SELECT k.code, coalesce(ac.name, k.code), acc_is_income(k.code), k.m, coalesce(b.amount, 0),
         CASE WHEN acc_is_income(k.code) THEN -coalesce(a.v, 0) ELSE coalesce(a.v, 0) END
  FROM k LEFT JOIN a ON a.code = k.code AND a.m = k.m LEFT JOIN b ON b.code = k.code AND b.m = k.m
  LEFT JOIN acc_all_accounts ac ON ac.code = k.code
  ORDER BY acc_is_income(k.code) DESC, k.code, k.m
$$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON acc_budgets TO app_user;
GRANT EXECUTE ON FUNCTION acc_is_income(text), acc_budget_set(jsonb), acc_budget_report(int) TO app_user;
