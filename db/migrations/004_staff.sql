-- 3-bosqich: Xodimlar moduli (TZ 2.0, 2.1 va 3.4): xodimlar, davomat (Keldim / Ketdim),
-- avans, jarima, bonus va oylik hisob. Hamma jadvalda tenant_id + majburiy RLS.

-- Modul yoqilganmi (tenants.modules). Yozuvchi funksiyalar boshida chaqiriladi.
CREATE FUNCTION require_module(m text) RETURNS void
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = app_tenant() AND m = ANY (modules)) THEN
    PERFORM app_error('module_disabled', jsonb_build_object('module', m));
  END IF;
END $$;

-- ---------------------------------------------------------------- jadvallar

CREATE TABLE employees (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone         text CHECK (phone ~ '^\+998[0-9]{9}$'),
  position      text NOT NULL DEFAULT '' CHECK (length(position) <= 80),
  user_id       uuid,                       -- ilovaga kiradigan xodim bo'lsa (o'z davomatini belgilaydi)
  salary_type   text NOT NULL DEFAULT 'monthly' CHECK (salary_type IN ('monthly','daily','hourly')),
  salary_amount bigint NOT NULL DEFAULT 0 CHECK (salary_amount >= 0),
  work_start    time NOT NULL DEFAULT '09:00',
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','fired')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX employees_user ON employees (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX employees_phone ON employees (tenant_id, phone) WHERE phone IS NOT NULL AND status = 'active';

CREATE TABLE attendance (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuid_v7(),
  employee_id uuid NOT NULL,
  day         date NOT NULL,                 -- mijoz vaqt mintaqasidagi kun
  check_in    timestamptz NOT NULL,
  check_out   timestamptz,
  late_min    int NOT NULL DEFAULT 0 CHECK (late_min >= 0),
  marked_by   uuid,                          -- kim belgiladi (o'zi yoki boshqaruvchi)
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, employee_id, day),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  CHECK (check_out IS NULL OR check_out > check_in)
);

-- Avans, jarima, bonus. Faqat qo'shiladi (xato bo'lsa teskari yozuv: manfiy summa emas, "bekor" yozuvi).
CREATE TABLE salary_adjustments (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuid_v7(),
  employee_id uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('advance','fine','bonus')),
  amount      bigint NOT NULL CHECK (amount > 0),
  day         date NOT NULL,
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  user_id     uuid,
  cancelled   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id)
);
CREATE INDEX salary_adjustments_month ON salary_adjustments (tenant_id, employee_id, day);

-- Oylik to'lovi (qo'lga berilgan pul).
CREATE TABLE salary_payments (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuid_v7(),
  employee_id uuid NOT NULL,
  month       date NOT NULL CHECK (extract(day FROM month) = 1),
  amount      bigint NOT NULL CHECK (amount > 0),
  method      text NOT NULL DEFAULT 'naqd' CHECK (method IN ('naqd','karta','click_payme')),
  user_id     uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id)
);
CREATE INDEX salary_payments_month ON salary_payments (tenant_id, employee_id, month);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employees','attendance','salary_adjustments','salary_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- xodimlar

-- Xodimni boshqarish huquqi: egasi va boshqaruvchi.
CREATE FUNCTION require_staff_admin() RETURNS void
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF coalesce(caller_role(), '') NOT IN ('owner','manager') THEN PERFORM app_error('forbidden'); END IF;
END $$;

-- p: {name, phone?, position?, user_id?, salary_type?, salary_amount?, work_start?}
CREATE FUNCTION create_employee(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); eid uuid := uuid_v7();
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('staff');
  PERFORM require_staff_admin();
  BEGIN
    INSERT INTO employees (tenant_id, id, name, phone, position, user_id, salary_type, salary_amount, work_start)
    VALUES (t, eid, btrim(p->>'name'), nullif(btrim(p->>'phone'), ''), coalesce(btrim(p->>'position'), ''),
            (p->>'user_id')::uuid, coalesce(p->>'salary_type', 'monthly'),
            coalesce((p->>'salary_amount')::bigint, 0), coalesce((p->>'work_start')::time, '09:00'));
  EXCEPTION
    WHEN unique_violation THEN PERFORM app_error('employee_exists');
    WHEN foreign_key_violation THEN PERFORM app_error('user_not_found');
  END;
  PERFORM audit('employee.create', 'employee', eid, p);
  PERFORM emit('employee.changed', jsonb_build_object('employee_id', eid));
  RETURN jsonb_build_object('id', eid);
