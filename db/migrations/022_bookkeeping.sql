-- 022: Buxgalteriya firmasi (autsorsing) moduli. Firma o'nlab mijoz korxonalarning hisobini yuritadi:
-- mijoz korxona (STIR, soliq rejimi, xodimi bormi, mas'ul buxgalter, oylik abonent to'lovi) →
-- hisobot turlari (bk_rules: QQS, foyda solig'i, JShDS… — davri va topshirish kuni, firma o'zi tahrirlaydi) →
-- hisobot kalendari (bk_generate: har oy uchun mijozning rejimiga mos vazifalar, muddati bilan; qayta chaqirilsa takrorlamaydi) →
-- abonent to'lovi (oyiga bitta hisoblash, to'lovlar; qarz = hisoblangan − to'langan).
-- Rol bookkeeper (buxgalter): faqat o'ziga biriktirilgan korxonalar va vazifalar, pul ko'rsatkichlarisiz (API tekshiradi).

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman','bookkeeper'));

CREATE TABLE bk_clients (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  inn           text NOT NULL DEFAULT '' CHECK (inn ~ '^([0-9]{9}|[0-9]{14})?$'),   -- STIR (9) yoki JShShIR (14, YaTT)
  regime        text NOT NULL DEFAULT 'umumiy' CHECK (regime IN ('umumiy','aylanma','yatt')),
  has_staff     boolean NOT NULL DEFAULT true,                                       -- ish haqi hisobotlari kerakmi
  director      text NOT NULL DEFAULT '' CHECK (length(director) <= 120),
  phone         text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  accountant_id uuid,
  fee           bigint NOT NULL DEFAULT 0 CHECK (fee >= 0),                          -- oylik abonent to'lovi
  start_on      date NOT NULL,                                                       -- xizmat boshlangan sana
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','closed')),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, accountant_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX bk_clients_inn ON bk_clients (tenant_id, inn) WHERE inn <> '' AND status <> 'closed';

-- Hisobot turi: davr oxiridan due_offset oy o'tib, due_day-kuni (oy qisqa bo'lsa — oxirgi kuni)
CREATE TABLE bk_rules (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  code        text NOT NULL CHECK (code ~ '^[a-z0-9_]{1,30}$'),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  regimes     text[] NOT NULL CHECK (regimes <@ ARRAY['umumiy','aylanma','yatt'] AND cardinality(regimes) > 0),
  staff_only  boolean NOT NULL DEFAULT false,
  period      text NOT NULL CHECK (period IN ('month','quarter','year')),
  due_offset  smallint NOT NULL DEFAULT 1 CHECK (due_offset BETWEEN 0 AND 12),
  due_day     smallint NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  active      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE bk_tasks (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  client_id   uuid NOT NULL,
  rule_code   text,                                -- hisobot kalendaridan bo'lsa; qo'lda qo'shilgan vazifada NULL
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  period      date,                                -- davr boshi (oy, chorak yoki yil)
  due_on      date NOT NULL,
  status      text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
  assignee_id uuid,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  done_by     uuid,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES bk_clients (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX bk_tasks_rule ON bk_tasks (tenant_id, client_id, rule_code, period) WHERE rule_code IS NOT NULL;
CREATE INDEX bk_tasks_due ON bk_tasks (tenant_id, status, due_on);
CREATE INDEX bk_tasks_client ON bk_tasks (tenant_id, client_id, due_on DESC);

-- Abonent to'lovi hisoblanishi: mijozga oyiga bitta (o'sha paytdagi narx bilan)
CREATE TABLE bk_charges (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  client_id  uuid NOT NULL,
  month      date NOT NULL CHECK (month = date_trunc('month', month)::date),
  amount     bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, client_id, month),
  FOREIGN KEY (tenant_id, client_id) REFERENCES bk_clients (tenant_id, id)
);

CREATE TABLE bk_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  client_id    uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES bk_clients (tenant_id, id)
);
CREATE INDEX bk_payments_client ON bk_payments (tenant_id, client_id, paid_on DESC);
CREATE UNIQUE INDEX bk_payments_idem ON bk_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bk_clients', 'bk_rules', 'bk_tasks', 'bk_charges', 'bk_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION bk_today() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- Qarz: hisoblangan − to'langan (manfiy — oldindan to'lov)
CREATE FUNCTION bk_balance(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH c AS (SELECT coalesce(sum(amount), 0)::bigint AS s FROM bk_charges WHERE tenant_id = app_tenant() AND client_id = p_client),
       p AS (SELECT coalesce(sum(amount), 0)::bigint AS s FROM bk_payments WHERE tenant_id = app_tenant() AND client_id = p_client AND cancelled_at IS NULL)
  SELECT jsonb_build_object('charged', c.s, 'paid', p.s, 'debt', c.s - p.s) FROM c, p
$$;

-- Standart hisobot turlari (firma birinchi marta kalendar yaratganda). Muddatlar taxminiy — firma amaldagi
-- Soliq kodeksiga qarab "Hisobot turlari"da tahrirlaydi.
CREATE FUNCTION bk_rules_default() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM bk_rules WHERE tenant_id = app_tenant()) THEN RETURN; END IF;
  INSERT INTO bk_rules (tenant_id, code, title, regimes, staff_only, period, due_offset, due_day) VALUES
    (app_tenant(), 'qqs',     'QQS hisoboti',                          ARRAY['umumiy'],                  false, 'month',   1, 20),
    (app_tenant(), 'foyda',   'Foyda solig''i hisoboti',               ARRAY['umumiy'],                  false, 'quarter', 1, 20),
    (app_tenant(), 'aylanma', 'Aylanmadan olinadigan soliq hisoboti',  ARRAY['aylanma'],                 false, 'quarter', 1, 20),
    (app_tenant(), 'jshds',   'JShDS va ijtimoiy soliq (ish haqi)',    ARRAY['umumiy','aylanma','yatt'], true,  'month',   1, 15),
    (app_tenant(), 'moliya',  'Moliyaviy hisobot (1, 2-shakl)',        ARRAY['umumiy','aylanma'],        false, 'quarter', 1, 25),
    (app_tenant(), 'yillik',  'Yillik moliyaviy hisobot',              ARRAY['umumiy','aylanma'],        false, 'year',    2, 15),
    (app_tenant(), 'yatt',    'YaTT: yillik daromad deklaratsiyasi',   ARRAY['yatt'],                    false, 'year',    4, 1);
