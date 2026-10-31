-- 031: Ta'tillar (ERPNext HR: Leave Application, Leave Allocation). Xodimlar moduli ichida.
-- Turlari: tatil (yillik, haq to'lanadigan), kasal (kasallik varaqasi), ozi (o'z hisobidan). Kunlar — kalendar kunlari.
-- Ariza: xodim o'zi (ilovaga kirsa) yoki boshqaruvchi; holat pending → approved / rejected; cancelled (bekor).
-- Yillik ta'til: yiliga leave_days (sozlama, standart 21 kalendar kun); qoldiq = me'yor − shu yil tasdiqlangan "tatil" kunlari.
-- Bir xodimda kutilayotgan yoki tasdiqlangan ta'tillar bir-birining ustiga tushmaydi.

CREATE TABLE hr_leaves (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  employee_id uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('tatil','kasal','ozi')),
  from_on     date NOT NULL,
  to_on       date NOT NULL,
  days        int GENERATED ALWAYS AS (to_on - from_on + 1) STORED,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by  uuid NOT NULL,
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  CHECK (to_on >= from_on AND to_on - from_on < 366)
);
CREATE INDEX hr_leaves_emp ON hr_leaves (tenant_id, employee_id, from_on);

ALTER TABLE hr_leaves ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_leaves FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_leaves USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Yillik ta'til hisobi: me'yor, ishlatilgan (shu yil tasdiqlangan tatil kunlari, yil chegarasida bo'linadi), kutilmoqda, qoldiq
CREATE FUNCTION hr_leave_balance(p_employee uuid, p_year int) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH y AS (SELECT make_date(p_year, 1, 1) AS a, make_date(p_year, 12, 31) AS b),
       l AS (SELECT status, greatest(0, least(to_on, y.b) - greatest(from_on, y.a) + 1) AS d FROM hr_leaves, y
             WHERE tenant_id = app_tenant() AND employee_id = p_employee AND kind = 'tatil' AND status IN ('approved', 'pending'))
  SELECT jsonb_build_object('year', p_year, 'entitled', tenant_setting_int('leave_days', 21),
    'used', coalesce((SELECT sum(d) FROM l WHERE status = 'approved'), 0),
    'pending', coalesce((SELECT sum(d) FROM l WHERE status = 'pending'), 0),
    'left', tenant_setting_int('leave_days', 21) - coalesce((SELECT sum(d) FROM l WHERE status = 'approved'), 0))
$$;

-- Ariza. p: {employee_id, kind, from_on, to_on, note?}. Boshqaruvchi (staff.manage) — darhol tasdiqlangan qilib yozishi mumkin (approve: true).
CREATE FUNCTION hr_leave_request(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); lid uuid; emp uuid := (p->>'employee_id')::uuid; f date := (p->>'from_on')::date; e date := (p->>'to_on')::date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('staff');
  IF NOT EXISTS (SELECT 1 FROM employees WHERE tenant_id = t AND id = emp AND status = 'active') THEN PERFORM app_error('employee_not_found'); END IF;
  IF f IS NULL OR e IS NULL OR e < f OR e - f >= 366 THEN PERFORM app_error('invalid_date'); END IF;
  PERFORM 1 FROM employees WHERE tenant_id = t AND id = emp FOR UPDATE;
  IF EXISTS (SELECT 1 FROM hr_leaves WHERE tenant_id = t AND employee_id = emp AND status IN ('pending', 'approved') AND from_on <= e AND to_on >= f) THEN
    PERFORM app_error('leave_overlap');
  END IF;
  INSERT INTO hr_leaves (tenant_id, employee_id, kind, from_on, to_on, note, created_by, status, decided_by, decided_at)
  VALUES (t, emp, p->>'kind', f, e, coalesce(btrim(p->>'note'), ''), app_user_id(),
          CASE WHEN (p->>'approve')::boolean THEN 'approved' ELSE 'pending' END,
          CASE WHEN (p->>'approve')::boolean THEN app_user_id() END, CASE WHEN (p->>'approve')::boolean THEN now() END)
  RETURNING id INTO lid;
  PERFORM audit('hr.leave_request', 'employee', emp, p);
  RETURN jsonb_build_object('id', lid, 'balance', hr_leave_balance(emp, extract(year FROM f)::int));
END $$;

-- Qaror: pending → approved / rejected; pending/approved → cancelled
CREATE FUNCTION hr_leave_decide(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); l record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('staff');
  SELECT * INTO l FROM hr_leaves WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF l.id IS NULL THEN PERFORM app_error('leave_not_found'); END IF;
  IF NOT ((l.status = 'pending' AND p_status IN ('approved', 'rejected')) OR (l.status IN ('pending', 'approved') AND p_status = 'cancelled')) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', l.status, 'to', p_status));
  END IF;
  UPDATE hr_leaves SET status = p_status, decided_by = app_user_id(), decided_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('hr.leave_decide', 'employee', l.employee_id, jsonb_build_object('leave_id', p_id, 'status', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status, 'balance', hr_leave_balance(l.employee_id, extract(year FROM l.from_on)::int));
END $$;

-- Sozlama: leave_days (yillik ta'til me'yori, 0–60) — update_tenant_settings ga qo'shiladi
CREATE OR REPLACE FUNCTION update_tenant_settings(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  s   jsonb;
  k   text;
  v   int;
BEGIN
  PERFORM tenant_writable();
  SELECT settings INTO s FROM tenants WHERE id = t FOR UPDATE;
  FOREACH k IN ARRAY ARRAY['nasiya_days','payable_days','report_hour','reminder_hour','work_days','max_discount_pct','service_pct','bonus_pct','bonus_max_pct','leave_days'] LOOP
    IF p ? k THEN
      v := (p->>k)::int;
      IF (k IN ('nasiya_days','payable_days') AND (v < 0 OR v > 365))
         OR (k LIKE '%_hour' AND (v < 0 OR v > 23))
         OR (k = 'work_days' AND (v < 1 OR v > 31))
         OR (k = 'max_discount_pct' AND (v < 0 OR v > 100))
         OR (k = 'service_pct' AND (v < 0 OR v > 30))
         OR (k = 'bonus_pct' AND (v < 0 OR v > 50))
         OR (k = 'bonus_max_pct' AND (v < 0 OR v > 100))
         OR (k = 'leave_days' AND (v < 0 OR v > 60)) THEN
        PERFORM app_error('invalid_setting', jsonb_build_object('key', k));
      END IF;
      s := jsonb_set(s, ARRAY[k], to_jsonb(v));
    END IF;
  END LOOP;
  IF p ? 'timezone' AND NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p->>'timezone') THEN
    PERFORM app_error('invalid_setting', jsonb_build_object('key', 'timezone'));
  END IF;
  UPDATE tenants SET settings = s,
         name = coalesce(nullif(btrim(p->>'name'), ''), name),
         timezone = coalesce(p->>'timezone', timezone)
  WHERE id = t;
  PERFORM audit('tenant.settings', 'tenant', t, p);
  RETURN (SELECT jsonb_build_object('name', name, 'timezone', timezone, 'settings', settings) FROM tenants WHERE id = t);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON hr_leaves TO app_user;
GRANT SELECT ON hr_leaves TO app_worker;
GRANT EXECUTE ON FUNCTION hr_leave_balance(uuid, int), hr_leave_request(jsonb), hr_leave_decide(uuid, text), update_tenant_settings(jsonb) TO app_user;
