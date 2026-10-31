-- 036: Klinika (ERPNext Healthcare: Patient, Patient Appointment, Patient Encounter). Modul clinic.
-- Bemor (karta raqami, ism, telefon, tug'ilgan sana, jinsi), xizmatlar (narx, davomiyligi), shifokor — rol doctor yoki boshqa
-- foydalanuvchi. Navbat: bemor, shifokor, vaqt, xizmat; holat scheduled → arrived → done; no_show / cancelled. Shifokor bandligi
-- ustma-ust tushmaydi. Qabul (done): shikoyat, tashxis, tavsiya/retsept. To'lov — cl_payments (navbat bo'yicha).

CREATE TABLE cl_patients (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  number     int NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  phone      text CHECK (phone ~ '^\+998[0-9]{9}$'),
  birth_date date,
  gender     text CHECK (gender IN ('m','f')),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 500),   -- allergiya, surunkali kasalliklar
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number)
);
CREATE UNIQUE INDEX cl_patients_phone ON cl_patients (tenant_id, phone) WHERE phone IS NOT NULL;

CREATE TABLE cl_services (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  price        bigint NOT NULL CHECK (price >= 0),
  duration_min smallint NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 5 AND 480),
  archived     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE cl_appointments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  patient_id   uuid NOT NULL,
  doctor_id    uuid NOT NULL,
  service_id   uuid NOT NULL,
  start_at     timestamptz NOT NULL,
  end_at       timestamptz NOT NULL,
  price        bigint NOT NULL CHECK (price >= 0),
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','arrived','done','no_show','cancelled')),
  complaint    text NOT NULL DEFAULT '' CHECK (length(complaint) <= 2000),
  diagnosis    text NOT NULL DEFAULT '' CHECK (length(diagnosis) <= 2000),
  prescription text NOT NULL DEFAULT '' CHECK (length(prescription) <= 4000),
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  done_at      timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES cl_patients (tenant_id, id),
  FOREIGN KEY (tenant_id, doctor_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES cl_services (tenant_id, id),
  CHECK (end_at > start_at)
);
CREATE INDEX cl_appointments_doctor ON cl_appointments (tenant_id, doctor_id, start_at);
CREATE INDEX cl_appointments_patient ON cl_appointments (tenant_id, patient_id, start_at DESC);

