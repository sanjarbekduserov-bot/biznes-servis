-- 023: Moliya-buxgalteriya moduli (ikki yoqlama yozuv). BHMS 21 hisobvaraqlar rejasi asosida soddalashtirilgan.
-- Provodka — "Dt hisob, Kt hisob, summa" juftligi; bir yozuvda bir nechta juftlik bo'lishi mumkin, har biri o'zi muvozanatda.
-- Ikki manba:
--   1) qo'lda yozuvlar (acc_entries + acc_lines): boshlang'ich qoldiq, asosiy vosita, kredit, ish haqi hisoblash…;
--      yopilgan davrga (acc_periods.locked_until) yozilmaydi, o'chirilmaydi — teskari yozuv (storno) bilan tuzatiladi;
--   2) avtomatik provodkalar (acc_auto_lines ko'rinishi): sotuv, tannarx, mijoz va ta'minotchi to'lovlari, kirim, xarajat,
--      oylik, o'quv/loyiha/abonent to'lovlari, ombor tuzatishi — amallardan har safar hisoblanadi (saqlanmaydi, doim mos).
-- Hisobotlar: oborot-saldo (acc_turnover), balans va foyda-zarar (API turnover'dan yig'adi).
-- Rol accountant (hisobchi): faqat buxgalteriya bo'limi.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman','bookkeeper','accountant'));

-- Standart hisoblar (barcha do'konlar uchun umumiy, o'zgarmaydi). kind: A — aktiv, P — passiv, AP — aktiv-passiv.
CREATE TABLE acc_std_accounts (
  code text PRIMARY KEY CHECK (code ~ '^[0-9]{4}$'),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('A','P','AP'))
);
INSERT INTO acc_std_accounts (code, name, kind) VALUES
  ('0130', 'Binolar, inshootlar', 'A'),
  ('0150', 'Mashina va uskunalar', 'A'),
  ('0160', 'Mebel va ofis jihozlari', 'A'),
  ('0170', 'Kompyuter jihozlari', 'A'),
  ('0180', 'Transport vositalari', 'A'),
  ('0230', 'Binolar, inshootlar eskirishi', 'P'),
  ('0250', 'Mashina va uskunalar eskirishi', 'P'),
  ('0260', 'Mebel va ofis jihozlari eskirishi', 'P'),
  ('0270', 'Kompyuter jihozlari eskirishi', 'P'),
  ('0280', 'Transport vositalari eskirishi', 'P'),
  ('1010', 'Xom ashyo va materiallar', 'A'),
  ('1090', 'Boshqa materiallar', 'A'),
  ('2010', 'Asosiy ishlab chiqarish', 'A'),
  ('2810', 'Ombordagi tayyor mahsulot', 'A'),
  ('2910', 'Ombordagi tovarlar', 'A'),
  ('4010', 'Xaridor va buyurtmachilardan olinadigan schyotlar', 'AP'),
  ('4310', 'Mol yetkazib beruvchilarga berilgan bo''naklar', 'A'),
  ('4410', 'Byudjetga bo''nak to''lovlari', 'A'),
  ('4790', 'Boshqa debitorlik qarzlari', 'A'),
  ('5010', 'Milliy valyutadagi kassa', 'A'),
  ('5110', 'Hisob-kitob schyoti', 'A'),
  ('5210', 'Valyuta schyoti', 'A'),
  ('6010', 'Mol yetkazib beruvchi va pudratchilarga to''lanadigan schyotlar', 'AP'),
  ('6410', 'Byudjetga to''lovlar bo''yicha qarz', 'AP'),
  ('6520', 'Davlat maqsadli fondlariga to''lovlar', 'P'),
  ('6710', 'Mehnatga haq to''lash bo''yicha xodimlar bilan hisoblashuvlar', 'AP'),
  ('6810', 'Qisqa muddatli bank kreditlari', 'P'),
  ('6990', 'Boshqa majburiyatlar', 'P'),
  ('7810', 'Uzoq muddatli bank kreditlari', 'P'),
  ('8330', 'Ulushlar va paylar (ustav kapitali)', 'P'),
  ('8710', 'Taqsimlanmagan foyda (qoplanmagan zarar)', 'AP'),
  ('9010', 'Tayyor mahsulotni sotishdan daromadlar', 'P'),
  ('9020', 'Tovarlarni sotishdan daromadlar', 'P'),
  ('9030', 'Ish va xizmatlar ko''rsatishdan daromadlar', 'P'),
  ('9110', 'Sotilgan tayyor mahsulot tannarxi', 'A'),
  ('9120', 'Sotilgan tovarlar tannarxi', 'A'),
  ('9130', 'Bajarilgan ish va xizmatlar tannarxi', 'A'),
  ('9390', 'Boshqa operatsion daromadlar', 'P'),
  ('9410', 'Sotish xarajatlari', 'A'),
  ('9420', 'Ma''muriy xarajatlar', 'A'),
  ('9430', 'Boshqa operatsion xarajatlar', 'A'),
  ('9610', 'Foizlar ko''rinishidagi xarajatlar', 'A'),
  ('9810', 'Foyda solig''i bo''yicha xarajatlar', 'A'),
  ('9910', 'Yakuniy moliyaviy natija', 'AP');