END $$;

-- p: {id, name?, phone?, position?, user_id?, salary_type?, salary_amount?, work_start?, status?}
CREATE FUNCTION update_employee(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); eid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('staff');
  PERFORM require_staff_admin();
  BEGIN
    UPDATE employees SET
      name          = coalesce(btrim(p->>'name'), name),
      phone         = CASE WHEN p ? 'phone' THEN nullif(btrim(p->>'phone'), '') ELSE phone END,
      position      = coalesce(btrim(p->>'position'), position),
      user_id       = CASE WHEN p ? 'user_id' THEN (p->>'user_id')::uuid ELSE user_id END,
      salary_type   = coalesce(p->>'salary_type', salary_type),
      salary_amount = coalesce((p->>'salary_amount')::bigint, salary_amount),
      work_start    = coalesce((p->>'work_start')::time, work_start),
      status        = coalesce(p->>'status', status)
    WHERE tenant_id = t AND id = eid;
  EXCEPTION
    WHEN unique_violation THEN PERFORM app_error('employee_exists');
    WHEN foreign_key_violation THEN PERFORM app_error('user_not_found');
  END;
  IF NOT FOUND THEN PERFORM app_error('employee_not_found'); END IF;
  PERFORM audit('employee.update', 'employee', eid, p - 'id');
  PERFORM emit('employee.changed', jsonb_build_object('employee_id', eid));
  RETURN jsonb_build_object('id', eid);
END $$;

-- ---------------------------------------------------------------- davomat