END $$;

-- Topshirish kuni: davr oxiri oyidan p_offset oy keyin, p_day-kuni (oy qisqa bo'lsa — oxirgi kuni)
CREATE FUNCTION bk_due(p_period_end_month date, p_offset int, p_day int) RETURNS date
LANGUAGE sql IMMUTABLE AS $$
  SELECT (m + (least(p_day, extract(day FROM (m + interval '1 month' - interval '1 day'))::int) - 1) * interval '1 day')::date
  FROM (SELECT (date_trunc('month', p_period_end_month) + p_offset * interval '1 month')::date AS m) x
$$;

-- Oy uchun kalendar: shu oyda tugaydigan davrlar hisobotlari (oylik — har oy, choraklik — mart/iyun/sentabr/dekabr,
-- yillik — dekabr) + shu oy abonent to'lovi. Faol mijozlar, xizmat boshlangan oydan. Takroran chaqirilsa — yangi yozmaydi.
CREATE FUNCTION bk_generate(p_month date) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); m date := date_trunc('month', p_month)::date; nt int; nc int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  IF m > date_trunc('month', bk_today()) OR m < date_trunc('month', bk_today()) - interval '24 months' THEN
    PERFORM app_error('invalid_date');
  END IF;
  PERFORM bk_rules_default();
  WITH r AS (
    SELECT r.*, CASE r.period WHEN 'month' THEN m
                              WHEN 'quarter' THEN date_trunc('quarter', m)::date
                              ELSE date_trunc('year', m)::date END AS pstart
    FROM bk_rules r
    WHERE r.tenant_id = t AND r.active
      AND (r.period = 'month' OR (r.period = 'quarter' AND extract(month FROM m)::int % 3 = 0) OR (r.period = 'year' AND extract(month FROM m) = 12))
  ), ins AS (
    INSERT INTO bk_tasks (tenant_id, client_id, rule_code, title, period, due_on, assignee_id)
    SELECT t, c.id, r.code, r.title, r.pstart, bk_due(m, r.due_offset, r.due_day), c.accountant_id
    FROM bk_clients c JOIN r ON c.regime = ANY (r.regimes) AND (NOT r.staff_only OR c.has_staff)
    WHERE c.tenant_id = t AND c.status = 'active' AND date_trunc('month', c.start_on) <= m
    ON CONFLICT (tenant_id, client_id, rule_code, period) WHERE rule_code IS NOT NULL DO NOTHING
    RETURNING 1
  ) SELECT count(*) INTO nt FROM ins;
  WITH ins AS (
    INSERT INTO bk_charges (tenant_id, client_id, month, amount)
    SELECT t, c.id, m, c.fee FROM bk_clients c
    WHERE c.tenant_id = t AND c.status = 'active' AND c.fee > 0 AND date_trunc('month', c.start_on) <= m
    ON CONFLICT (tenant_id, client_id, month) DO NOTHING
    RETURNING 1
  ) SELECT count(*) INTO nc FROM ins;
  IF nt + nc > 0 THEN PERFORM audit('bk.generate', 'tenant', t, jsonb_build_object('month', m, 'tasks', nt, 'charges', nc)); END IF;
  RETURN jsonb_build_object('month', m, 'tasks', nt, 'charges', nc);