-- Do'konning o'z hisoblari (masalan 5011 — "Kassa: 2-filial")
CREATE TABLE acc_accounts (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL CHECK (code ~ '^[0-9]{4}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind       text NOT NULL CHECK (kind IN ('A','P','AP')),
  archived   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, code)
);

CREATE TABLE acc_periods (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants(id),
  locked_until date NOT NULL,
  locked_by    uuid NOT NULL,
  locked_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE acc_entries (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  number      int NOT NULL,
  day         date NOT NULL,
  memo        text NOT NULL CHECK (length(memo) BETWEEN 1 AND 300),
  reversal_of uuid,                         -- storno: qaysi yozuvni bekor qiladi
  reversed_by uuid,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  idem_key    text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX acc_entries_day ON acc_entries (tenant_id, day DESC);
CREATE UNIQUE INDEX acc_entries_idem ON acc_entries (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE acc_lines (
  tenant_id uuid NOT NULL,
  entry_id  uuid NOT NULL,
  line_no   smallint NOT NULL,
  dt        text NOT NULL CHECK (dt ~ '^[0-9]{4}$'),
  ct        text NOT NULL CHECK (ct ~ '^[0-9]{4}$'),
  amount    bigint NOT NULL CHECK (amount > 0 AND amount <= 1000000000000000),
  note      text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  PRIMARY KEY (tenant_id, entry_id, line_no),
  FOREIGN KEY (tenant_id, entry_id) REFERENCES acc_entries (tenant_id, id),
  CHECK (dt <> ct)
);
CREATE INDEX acc_lines_dt ON acc_lines (tenant_id, dt);
CREATE INDEX acc_lines_ct ON acc_lines (tenant_id, ct);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['acc_accounts', 'acc_periods', 'acc_entries', 'acc_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Barcha hisoblar: standart + do'konniki
CREATE VIEW acc_all_accounts WITH (security_invoker = true) AS
  SELECT code, name, kind, false AS archived, true AS std FROM acc_std_accounts
  UNION ALL
  SELECT code, name, kind, archived, false FROM acc_accounts;

-- To'lov usuli → hisob: naqd — kassa, qolganlari — hisob-kitob schyoti
CREATE FUNCTION acc_cash(method text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE method WHEN 'naqd' THEN '5010' ELSE '5110' END $$;

CREATE FUNCTION acc_expense_account(category text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE category WHEN 'transport' THEN '9410' WHEN 'boshqa' THEN '9430' ELSE '9420' END $$;

-- Avtomatik provodkalar (har bir amal — bir qator). Sotuv qaytarilsa, sotuv summasi va tannarxi o'sha kunda kamayadi.
-- Ombor: boshlang'ich qoldiq va tuzatishlar hozirgi tannarx (buy_price) bo'yicha baholanadi.
CREATE VIEW acc_auto_lines WITH (security_invoker = true) AS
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
  WHERE m.kind IN ('boshlangich', 'tuzatish') AND round(abs(m.qty) * pr.buy_price) > 0;

-- Hamma provodkalar (qo'lda + avtomatik) davr bo'yicha
CREATE FUNCTION acc_lines_all(p_from date, p_to date)
RETURNS TABLE (day date, source text, ref_id uuid, dt text, ct text, amount bigint)
LANGUAGE sql STABLE AS $$
  SELECT e.day, 'qolda', e.id, l.dt, l.ct, l.amount
  FROM acc_entries e JOIN acc_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
  WHERE e.tenant_id = app_tenant() AND e.day BETWEEN p_from AND p_to
  UNION ALL
  SELECT a.day, a.source, a.ref_id, a.dt, a.ct, a.amount FROM acc_auto_lines a
  WHERE a.tenant_id = app_tenant() AND a.day BETWEEN p_from AND p_to
$$;

-- Oborot-saldo vedomosti: davr boshidagi qoldiq, davr oborotlari, oxiridagi qoldiq (saldo musbat — debet, manfiy — kredit)
CREATE FUNCTION acc_turnover(p_from date, p_to date)
RETURNS TABLE (code text, name text, kind text, opening bigint, turn_dt bigint, turn_ct bigint, closing bigint)
LANGUAGE sql STABLE AS $$
  WITH l AS (SELECT * FROM acc_lines_all('1900-01-01', p_to)),
       m AS (
         SELECT dt AS code, CASE WHEN day < p_from THEN amount ELSE 0 END AS op, CASE WHEN day >= p_from THEN amount ELSE 0 END AS d, 0::bigint AS c FROM l
         UNION ALL
         SELECT ct, CASE WHEN day < p_from THEN -amount ELSE 0 END, 0, CASE WHEN day >= p_from THEN amount ELSE 0 END FROM l
       ),
       g AS (SELECT m.code, sum(op)::bigint AS op, sum(d)::bigint AS d, sum(c)::bigint AS c FROM m GROUP BY m.code)
  SELECT g.code, coalesce(a.name, 'Noma''lum hisob'), coalesce(a.kind, 'AP'), g.op, g.d, g.c, g.op + g.d - g.c
  FROM g LEFT JOIN acc_all_accounts a ON a.code = g.code
  WHERE g.op <> 0 OR g.d <> 0 OR g.c <> 0
  ORDER BY g.code
$$;

CREATE FUNCTION acc_locked_until() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT locked_until FROM acc_periods WHERE tenant_id = app_tenant() $$;

-- Hisob mavjud va faolmi
CREATE FUNCTION acc_require_account(p_code text) RETURNS void
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM acc_all_accounts WHERE code = p_code AND NOT archived) THEN
    PERFORM app_error('account_not_found', jsonb_build_object('code', p_code));
  END IF;
END $$;

-- Qo'lda yozuv. p: {day, memo, lines: [{dt, ct, amount, note?}], idempotency_key?}
CREATE FUNCTION acc_post(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); eid uuid; num int; d date := (p->>'day')::date; l jsonb; i int := 0;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO eid FROM acc_entries WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF eid IS NOT NULL THEN RETURN jsonb_build_object('id', eid, 'replayed', true); END IF;
  END IF;
  IF d IS NULL OR d > local_day(now(), (SELECT timezone FROM tenants WHERE id = t)) + 366 THEN PERFORM app_error('invalid_date'); END IF;
  IF d <= acc_locked_until() THEN PERFORM app_error('period_locked', jsonb_build_object('locked_until', acc_locked_until())); END IF;
  IF jsonb_typeof(p->'lines') <> 'array' OR jsonb_array_length(p->'lines') = 0 OR jsonb_array_length(p->'lines') > 50 THEN PERFORM app_error('validation'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('acc_number:' || t::text));
  SELECT coalesce(max(number), 0) + 1 INTO num FROM acc_entries WHERE tenant_id = t;
  INSERT INTO acc_entries (tenant_id, number, day, memo, reversal_of, created_by, idem_key)
  VALUES (t, num, d, btrim(p->>'memo'), (p->>'reversal_of')::uuid, app_user_id(), p->>'idempotency_key')
  RETURNING id INTO eid;
  FOR l IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
    i := i + 1;
    IF coalesce((l->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
    IF l->>'dt' = l->>'ct' THEN PERFORM app_error('same_account'); END IF;
    PERFORM acc_require_account(l->>'dt');
    PERFORM acc_require_account(l->>'ct');
    INSERT INTO acc_lines (tenant_id, entry_id, line_no, dt, ct, amount, note)
    VALUES (t, eid, i, l->>'dt', l->>'ct', (l->>'amount')::bigint, coalesce(btrim(l->>'note'), ''));
  END LOOP;
  PERFORM audit('acc.post', 'acc_entry', eid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', eid, 'number', num);
END $$;

-- Storno: teskari yozuv (Dt va Kt almashadi). Asl yozuv yopilgan davrda bo'lsa ham, storno ochiq kunga yoziladi.
CREATE FUNCTION acc_reverse(p_id uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); e record; res jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  SELECT * INTO e FROM acc_entries WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF e.id IS NULL THEN PERFORM app_error('entry_not_found'); END IF;
  IF e.reversed_by IS NOT NULL OR e.reversal_of IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  res := acc_post(jsonb_build_object('day', p_day, 'memo', left('Storno №' || e.number || ': ' || e.memo, 300), 'reversal_of', p_id,
    'lines', (SELECT jsonb_agg(jsonb_build_object('dt', ct, 'ct', dt, 'amount', amount, 'note', note) ORDER BY line_no)
              FROM acc_lines WHERE tenant_id = t AND entry_id = p_id)));
  UPDATE acc_entries SET reversed_by = (res->>'id')::uuid WHERE tenant_id = t AND id = p_id;
  RETURN res;
END $$;

-- Do'konning o'z hisobi. p: {code, name, kind, archived?}
CREATE FUNCTION acc_account_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  IF EXISTS (SELECT 1 FROM acc_std_accounts WHERE code = p->>'code') THEN PERFORM app_error('account_std'); END IF;
  UPDATE acc_accounts SET name = coalesce(btrim(p->>'name'), name), kind = coalesce(p->>'kind', kind),
         archived = coalesce((p->>'archived')::boolean, archived)
  WHERE tenant_id = t AND code = p->>'code';
  IF NOT FOUND THEN
    INSERT INTO acc_accounts (tenant_id, code, name, kind, archived)
    VALUES (t, p->>'code', btrim(p->>'name'), coalesce(p->>'kind', 'A'), coalesce((p->>'archived')::boolean, false));
  END IF;
  PERFORM audit('acc.account', 'acc_account', NULL, p);
  RETURN jsonb_build_object('code', p->>'code');
END $$;

-- Davrni yopish: shu kungacha (shu kun ham) qo'lda yozib bo'lmaydi. Orqaga ochish — faqat egasi (API).
CREATE FUNCTION acc_lock(p_until date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('accounting');
  IF p_until IS NOT NULL AND p_until > local_day(now(), (SELECT timezone FROM tenants WHERE id = t)) THEN PERFORM app_error('invalid_date'); END IF;
  IF p_until IS NULL THEN
    DELETE FROM acc_periods WHERE tenant_id = t;
  ELSE
    INSERT INTO acc_periods (tenant_id, locked_until, locked_by) VALUES (t, p_until, app_user_id())
    ON CONFLICT (tenant_id) DO UPDATE SET locked_until = excluded.locked_until, locked_by = excluded.locked_by, locked_at = now();
  END IF;
  PERFORM audit('acc.lock', 'tenant', t, jsonb_build_object('until', p_until));
  RETURN jsonb_build_object('locked_until', p_until);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT ON acc_std_accounts TO app_user, app_worker;
GRANT SELECT, INSERT, UPDATE ON acc_accounts, acc_entries TO app_user;
GRANT SELECT, INSERT ON acc_lines TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON acc_periods TO app_user;
GRANT SELECT ON acc_all_accounts, acc_auto_lines TO app_user;
GRANT SELECT ON acc_accounts, acc_periods, acc_entries, acc_lines TO app_worker;
GRANT EXECUTE ON FUNCTION acc_cash(text), acc_expense_account(text), acc_lines_all(date, date), acc_turnover(date, date), acc_locked_until(),
  acc_require_account(text), acc_post(jsonb), acc_reverse(uuid, date), acc_account_save(jsonb), acc_lock(date) TO app_user;
-- local_day ko'rinish ichida ishlatiladi
GRANT EXECUTE ON FUNCTION local_day(timestamptz, text) TO app_user;
