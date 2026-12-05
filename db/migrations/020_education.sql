-- 020: O'quv markazi moduli (ERPNext Education: Student Group, Program Enrollment, Student Attendance, Fees).
-- Guruh (fan, o'qituvchi, dars kunlari, oylik to'lov) → o'quvchilar guruhga yoziladi (chegirma foizi bilan) → davomat jurnali.
-- Hisob: o'quvchi guruhda bo'lgan har oy uchun to'lov = guruh narxi × (100 − chegirma) / 100 (oyning qaysi kuni kelganidan qat'i nazar).
-- Qarz = hisoblangan − to'langan. Rol teacher: faqat o'z guruhlari jurnali (API tekshiradi).

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher'));

CREATE TABLE edu_groups (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  subject     text NOT NULL DEFAULT '' CHECK (length(subject) <= 120),
  teacher_id  uuid,
  fee         bigint NOT NULL DEFAULT 0 CHECK (fee >= 0),                       -- oylik, so'm
  days        smallint[] NOT NULL DEFAULT '{}' CHECK (days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),  -- ISO: 1 = dushanba
  start_time  time,
  room        text NOT NULL DEFAULT '' CHECK (length(room) <= 60),
  archived    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE edu_students (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone        text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  parent_name  text NOT NULL DEFAULT '' CHECK (length(parent_name) <= 120),
  parent_phone text NOT NULL DEFAULT '' CHECK (length(parent_phone) <= 20),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  archived     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX edu_students_name ON edu_students (tenant_id, lower(name));

CREATE TABLE edu_enrollments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  group_id     uuid NOT NULL,
  student_id   uuid NOT NULL,
  joined_on    date NOT NULL,
  left_on      date,
  discount_pct smallint NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  PRIMARY KEY (tenant_id, group_id, student_id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES edu_groups (tenant_id, id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES edu_students (tenant_id, id),
  CHECK (left_on IS NULL OR left_on >= joined_on)
);
CREATE INDEX edu_enrollments_student ON edu_enrollments (tenant_id, student_id);

CREATE TABLE edu_attendance (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  group_id   uuid NOT NULL,
  student_id uuid NOT NULL,
  day        date NOT NULL,
  status     text NOT NULL CHECK (status IN ('present','absent','late')),
  marked_by  uuid NOT NULL,
  marked_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, group_id, student_id, day),
  FOREIGN KEY (tenant_id, group_id, student_id) REFERENCES edu_enrollments (tenant_id, group_id, student_id)
);

CREATE TABLE edu_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  branch_id    uuid NOT NULL DEFAULT current_branch(),
  student_id   uuid NOT NULL,
  group_id     uuid,
  month        date NOT NULL CHECK (extract(day FROM month) = 1),
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES edu_students (tenant_id, id),
  FOREIGN KEY (tenant_id, group_id) REFERENCES edu_groups (tenant_id, id)
);
CREATE INDEX edu_payments_student ON edu_payments (tenant_id, student_id, created_at DESC);
CREATE UNIQUE INDEX edu_payments_idem ON edu_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX edu_payments_created ON edu_payments (tenant_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['edu_groups', 'edu_students', 'edu_enrollments', 'edu_attendance', 'edu_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Do'kon mintaqasidagi bugungi sana
CREATE FUNCTION edu_today() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- O'quvchiga hisoblangan summa (p_upto oyigacha, shu oy ham): guruhda bo'lgan har oy uchun chegirmali narx.
CREATE FUNCTION edu_charged(p_student uuid, p_upto date) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(round(g.fee * (100 - e.discount_pct) / 100.0)), 0)::bigint
  FROM edu_enrollments e JOIN edu_groups g ON g.tenant_id = e.tenant_id AND g.id = e.group_id
  CROSS JOIN LATERAL generate_series(date_trunc('month', e.joined_on),
                                     date_trunc('month', least(coalesce(e.left_on, p_upto), p_upto)), interval '1 month') m
  WHERE e.tenant_id = app_tenant() AND e.student_id = p_student AND e.joined_on <= p_upto
$$;

-- Qarz (musbat) yoki oldindan to'lov (manfiy): shu oygacha hisoblangan − to'langan
CREATE FUNCTION edu_balance(p_student uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT edu_charged(p_student, edu_today())
       - coalesce((SELECT sum(amount) FROM edu_payments WHERE tenant_id = app_tenant() AND student_id = p_student AND cancelled_at IS NULL), 0)::bigint
$$;

-- Guruh. p: {id?, name, subject?, teacher_id?, fee?, days?, start_time?, room?, archived?}
CREATE FUNCTION edu_group_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); gid uuid := (p->>'id')::uuid; tch uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  IF gid IS NOT NULL THEN
    PERFORM 1 FROM edu_groups WHERE tenant_id = t AND id = gid FOR UPDATE;
    IF NOT FOUND THEN PERFORM app_error('group_not_found'); END IF;
  END IF;
  IF p ? 'teacher_id' AND p->>'teacher_id' IS NOT NULL THEN
    tch := (p->>'teacher_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = tch AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  END IF;
  IF gid IS NULL THEN
    INSERT INTO edu_groups (tenant_id, name, subject, teacher_id, fee, days, start_time, room)
    VALUES (t, btrim(p->>'name'), coalesce(btrim(p->>'subject'), ''), tch, coalesce((p->>'fee')::bigint, 0),
            coalesce(ARRAY(SELECT DISTINCT d::smallint FROM jsonb_array_elements_text(p->'days') d ORDER BY 1), '{}'),
            (p->>'start_time')::time, coalesce(btrim(p->>'room'), ''))
    RETURNING id INTO gid;
  ELSE
    UPDATE edu_groups SET name = coalesce(btrim(p->>'name'), name), subject = coalesce(btrim(p->>'subject'), subject),
           teacher_id = CASE WHEN p ? 'teacher_id' THEN tch ELSE teacher_id END,
           fee = coalesce((p->>'fee')::bigint, fee),
           days = CASE WHEN p ? 'days' THEN ARRAY(SELECT DISTINCT d::smallint FROM jsonb_array_elements_text(p->'days') d ORDER BY 1) ELSE days END,
           start_time = CASE WHEN p ? 'start_time' THEN (p->>'start_time')::time ELSE start_time END,
           room = coalesce(btrim(p->>'room'), room), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = gid;
  END IF;
  PERFORM audit('edu.group', 'edu_group', gid, p);
  RETURN jsonb_build_object('id', gid);
END $$;

-- O'quvchi. p: {id?, name, phone?, parent_name?, parent_phone?, note?, archived?, group_id?, discount_pct?}
-- Yangi o'quvchi group_id bilan kelsa — darhol guruhga yoziladi.
CREATE FUNCTION edu_student_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid := (p->>'id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  IF sid IS NULL THEN
    INSERT INTO edu_students (tenant_id, name, phone, parent_name, parent_phone, note)
    VALUES (t, btrim(p->>'name'), coalesce(btrim(p->>'phone'), ''), coalesce(btrim(p->>'parent_name'), ''),
            coalesce(btrim(p->>'parent_phone'), ''), coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO sid;
    IF p->>'group_id' IS NOT NULL THEN
      PERFORM edu_enroll(jsonb_build_object('group_id', p->>'group_id', 'student_id', sid, 'discount_pct', p->'discount_pct'));
    END IF;
  ELSE
    UPDATE edu_students SET name = coalesce(btrim(p->>'name'), name), phone = coalesce(btrim(p->>'phone'), phone),
           parent_name = coalesce(btrim(p->>'parent_name'), parent_name), parent_phone = coalesce(btrim(p->>'parent_phone'), parent_phone),
           note = coalesce(btrim(p->>'note'), note), archived = coalesce((p->>'archived')::boolean, archived)
    WHERE tenant_id = t AND id = sid;
    IF NOT FOUND THEN PERFORM app_error('student_not_found'); END IF;
    -- Arxivga — barcha guruhlardan chiqadi
    IF coalesce((p->>'archived')::boolean, false) THEN
      UPDATE edu_enrollments SET left_on = greatest(joined_on, edu_today()) WHERE tenant_id = t AND student_id = sid AND left_on IS NULL;
    END IF;
  END IF;
  PERFORM audit('edu.student', 'edu_student', sid, p);
  RETURN jsonb_build_object('id', sid);
END $$;

-- Guruhga yozish (qayta yozilsa — chiqish sanasi tozalanadi). p: {group_id, student_id, joined_on?, discount_pct?}
CREATE FUNCTION edu_enroll(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); gid uuid := (p->>'group_id')::uuid; sid uuid := (p->>'student_id')::uuid;
        d date := coalesce((p->>'joined_on')::date, edu_today()); disc int := (p->>'discount_pct')::int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  PERFORM 1 FROM edu_groups WHERE tenant_id = t AND id = gid AND NOT archived FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('group_not_found'); END IF;
  PERFORM 1 FROM edu_students WHERE tenant_id = t AND id = sid AND NOT archived;
  IF NOT FOUND THEN PERFORM app_error('student_not_found'); END IF;
  IF disc IS NOT NULL AND disc NOT BETWEEN 0 AND 100 THEN PERFORM app_error('invalid_discount'); END IF;
  INSERT INTO edu_enrollments (tenant_id, group_id, student_id, joined_on, discount_pct)
  VALUES (t, gid, sid, d, coalesce(disc, 0))
  ON CONFLICT (tenant_id, group_id, student_id) DO UPDATE
    SET left_on = NULL, discount_pct = coalesce(disc, edu_enrollments.discount_pct),
        joined_on = CASE WHEN edu_enrollments.left_on IS NULL THEN edu_enrollments.joined_on ELSE least(edu_enrollments.joined_on, d) END;
  PERFORM audit('edu.enroll', 'edu_student', sid, p);
  RETURN jsonb_build_object('group_id', gid, 'student_id', sid, 'balance', edu_balance(sid));
END $$;

-- Guruhdan chiqarish. p: {group_id, student_id, left_on?}
CREATE FUNCTION edu_unenroll(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); gid uuid := (p->>'group_id')::uuid; sid uuid := (p->>'student_id')::uuid;
        d date := coalesce((p->>'left_on')::date, edu_today()); j date;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  SELECT joined_on INTO j FROM edu_enrollments WHERE tenant_id = t AND group_id = gid AND student_id = sid AND left_on IS NULL FOR UPDATE;
  IF j IS NULL THEN PERFORM app_error('student_not_found'); END IF;
  UPDATE edu_enrollments SET left_on = greatest(j, d) WHERE tenant_id = t AND group_id = gid AND student_id = sid;
  PERFORM audit('edu.unenroll', 'edu_student', sid, p);
  RETURN jsonb_build_object('group_id', gid, 'student_id', sid, 'balance', edu_balance(sid));
END $$;

-- Davomat. p: {group_id, day, items: [{student_id, status}]}. Faqat o'sha kuni guruhda bo'lgan o'quvchilar;
-- kelajak kun va 31 kundan eski kun — yo'q.
CREATE FUNCTION edu_attendance_mark(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); gid uuid := (p->>'group_id')::uuid; d date := (p->>'day')::date; bad jsonb; n int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  PERFORM 1 FROM edu_groups WHERE tenant_id = t AND id = gid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('group_not_found'); END IF;
  IF d IS NULL OR d > edu_today() OR d < edu_today() - 31 THEN PERFORM app_error('invalid_date'); END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 100 THEN PERFORM app_error('items_required'); END IF;
  SELECT jsonb_agg(e) INTO bad FROM jsonb_array_elements(p->'items') e
  LEFT JOIN edu_enrollments en ON en.tenant_id = t AND en.group_id = gid AND en.student_id = (e->>'student_id')::uuid
   AND en.joined_on <= d AND (en.left_on IS NULL OR en.left_on >= d)
  WHERE en.student_id IS NULL OR coalesce(e->>'status', '') NOT IN ('present', 'absent', 'late');
  IF bad IS NOT NULL THEN PERFORM app_error('student_not_found', jsonb_build_object('items', bad)); END IF;
  INSERT INTO edu_attendance (tenant_id, group_id, student_id, day, status, marked_by)
  SELECT DISTINCT ON ((e->>'student_id')::uuid) t, gid, (e->>'student_id')::uuid, d, e->>'status', app_user_id()
  FROM jsonb_array_elements(p->'items') e
  ON CONFLICT (tenant_id, group_id, student_id, day) DO UPDATE
    SET status = EXCLUDED.status, marked_by = EXCLUDED.marked_by, marked_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM audit('edu.attendance', 'edu_group', gid, jsonb_build_object('day', d, 'count', n));
  RETURN jsonb_build_object('group_id', gid, 'day', d, 'marked', n);
END $$;

-- To'lov. p: {student_id, group_id?, month?, amount, payment_type, note?, idempotency_key?}. month — qaysi oy uchun (yo'q bo'lsa — joriy).
-- Bir xil kalit bilan qayta kelsa — o'sha to'lov qaytadi (ikki marta bosish).
CREATE FUNCTION edu_payment_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid := (p->>'student_id')::uuid; gid uuid := (p->>'group_id')::uuid; pid uuid;
        amt bigint := (p->>'amount')::bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  PERFORM 1 FROM edu_students WHERE tenant_id = t AND id = sid FOR UPDATE;      -- bir o'quvchiga ketma-ket
  IF NOT FOUND THEN PERFORM app_error('student_not_found'); END IF;
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pid FROM edu_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pid IS NOT NULL THEN RETURN jsonb_build_object('id', pid, 'balance', edu_balance(sid), 'replayed', true); END IF;
  END IF;
  IF gid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM edu_enrollments WHERE tenant_id = t AND group_id = gid AND student_id = sid) THEN
    PERFORM app_error('group_not_found');
  END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd', 'karta', 'click_payme') THEN PERFORM app_error('validation'); END IF;
  INSERT INTO edu_payments (tenant_id, student_id, group_id, month, amount, payment_type, note, user_id, idem_key)
  VALUES (t, sid, gid, date_trunc('month', coalesce((p->>'month')::date, edu_today()))::date, amt, p->>'payment_type',
          coalesce(btrim(p->>'note'), ''), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pid;
  PERFORM audit('edu.payment', 'edu_student', sid, p);
  PERFORM emit('edu.payment', jsonb_build_object('payment_id', pid, 'student_id', sid, 'amount', amt));
  RETURN jsonb_build_object('id', pid, 'balance', edu_balance(sid));
END $$;

CREATE FUNCTION edu_payment_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); sid uuid; c timestamptz;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('education');
  SELECT student_id, cancelled_at INTO sid, c FROM edu_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF sid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE edu_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('edu.payment_cancel', 'edu_student', sid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('id', p_id, 'balance', edu_balance(sid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON edu_groups, edu_students, edu_enrollments, edu_attendance, edu_payments TO app_user;
GRANT SELECT ON edu_groups, edu_students, edu_enrollments, edu_attendance, edu_payments TO app_worker;
GRANT EXECUTE ON FUNCTION edu_today(), edu_charged(uuid, date), edu_balance(uuid), edu_group_save(jsonb), edu_student_save(jsonb),
  edu_enroll(jsonb), edu_unenroll(jsonb), edu_attendance_mark(jsonb), edu_payment_create(jsonb), edu_payment_cancel(uuid) TO app_user;