CREATE TABLE cl_payments (
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  id             uuid NOT NULL DEFAULT uuid_v7(),
  appointment_id uuid NOT NULL,
  amount         bigint NOT NULL CHECK (amount > 0),
  payment_type   text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme')),
  user_id        uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_at   timestamptz,
  idem_key       text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES cl_appointments (tenant_id, id)
);
CREATE UNIQUE INDEX cl_payments_idem ON cl_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cl_patients', 'cl_services', 'cl_appointments', 'cl_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION cl_paid(p_appt uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT coalesce(sum(amount), 0)::bigint FROM cl_payments WHERE tenant_id = app_tenant() AND appointment_id = p_appt AND cancelled_at IS NULL $$;

-- p: {id?, name, phone?, birth_date?, gender?, note?}
CREATE FUNCTION cl_patient_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid; num int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('clinic');
  IF pid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('cl_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM cl_patients WHERE tenant_id = t;
    INSERT INTO cl_patients (tenant_id, number, name, phone, birth_date, gender, note)
    VALUES (t, num, btrim(p->>'name'), nullif(p->>'phone', ''), (p->>'birth_date')::date, p->>'gender', coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO pid;
  ELSE
    UPDATE cl_patients SET name = coalesce(btrim(p->>'name'), name), phone = CASE WHEN p ? 'phone' THEN nullif(p->>'phone', '') ELSE phone END,
      birth_date = CASE WHEN p ? 'birth_date' THEN (p->>'birth_date')::date ELSE birth_date END, gender = CASE WHEN p ? 'gender' THEN p->>'gender' ELSE gender END,
      note = coalesce(btrim(p->>'note'), note)
    WHERE tenant_id = t AND id = pid;
    IF NOT FOUND THEN PERFORM app_error('patient_not_found'); END IF;
  END IF;
  PERFORM audit('cl.patient', 'cl_patient', pid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM cl_patients WHERE tenant_id = t AND id = pid);
EXCEPTION WHEN unique_violation THEN
  PERFORM app_error('patient_exists');
END $$;

-- p: {id?, name, price, duration_min?, archived?}
CREATE FUNCTION cl_service_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('clinic');
  IF sid IS NULL THEN
    INSERT INTO cl_services (tenant_id, name, price, duration_min) VALUES (t, btrim(p->>'name'), (p->>'price')::bigint, coalesce((p->>'duration_min')::smallint, 30)) RETURNING id INTO sid;
  ELSE
    UPDATE cl_services SET name = coalesce(btrim(p->>'name'), name), price = coalesce((p->>'price')::bigint, price),
      duration_min = coalesce((p->>'duration_min')::smallint, duration_min), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = sid;
    IF NOT FOUND THEN PERFORM app_error('service_not_found'); END IF;
  END IF;
  RETURN jsonb_build_object('id', sid);
END $$;

-- Navbat. p: {id?, patient_id, doctor_id, service_id, start_at}. Vaqt = xizmat davomiyligi; shifokor band bo'lsa — doctor_busy.
CREATE FUNCTION cl_book(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); aid uuid := (p->>'id')::uuid; s record; st timestamptz := (p->>'start_at')::timestamptz; en timestamptz; cur text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('clinic');
  IF NOT EXISTS (SELECT 1 FROM cl_patients WHERE tenant_id = t AND id = (p->>'patient_id')::uuid) THEN PERFORM app_error('patient_not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'doctor_id')::uuid AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  SELECT * INTO s FROM cl_services WHERE tenant_id = t AND id = (p->>'service_id')::uuid AND NOT archived;
  IF s.id IS NULL THEN PERFORM app_error('service_not_found'); END IF;
  IF st IS NULL OR st < now() - interval '31 days' THEN PERFORM app_error('invalid_date'); END IF;   -- o'tgan qabulni kechikib yozish — oy orqagacha
  en := st + s.duration_min * interval '1 minute';
  PERFORM pg_advisory_xact_lock(hashtext('cl_doc:' || (p->>'doctor_id')));
  IF aid IS NOT NULL THEN
    SELECT status INTO cur FROM cl_appointments WHERE tenant_id = t AND id = aid FOR UPDATE;
    IF cur IS NULL THEN PERFORM app_error('appointment_not_found'); END IF;
    IF cur <> 'scheduled' THEN PERFORM app_error('appointment_closed'); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM cl_appointments WHERE tenant_id = t AND doctor_id = (p->>'doctor_id')::uuid AND status IN ('scheduled', 'arrived')
             AND id IS DISTINCT FROM aid AND start_at < en AND end_at > st) THEN
    PERFORM app_error('doctor_busy');
  END IF;
  IF aid IS NULL THEN
    INSERT INTO cl_appointments (tenant_id, patient_id, doctor_id, service_id, start_at, end_at, price, created_by)
    VALUES (t, (p->>'patient_id')::uuid, (p->>'doctor_id')::uuid, s.id, st, en, s.price, app_user_id()) RETURNING id INTO aid;
  ELSE
    UPDATE cl_appointments SET patient_id = (p->>'patient_id')::uuid, doctor_id = (p->>'doctor_id')::uuid, service_id = s.id, start_at = st, end_at = en, price = s.price
    WHERE tenant_id = t AND id = aid;
  END IF;
  PERFORM audit('cl.book', 'cl_appointment', aid, p);
  RETURN jsonb_build_object('id', aid, 'end_at', en);
END $$;

-- Holat: scheduled → arrived / no_show / cancelled; arrived → done (yozuv bilan); scheduled → done ham mumkin.
-- p: {id, status, complaint?, diagnosis?, prescription?}
CREATE FUNCTION cl_status(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); a record; ns text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('clinic');
  SELECT * INTO a FROM cl_appointments WHERE tenant_id = t AND id = (p->>'id')::uuid FOR UPDATE;
  IF a.id IS NULL THEN PERFORM app_error('appointment_not_found'); END IF;
  IF NOT ((a.status = 'scheduled' AND ns IN ('arrived', 'no_show', 'cancelled', 'done')) OR (a.status = 'arrived' AND ns IN ('done', 'cancelled'))
          OR (a.status = 'done' AND ns = 'done')) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', a.status, 'to', ns));
  END IF;
  UPDATE cl_appointments SET status = ns, done_at = CASE WHEN ns = 'done' THEN coalesce(done_at, now()) END,
    complaint = coalesce(btrim(p->>'complaint'), complaint), diagnosis = coalesce(btrim(p->>'diagnosis'), diagnosis),
    prescription = coalesce(btrim(p->>'prescription'), prescription)
  WHERE tenant_id = t AND id = a.id;
  PERFORM audit('cl.status', 'cl_appointment', a.id, jsonb_build_object('from', a.status, 'to', ns));
  RETURN jsonb_build_object('id', a.id, 'status', ns);
END $$;

-- To'lov. p: {appointment_id, amount?, payment_type, idempotency_key?} — summa berilmasa qolgan qarz
CREATE FUNCTION cl_pay(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); a record; pid uuid; amt bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('clinic');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM cl_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'replayed', true); END IF;
  END IF;
  SELECT * INTO a FROM cl_appointments WHERE tenant_id = t AND id = (p->>'appointment_id')::uuid FOR UPDATE;
  IF a.id IS NULL THEN PERFORM app_error('appointment_not_found'); END IF;
  IF a.status IN ('cancelled', 'no_show') THEN PERFORM app_error('appointment_closed'); END IF;
  amt := coalesce((p->>'amount')::bigint, a.price - cl_paid(a.id));
  IF amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme') THEN PERFORM app_error('invalid_payment_type'); END IF;
  INSERT INTO cl_payments (tenant_id, appointment_id, amount, payment_type, user_id, idem_key) VALUES (t, a.id, amt, p->>'payment_type', app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pid;
  PERFORM audit('cl.pay', 'cl_appointment', a.id, p - 'idempotency_key');
  RETURN jsonb_build_object('id', pid, 'paid', cl_paid(a.id), 'debt', a.price - cl_paid(a.id));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON cl_patients, cl_services, cl_appointments, cl_payments TO app_user;
GRANT SELECT ON cl_patients, cl_services, cl_appointments, cl_payments TO app_worker;
GRANT EXECUTE ON FUNCTION cl_paid(uuid), cl_patient_save(jsonb), cl_service_save(jsonb), cl_book(jsonb), cl_status(jsonb), cl_pay(jsonb) TO app_user;