-- p: {action: 'in'|'out', employee_id?, at?, idempotency_key?}
-- employee_id bo'lmasa — chaqiruvchining o'zi (xodim o'z telefonidan "Keldim" bosadi).
-- Boshqa xodimni faqat egasi/boshqaruvchi belgilaydi. `at` — oflayn navbatdan kelgan qurilma vaqti
-- (oxirgi 48 soat ichida, kelajakda emas); bo'lmasa server vaqti.
CREATE FUNCTION attendance_mark(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  k    text := p->>'idempotency_key';
  prev jsonb;
  tz   text;
  eid  uuid;
  e    record;
  ts   timestamptz := coalesce((p->>'at')::timestamptz, now());
  d    date;
  late int;
  aid  uuid;
  res  jsonb;
BEGIN
  tz := tenant_writable();
  PERFORM require_module('staff');
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF ts > now() + interval '5 minutes' OR ts < now() - interval '48 hours' THEN
    PERFORM app_error('invalid_time');
  END IF;

  IF p ? 'employee_id' THEN
    eid := (p->>'employee_id')::uuid;
    SELECT * INTO e FROM employees WHERE tenant_id = t AND id = eid;
    IF e.id IS NULL THEN PERFORM app_error('employee_not_found'); END IF;
    IF e.user_id IS DISTINCT FROM app_user_id() THEN PERFORM require_staff_admin(); END IF;
  ELSE
    SELECT * INTO e FROM employees WHERE tenant_id = t AND user_id = app_user_id();
    IF e.id IS NULL THEN PERFORM app_error('employee_not_linked'); END IF;
    eid := e.id;
  END IF;
  IF e.status <> 'active' THEN PERFORM app_error('employee_not_found'); END IF;

  d := local_day(ts, tz);
  IF p->>'action' = 'in' THEN
    late := greatest(0, floor(extract(epoch FROM ((ts AT TIME ZONE tz) - (d + e.work_start))) / 60))::int;
    BEGIN
      INSERT INTO attendance (tenant_id, employee_id, day, check_in, late_min, marked_by)
      VALUES (t, eid, d, ts, late, app_user_id()) RETURNING id INTO aid;
    EXCEPTION WHEN unique_violation THEN
      PERFORM app_error('already_checked_in', jsonb_build_object('day', d));
    END;
    res := jsonb_build_object('id', aid, 'employee_id', eid, 'day', d, 'check_in', ts, 'late_min', late);
  ELSIF p->>'action' = 'out' THEN
    -- Tungi smena: bugun kelmagan bo'lsa, kechagi ochiq yozuv yopiladi
    SELECT id INTO aid FROM attendance
     WHERE tenant_id = t AND employee_id = eid AND check_out IS NULL AND day BETWEEN d - 1 AND d AND check_in < ts
     ORDER BY day DESC LIMIT 1 FOR UPDATE;
    IF aid IS NULL THEN PERFORM app_error('not_checked_in'); END IF;
    UPDATE attendance SET check_out = ts WHERE tenant_id = t AND id = aid;
    res := jsonb_build_object('id', aid, 'employee_id', eid, 'check_out', ts);
  ELSE
    PERFORM app_error('invalid_action');
  END IF;

  PERFORM audit('attendance.' || (p->>'action'), 'employee', eid, jsonb_build_object('at', ts));
  PERFORM emit('attendance.marked', jsonb_build_object('employee_id', eid, 'action', p->>'action', 'day', d));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- avans, jarima, bonus

-- p: {employee_id, kind, amount, day?, note?, idempotency_key?}
CREATE FUNCTION add_salary_adjustment(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require(); k text := p->>'idempotency_key'; prev jsonb; tz text;
  aid uuid := uuid_v7(); eid uuid := (p->>'employee_id')::uuid; res jsonb;
BEGIN
  tz := tenant_writable();
  PERFORM require_module('staff');
  PERFORM require_staff_admin();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF coalesce((p->>'amount')::bigint, 0) <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  PERFORM 1 FROM employees WHERE tenant_id = t AND id = eid;
  IF NOT FOUND THEN PERFORM app_error('employee_not_found'); END IF;
  INSERT INTO salary_adjustments (tenant_id, id, employee_id, kind, amount, day, note, user_id)
  VALUES (t, aid, eid, p->>'kind', (p->>'amount')::bigint, coalesce((p->>'day')::date, local_day(now(), tz)),
          coalesce(p->>'note', ''), app_user_id());
  res := jsonb_build_object('id', aid);
  PERFORM audit('salary.' || (p->>'kind'), 'employee', eid, p - 'idempotency_key');
  PERFORM emit('salary.changed', jsonb_build_object('employee_id', eid));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

CREATE FUNCTION cancel_salary_adjustment(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE eid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('staff');
  PERFORM require_staff_admin();
  UPDATE salary_adjustments SET cancelled = true
   WHERE tenant_id = app_tenant() AND id = p_id AND NOT cancelled RETURNING employee_id INTO eid;
  IF eid IS NULL THEN PERFORM app_error('not_found'); END IF;
  PERFORM audit('salary.cancel', 'employee', eid, jsonb_build_object('adjustment_id', p_id));
  PERFORM emit('salary.changed', jsonb_build_object('employee_id', eid));
END $$;

-- ---------------------------------------------------------------- oylik hisob

-- Oy bo'yicha hisob (har xodim): ishlagan kun va soat, hisoblangan, bonus, jarima, avans, to'langan, qoldiq.
-- Oylik (monthly): maosh × ishlagan kun / oydagi ish kunlari (sozlama `work_days`, standart 26).
-- Kunlik: maosh × kun. Soatlik: maosh × soat (Ketdim belgilanmagan kun hisobga kirmaydi).
CREATE FUNCTION payroll_month(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  m  date := date_trunc('month', p_month)::date;
  wd int := tenant_setting_int('work_days', 26);
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x) ORDER BY x.name)
    FROM (
      SELECT e.id AS employee_id, e.name, e.position, e.salary_type, e.salary_amount,
             a.days, a.hours, a.late_days,
             calc.earned, adj.bonus, adj.fine, adj.advance, pay.paid,
             calc.earned + adj.bonus - adj.fine - adj.advance - pay.paid AS to_pay
      FROM employees e
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS days,
               round(coalesce(sum(extract(epoch FROM (check_out - check_in)) / 3600), 0)::numeric, 2) AS hours,
               count(*) FILTER (WHERE late_min > 0)::int AS late_days
        FROM attendance WHERE tenant_id = e.tenant_id AND employee_id = e.id
          AND day >= m AND day < (m + interval '1 month')::date
      ) a
      CROSS JOIN LATERAL (
        SELECT CASE e.salary_type
                 WHEN 'monthly' THEN round(e.salary_amount * least(a.days, wd)::numeric / wd)::bigint
                 WHEN 'daily'   THEN e.salary_amount * a.days
                 ELSE round(e.salary_amount * a.hours)::bigint
               END AS earned
      ) calc
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(amount) FILTER (WHERE kind = 'bonus'), 0)::bigint   AS bonus,
               coalesce(sum(amount) FILTER (WHERE kind = 'fine'), 0)::bigint    AS fine,
               coalesce(sum(amount) FILTER (WHERE kind = 'advance'), 0)::bigint AS advance
        FROM salary_adjustments WHERE tenant_id = e.tenant_id AND employee_id = e.id AND NOT cancelled
          AND day >= m AND day < (m + interval '1 month')::date
      ) adj
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(amount), 0)::bigint AS paid FROM salary_payments
        WHERE tenant_id = e.tenant_id AND employee_id = e.id AND month = m
      ) pay
      WHERE e.tenant_id = app_tenant() AND (e.status = 'active' OR a.days > 0 OR pay.paid > 0)
    ) x
  ), '[]'::jsonb);