END $$;

-- Mijoz korxona. p: {id?, name, inn?, regime?, has_staff?, director?, phone?, accountant_id?, fee?, start_on?, status?, note?}
CREATE FUNCTION bk_client_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'id')::uuid; acc uuid; num int; st text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  IF p ? 'accountant_id' AND p->>'accountant_id' IS NOT NULL THEN
    acc := (p->>'accountant_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = acc AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  END IF;
  IF st IS NOT NULL AND st NOT IN ('active','paused','closed') THEN PERFORM app_error('invalid_status'); END IF;
  IF coalesce(p->>'inn', '') <> '' AND EXISTS (SELECT 1 FROM bk_clients WHERE tenant_id = t AND inn = p->>'inn' AND status <> 'closed'
                                                 AND id IS DISTINCT FROM cid) THEN
    PERFORM app_error('inn_exists');
  END IF;
  IF cid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('bk_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM bk_clients WHERE tenant_id = t;
    INSERT INTO bk_clients (tenant_id, number, name, inn, regime, has_staff, director, phone, accountant_id, fee, start_on, status, note)
    VALUES (t, num, btrim(p->>'name'), coalesce(p->>'inn', ''), coalesce(p->>'regime', 'umumiy'), coalesce((p->>'has_staff')::boolean, true),
            coalesce(btrim(p->>'director'), ''), coalesce(btrim(p->>'phone'), ''), acc, coalesce((p->>'fee')::bigint, 0),
            coalesce((p->>'start_on')::date, bk_today()), coalesce(st, 'active'), coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO cid;
  ELSE
    PERFORM 1 FROM bk_clients WHERE tenant_id = t AND id = cid FOR UPDATE;
    IF NOT FOUND THEN PERFORM app_error('client_not_found'); END IF;
    UPDATE bk_clients SET
      name = coalesce(btrim(p->>'name'), name), inn = coalesce(p->>'inn', inn), regime = coalesce(p->>'regime', regime),
      has_staff = coalesce((p->>'has_staff')::boolean, has_staff), director = coalesce(btrim(p->>'director'), director),
      phone = coalesce(btrim(p->>'phone'), phone), accountant_id = CASE WHEN p ? 'accountant_id' THEN acc ELSE accountant_id END,
      fee = coalesce((p->>'fee')::bigint, fee), start_on = coalesce((p->>'start_on')::date, start_on),
      note = coalesce(btrim(p->>'note'), note), status = coalesce(st, status),
      closed_at = CASE WHEN coalesce(st, status) = 'closed' THEN coalesce(closed_at, now()) END
    WHERE tenant_id = t AND id = cid;
    -- Yangi buxgalter bajarilmagan vazifalarni oladi
    IF p ? 'accountant_id' THEN
      UPDATE bk_tasks SET assignee_id = acc WHERE tenant_id = t AND client_id = cid AND status <> 'done' AND rule_code IS NOT NULL;
    END IF;
  END IF;
  PERFORM audit('bk.client', 'bk_client', cid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM bk_clients WHERE tenant_id = t AND id = cid);
END $$;

-- Vazifa. Yangi: {client_id, title, due_on, assignee_id?, note?}; o'zgartirish: {id, status?, assignee_id?, due_on?, note?, title?}
CREATE FUNCTION bk_task_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'id')::uuid; cid uuid := (p->>'client_id')::uuid; asg uuid; st text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  IF st IS NOT NULL AND st NOT IN ('todo','doing','done') THEN PERFORM app_error('invalid_status'); END IF;
  IF p ? 'assignee_id' AND p->>'assignee_id' IS NOT NULL THEN
    asg := (p->>'assignee_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = asg AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  END IF;
  IF tid IS NULL THEN
    SELECT CASE WHEN p ? 'assignee_id' THEN asg ELSE accountant_id END INTO asg FROM bk_clients WHERE tenant_id = t AND id = cid;
    IF NOT FOUND THEN PERFORM app_error('client_not_found'); END IF;
    IF p->>'due_on' IS NULL THEN PERFORM app_error('validation'); END IF;
    INSERT INTO bk_tasks (tenant_id, client_id, title, due_on, assignee_id, note, status, done_at, done_by)
    VALUES (t, cid, btrim(p->>'title'), (p->>'due_on')::date, asg, coalesce(btrim(p->>'note'), ''), coalesce(st, 'todo'),
            CASE WHEN st = 'done' THEN now() END, CASE WHEN st = 'done' THEN app_user_id() END)
    RETURNING id INTO tid;
  ELSE
    SELECT client_id INTO cid FROM bk_tasks WHERE tenant_id = t AND id = tid FOR UPDATE;
    IF cid IS NULL THEN PERFORM app_error('task_not_found'); END IF;
    UPDATE bk_tasks SET title = coalesce(btrim(p->>'title'), title), status = coalesce(st, status),
           assignee_id = CASE WHEN p ? 'assignee_id' THEN asg ELSE assignee_id END,
           due_on = coalesce((p->>'due_on')::date, due_on), note = coalesce(btrim(p->>'note'), note),
           done_at = CASE WHEN coalesce(st, status) = 'done' THEN coalesce(done_at, now()) END,
           done_by = CASE WHEN coalesce(st, status) = 'done' THEN coalesce(done_by, app_user_id()) END
    WHERE tenant_id = t AND id = tid;
  END IF;
  PERFORM audit('bk.task', 'bk_client', cid, p);
  RETURN jsonb_build_object('id', tid);
END $$;

CREATE FUNCTION bk_task_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  DELETE FROM bk_tasks WHERE tenant_id = t AND id = p_id RETURNING client_id INTO cid;
  IF cid IS NULL THEN PERFORM app_error('task_not_found'); END IF;
  PERFORM audit('bk.task_delete', 'bk_client', cid, jsonb_build_object('task_id', p_id));
  RETURN jsonb_build_object('id', p_id);
END $$;

-- Hisobot turi. p: {id?, code?, title?, regimes?, staff_only?, period?, due_offset?, due_day?, active?}
-- Allaqachon yaratilgan vazifalar o'zgarmaydi — yangi oylar uchun amal qiladi.
CREATE FUNCTION bk_rule_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); rid uuid := (p->>'id')::uuid; regs text[];
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  PERFORM bk_rules_default();
  IF p ? 'regimes' THEN regs := ARRAY(SELECT jsonb_array_elements_text(p->'regimes')); END IF;
  IF rid IS NULL THEN
    IF EXISTS (SELECT 1 FROM bk_rules WHERE tenant_id = t AND code = p->>'code') THEN PERFORM app_error('rule_exists'); END IF;
    INSERT INTO bk_rules (tenant_id, code, title, regimes, staff_only, period, due_offset, due_day, active)
    VALUES (t, p->>'code', btrim(p->>'title'), regs, coalesce((p->>'staff_only')::boolean, false), p->>'period',
            coalesce((p->>'due_offset')::smallint, 1), (p->>'due_day')::smallint, coalesce((p->>'active')::boolean, true))
    RETURNING id INTO rid;
  ELSE
    UPDATE bk_rules SET title = coalesce(btrim(p->>'title'), title), regimes = coalesce(regs, regimes),
           staff_only = coalesce((p->>'staff_only')::boolean, staff_only), period = coalesce(p->>'period', period),
           due_offset = coalesce((p->>'due_offset')::smallint, due_offset), due_day = coalesce((p->>'due_day')::smallint, due_day),
           active = coalesce((p->>'active')::boolean, active)
    WHERE tenant_id = t AND id = rid;
    IF NOT FOUND THEN PERFORM app_error('rule_not_found'); END IF;
  END IF;
  PERFORM audit('bk.rule', 'bk_rule', rid, p);
  RETURN jsonb_build_object('id', rid);
END $$;

-- Abonent to'lovi. p: {client_id, amount, payment_type, note?, paid_on?, idempotency_key?}
CREATE FUNCTION bk_payment_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := (p->>'client_id')::uuid; pay uuid; amt bigint := (p->>'amount')::bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pay FROM bk_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pay IS NOT NULL THEN RETURN jsonb_build_object('id', pay, 'balance', bk_balance(cid), 'replayed', true); END IF;
  END IF;
  PERFORM 1 FROM bk_clients WHERE tenant_id = t AND id = cid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('client_not_found'); END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('validation'); END IF;
  INSERT INTO bk_payments (tenant_id, client_id, amount, payment_type, note, paid_on, user_id, idem_key)
  VALUES (t, cid, amt, p->>'payment_type', coalesce(btrim(p->>'note'), ''), coalesce((p->>'paid_on')::date, bk_today()), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pay;
  PERFORM audit('bk.payment', 'bk_client', cid, p - 'idempotency_key');
  PERFORM emit('bk.payment', jsonb_build_object('client_id', cid, 'payment_id', pay, 'amount', amt));
  RETURN jsonb_build_object('id', pay, 'balance', bk_balance(cid));
END $$;

CREATE FUNCTION bk_payment_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid; c timestamptz;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('bookkeeping');
  SELECT client_id, cancelled_at INTO cid, c FROM bk_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF cid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE bk_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('bk.payment_cancel', 'bk_client', cid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('id', p_id, 'balance', bk_balance(cid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON bk_clients, bk_rules, bk_charges, bk_payments TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON bk_tasks TO app_user;
GRANT SELECT ON bk_clients, bk_rules, bk_tasks, bk_charges, bk_payments TO app_worker;
GRANT EXECUTE ON FUNCTION bk_today(), bk_balance(uuid), bk_rules_default(), bk_due(date, int, int), bk_generate(date), bk_client_save(jsonb),
  bk_task_save(jsonb), bk_task_delete(uuid), bk_rule_save(jsonb), bk_payment_add(jsonb), bk_payment_cancel(uuid) TO app_user;