END $$;

-- p: {employee_id, month, amount, method?, idempotency_key?}. Qoldiqdan ortiq to'lab bo'lmaydi.
CREATE FUNCTION pay_salary(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require(); k text := p->>'idempotency_key'; prev jsonb;
  eid uuid := (p->>'employee_id')::uuid; m date := date_trunc('month', (p->>'month')::date)::date;
  amt bigint := (p->>'amount')::bigint; due bigint; pid uuid := uuid_v7(); res jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('staff');
  PERFORM require_staff_admin();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  PERFORM 1 FROM employees WHERE tenant_id = t AND id = eid FOR UPDATE;   -- parallel to'lovlar navbat bilan
  IF NOT FOUND THEN PERFORM app_error('employee_not_found'); END IF;
  SELECT (x->>'to_pay')::bigint INTO due FROM jsonb_array_elements(payroll_month(m)) x WHERE (x->>'employee_id')::uuid = eid;
  IF amt > coalesce(due, 0) THEN PERFORM app_error('overpayment', jsonb_build_object('balance', coalesce(due, 0))); END IF;
  INSERT INTO salary_payments (tenant_id, id, employee_id, month, amount, method, user_id)
  VALUES (t, pid, eid, m, amt, coalesce(p->>'method', 'naqd'), app_user_id());
  res := jsonb_build_object('id', pid, 'balance', due - amt);
  PERFORM audit('salary.pay', 'employee', eid, jsonb_build_object('month', m, 'amount', amt));
  PERFORM emit('salary.changed', jsonb_build_object('employee_id', eid));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- huquqlar

-- Yangi funksiyalar standart holatda PUBLIC uchun ochiq — yopib, faqat kerakli rollarga beramiz.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT SELECT, INSERT, UPDATE ON employees, attendance TO app_user;
GRANT SELECT, INSERT, UPDATE (cancelled) ON salary_adjustments TO app_user;
GRANT SELECT, INSERT ON salary_payments TO app_user;
GRANT SELECT ON employees, attendance, salary_adjustments, salary_payments TO app_worker;
GRANT EXECUTE ON FUNCTION require_module(text), require_staff_admin(), create_employee(jsonb), update_employee(jsonb),
  attendance_mark(jsonb), add_salary_adjustment(jsonb), cancel_salary_adjustment(uuid),
  payroll_month(date), pay_salary(jsonb) TO app_user;
