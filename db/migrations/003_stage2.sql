-- 003_stage2.sql — 2-bosqich: sozlamalar, tovarni tahrirlash va qoldiq tuzatish,
-- yetkazib beruvchilar va bizning qarzlar, foydalanuvchilar va qurilmalar, Telegram.
-- Qoida: mavjud migratsiyalar o'zgarmaydi; funksiyalar kerak bo'lsa CREATE OR REPLACE bilan yangilanadi.

-- ---------------------------------------------------------------- sozlamalar

ALTER TABLE tenants ADD COLUMN settings jsonb NOT NULL DEFAULT
  '{"nasiya_days": 7, "payable_days": 7, "report_hour": 21, "reminder_hour": 9}'::jsonb;

CREATE FUNCTION tenant_setting_int(p_key text, p_default int) RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT (settings->>p_key)::int FROM tenants WHERE id = app_tenant()), p_default);
$$;

-- p: {name?, timezone?, nasiya_days?, payable_days?, report_hour?, reminder_hour?}
CREATE FUNCTION update_tenant_settings(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  s   jsonb;
  k   text;
  v   int;
BEGIN
  PERFORM tenant_writable();
  SELECT settings INTO s FROM tenants WHERE id = t FOR UPDATE;
  FOREACH k IN ARRAY ARRAY['nasiya_days','payable_days','report_hour','reminder_hour'] LOOP
    IF p ? k THEN
      v := (p->>k)::int;
      IF (k LIKE '%_days' AND (v < 0 OR v > 365)) OR (k LIKE '%_hour' AND (v < 0 OR v > 23)) THEN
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

-- ---------------------------------------------------------------- tovarni tahrirlash

-- p: {id, name?, category?, unit?, buy_price?, sell_price?, min_stock?, archived?}
-- Qoldiq bu yerda o'zgarmaydi — faqat adjust_stock orqali (sabab bilan).
CREATE FUNCTION update_product(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  pid uuid := (p->>'id')::uuid;
  old record;
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO old FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  UPDATE products SET
    name       = coalesce(nullif(btrim(p->>'name'), ''), name),
    category   = coalesce(p->>'category', category),
    unit       = coalesce(p->>'unit', unit),
    buy_price  = coalesce((p->>'buy_price')::bigint, buy_price),
    sell_price = coalesce((p->>'sell_price')::bigint, sell_price),
    min_stock  = coalesce((p->>'min_stock')::numeric, min_stock),
    archived   = coalesce((p->>'archived')::boolean, archived),
    updated_at = now()
  WHERE tenant_id = t AND id = pid;
  PERFORM audit('product.update', 'product', pid, jsonb_build_object(
    'old', jsonb_build_object('name', old.name, 'sell_price', old.sell_price, 'buy_price', old.buy_price,
                              'min_stock', old.min_stock, 'archived', old.archived),
    'new', p - 'id'));
  PERFORM emit('product.changed', jsonb_build_object('product_id', pid));
  RETURN jsonb_build_object('id', pid);
END $$;

CREATE FUNCTION add_barcode(p_product uuid, p_code text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  IF NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = p_product) THEN
    PERFORM app_error('product_not_found');
  END IF;
  BEGIN
    INSERT INTO barcodes (tenant_id, code, product_id) VALUES (t, p_code, p_product);
  EXCEPTION WHEN unique_violation THEN
    PERFORM app_error('barcode_taken', jsonb_build_object('barcode', p_code));
  END;
  PERFORM audit('product.barcode_add', 'product', p_product, jsonb_build_object('barcode', p_code));
  PERFORM emit('product.changed', jsonb_build_object('product_id', p_product));
END $$;

CREATE FUNCTION remove_barcode(p_product uuid, p_code text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require();
BEGIN
  PERFORM tenant_writable();
  DELETE FROM barcodes WHERE tenant_id = t AND product_id = p_product AND code = p_code;
  IF NOT FOUND THEN PERFORM app_error('barcode_not_found'); END IF;
  PERFORM audit('product.barcode_remove', 'product', p_product, jsonb_build_object('barcode', p_code));
  PERFORM emit('product.changed', jsonb_build_object('product_id', p_product));
END $$;

-- Inventarizatsiya: haqiqiy qoldiqni kiritish. p: {product_id, actual_stock, reason}
CREATE FUNCTION adjust_stock(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t      uuid := ctx_require();
  pid    uuid := (p->>'product_id')::uuid;
  actual numeric := (p->>'actual_stock')::numeric;
  cur    numeric;
  d      numeric;
BEGIN
  PERFORM tenant_writable();
  IF coalesce(btrim(p->>'reason'), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  IF actual IS NULL OR actual < 0 OR actual > 100000000 THEN PERFORM app_error('invalid_qty'); END IF;
  SELECT stock INTO cur FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  d := actual - cur;
  IF d <> 0 THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, user_id) VALUES (t, pid, 'tuzatish', d, app_user_id());
    UPDATE products SET stock = actual, updated_at = now() WHERE tenant_id = t AND id = pid;
    PERFORM audit('stock.adjust', 'product', pid,
      jsonb_build_object('from', cur, 'to', actual, 'delta', d, 'reason', btrim(p->>'reason')));
    PERFORM emit('product.changed', jsonb_build_object('product_id', pid));
  END IF;
  RETURN jsonb_build_object('product_id', pid, 'stock', actual, 'delta', d);
END $$;

-- ---------------------------------------------------------------- yetkazib beruvchilar va bizning qarzlar

CREATE TABLE suppliers (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone      text CHECK (phone IS NULL OR phone ~ '^\+998[0-9]{9}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX suppliers_name ON suppliers (tenant_id, lower(name));

ALTER TABLE purchases ADD COLUMN supplier_id uuid;
ALTER TABLE purchases ADD FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id);
ALTER TABLE purchases ADD CONSTRAINT purchases_nasiya_supplier
  CHECK (payment_type <> 'nasiya' OR supplier_id IS NOT NULL) NOT VALID;
CREATE INDEX purchases_supplier ON purchases (tenant_id, supplier_id) WHERE supplier_id IS NOT NULL;

CREATE TABLE supplier_payments (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_id     uuid NOT NULL,
  supplier_id uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('naqd','karta','click_payme')),
  note        text NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id)
);
CREATE INDEX supplier_payments_supplier ON supplier_payments (tenant_id, supplier_id);

CREATE FUNCTION supplier_balance(p_supplier uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(total) FROM purchases
                   WHERE tenant_id = app_tenant() AND supplier_id = p_supplier AND payment_type = 'nasiya'), 0)
       - coalesce((SELECT sum(amount) FROM supplier_payments
                   WHERE tenant_id = app_tenant() AND supplier_id = p_supplier), 0);
$$;

-- {id} yoki {name, phone?}: nom bo'yicha topadi yoki yaratadi.
CREATE FUNCTION resolve_supplier(s jsonb) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE sid uuid; nm text; ph text;
BEGIN
  IF s IS NULL OR s = 'null'::jsonb THEN RETURN NULL; END IF;
  IF s ? 'id' THEN
    SELECT id INTO sid FROM suppliers WHERE tenant_id = app_tenant() AND id = (s->>'id')::uuid;
    IF sid IS NULL THEN PERFORM app_error('supplier_not_found'); END IF;
    RETURN sid;
  END IF;
  nm := btrim(s->>'name');
  ph := nullif(btrim(s->>'phone'), '');
  IF nm IS NULL OR nm = '' THEN RETURN NULL; END IF;
  INSERT INTO suppliers (tenant_id, name, phone) VALUES (app_tenant(), nm, ph)
  ON CONFLICT (tenant_id, lower(name)) DO UPDATE SET phone = coalesce(EXCLUDED.phone, suppliers.phone)
  RETURNING id INTO sid;
  RETURN sid;
END $$;

-- p: {idempotency_key?, supplier_id, amount, method, note?}
CREATE FUNCTION add_supplier_payment(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  k    text := p->>'idempotency_key';
  prev jsonb;
  sid  uuid := (p->>'supplier_id')::uuid;
  amt  bigint := (p->>'amount')::bigint;
  bal  bigint;
  pay  uuid := uuid_v7();
  res  jsonb;
BEGIN
  PERFORM tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  PERFORM 1 FROM suppliers WHERE tenant_id = t AND id = sid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('supplier_not_found'); END IF;
  bal := supplier_balance(sid);
  IF amt > bal THEN PERFORM app_error('overpayment', jsonb_build_object('balance', bal)); END IF;
  INSERT INTO supplier_payments (tenant_id, id, user_id, supplier_id, amount, method, note)
  VALUES (t, pay, app_user_id(), sid, amt, p->>'method', coalesce(p->>'note', ''));
  res := jsonb_build_object('id', pay, 'balance', bal - amt);
  PERFORM audit('supplier_payment.create', 'supplier_payment', pay, jsonb_build_object('supplier_id', sid, 'amount', amt));
  PERFORM emit('supplier_payment.created', jsonb_build_object('payment_id', pay, 'supplier_id', sid, 'amount', amt));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- foydalanuvchilar va qurilmalar

-- Chaqiruvchining roli (ruxsatlar API'da tekshiriladi; bu — ikkinchi himoya qatlami).
CREATE FUNCTION caller_role() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT role FROM users WHERE tenant_id = app_tenant() AND id = app_user_id() $$;

-- Kamida bitta faol egasi qolishi shart.
CREATE FUNCTION assert_owner_remains() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = app_tenant() AND role = 'owner' AND status = 'active') THEN
    PERFORM app_error('last_owner');
  END IF;
END $$;

-- p: {name, phone, role, pin_hash}. Egasini faqat egasi qo'sha oladi.
CREATE FUNCTION create_user(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); uid uuid := uuid_v7();
BEGIN
  PERFORM tenant_writable();
  IF p->>'role' = 'owner' AND caller_role() <> 'owner' THEN PERFORM app_error('forbidden_role'); END IF;
  BEGIN
    INSERT INTO users (tenant_id, id, name, phone, role, pin_hash)
    VALUES (t, uid, btrim(p->>'name'), p->>'phone', p->>'role', p->>'pin_hash');
  EXCEPTION WHEN unique_violation THEN
    PERFORM app_error('phone_taken');
  END;
  PERFORM audit('user.create', 'user', uid, jsonb_build_object('role', p->>'role', 'name', p->>'name'));
  RETURN jsonb_build_object('id', uid);
END $$;

-- p: {id, name?, role?, status?, pin_hash?, extra_perms?}
-- Rol, holat yoki PIN o'zgarsa — foydalanuvchining barcha sessiyalari yopiladi.
CREATE FUNCTION update_user(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  uid uuid := (p->>'id')::uuid;
  old record;
  me  text := caller_role();
BEGIN
  PERFORM tenant_writable();
  SELECT * INTO old FROM users WHERE tenant_id = t AND id = uid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('user_not_found'); END IF;
  IF me <> 'owner' AND (old.role = 'owner' OR p->>'role' = 'owner') THEN PERFORM app_error('forbidden_role'); END IF;
  UPDATE users SET
    name        = coalesce(nullif(btrim(p->>'name'), ''), name),
    role        = coalesce(p->>'role', role),
    status      = coalesce(p->>'status', status),
    pin_hash    = coalesce(p->>'pin_hash', pin_hash),
    failed_pin  = CASE WHEN p ? 'pin_hash' THEN 0 ELSE failed_pin END,
    locked_until = CASE WHEN p ? 'pin_hash' THEN NULL ELSE locked_until END,
    extra_perms = coalesce(ARRAY(SELECT jsonb_array_elements_text(p->'extra_perms')), extra_perms)
  WHERE tenant_id = t AND id = uid;
  PERFORM assert_owner_remains();
  IF p ?| ARRAY['role','status','pin_hash','extra_perms'] THEN
    UPDATE sessions SET revoked_at = now() WHERE tenant_id = t AND user_id = uid AND revoked_at IS NULL;
  END IF;
  PERFORM audit('user.update', 'user', uid, (p - 'pin_hash') || jsonb_build_object('pin_changed', p ? 'pin_hash'));
  RETURN jsonb_build_object('id', uid);
END $$;

ALTER TABLE devices ADD COLUMN approved_by uuid;
ALTER TABLE devices ADD COLUMN approved_at timestamptz;

-- Kirishda chaqiriladi: qurilma ro'yxatga olinadi. Egasining qurilmasi darhol tasdiqlanadi,
-- boshqalarniki — egasi tasdiqlaguncha kutadi (TZ 6.2). Qaytaradi: tasdiqlanganmi.
CREATE FUNCTION register_device(p_device uuid, p_name text) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); ok boolean; is_owner boolean := caller_role() = 'owner';
BEGIN
  SELECT approved INTO ok FROM devices WHERE tenant_id = t AND id = p_device AND user_id = app_user_id();
  IF FOUND THEN
    UPDATE devices SET last_seen_at = now() WHERE tenant_id = t AND id = p_device;
    RETURN ok;
  END IF;
  IF EXISTS (SELECT 1 FROM devices WHERE tenant_id = t AND id = p_device) THEN
    PERFORM app_error('device_conflict');   -- boshqa foydalanuvchining qurilma ID'si
  END IF;
  INSERT INTO devices (tenant_id, id, user_id, name, approved, approved_by, approved_at, last_seen_at)
  VALUES (t, p_device, app_user_id(), left(coalesce(p_name, ''), 80), is_owner,
          CASE WHEN is_owner THEN app_user_id() END, CASE WHEN is_owner THEN now() END, now());
  PERFORM audit('device.register', 'device', p_device, jsonb_build_object('approved', is_owner));
  IF NOT is_owner THEN
    PERFORM emit('device.pending', jsonb_build_object('device_id', p_device, 'user_id', app_user_id()));
  END IF;
  RETURN is_owner;
END $$;

-- Egasi/boshqaruvchi: tasdiqlash yoki rad etish (rad etilsa — sessiyalar yopiladi).
CREATE FUNCTION decide_device(p_device uuid, p_approve boolean) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); d record;
BEGIN
  SELECT * INTO d FROM devices WHERE tenant_id = t AND id = p_device FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('device_not_found'); END IF;
  UPDATE devices SET approved = p_approve, approved_by = app_user_id(), approved_at = now()
  WHERE tenant_id = t AND id = p_device;
  IF NOT p_approve THEN
    UPDATE sessions SET revoked_at = now() WHERE tenant_id = t AND device_id = p_device AND revoked_at IS NULL;
  END IF;
  PERFORM audit(CASE WHEN p_approve THEN 'device.approve' ELSE 'device.reject' END, 'device', p_device,
                jsonb_build_object('user_id', d.user_id));
END $$;

-- ---------------------------------------------------------------- Telegram

CREATE TABLE telegram_chats (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  chat_id    bigint NOT NULL UNIQUE,         -- bitta chat — bitta do'kon
  user_id    uuid NOT NULL,                  -- bog'lagan foydalanuvchi (buyruqlar shu nomidan)
  title      text NOT NULL DEFAULT '',
  notify     jsonb NOT NULL DEFAULT '{"report": true, "debts": true, "low_stock": true}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, chat_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

CREATE TABLE telegram_link_codes (
  code       text PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  user_id    uuid NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Bir mijozga bir kunda bir xil xabar ikki marta ketmasligi uchun (worker idempotentligi).
CREATE TABLE telegram_sends (
  tenant_id uuid NOT NULL,
  kind      text NOT NULL,
  day       date NOT NULL,
  sent_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, day)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','supplier_payments','telegram_chats','telegram_link_codes','telegram_sends']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Egasi: 6 xonali kod, 10 daqiqa. Eski kodlari o'chiriladi.
CREATE FUNCTION telegram_link_code() RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c text; i int := 0;
BEGIN
  DELETE FROM telegram_link_codes WHERE tenant_id = t AND user_id = app_user_id();
  LOOP
    c := lpad((floor(random() * 1000000))::int::text, 6, '0');
    BEGIN
      INSERT INTO telegram_link_codes (code, tenant_id, user_id, expires_at)
      VALUES (c, t, app_user_id(), now() + interval '10 minutes');
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      i := i + 1;
      IF i > 20 THEN PERFORM app_error('try_again'); END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('code', c, 'expires_in', 600);
END $$;

-- Webhook: kod bilan chatni bog'lash. Tenant hali noma'lum — SECURITY DEFINER.
CREATE FUNCTION telegram_link(p_code text, p_chat bigint, p_title text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record; tname text;
BEGIN
  DELETE FROM telegram_link_codes WHERE code = p_code AND expires_at > now() RETURNING * INTO r;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;
  INSERT INTO telegram_chats (tenant_id, chat_id, user_id, title)
  VALUES (r.tenant_id, p_chat, r.user_id, left(coalesce(p_title, ''), 120))
  ON CONFLICT (chat_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, user_id = EXCLUDED.user_id,
                                      title = EXCLUDED.title, created_at = now();
  INSERT INTO audit_log (tenant_id, user_id, action, entity, data)
  VALUES (r.tenant_id, r.user_id, 'telegram.link', 'telegram', jsonb_build_object('chat_id', p_chat));
  SELECT name INTO tname FROM tenants WHERE id = r.tenant_id;
  RETURN jsonb_build_object('ok', true, 'tenant_id', r.tenant_id, 'user_id', r.user_id, 'tenant_name', tname);
END $$;

-- Webhook: buyruq kelgan chat qaysi do'kon va foydalanuvchiga tegishli.
CREATE FUNCTION telegram_chat_owner(p_chat bigint)
RETURNS TABLE (tenant_id uuid, user_id uuid, role text, status text, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.tenant_id, c.user_id, u.role, u.status, t.status
  FROM telegram_chats c
  JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
  JOIN tenants t ON t.id = c.tenant_id
  WHERE c.chat_id = p_chat;
$$;

CREATE FUNCTION telegram_unlink(p_chat bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM telegram_chats WHERE chat_id = p_chat;
$$;

-- ---------------------------------------------------------------- worker uchun hisobot ma'lumotlari
-- Worker BYPASSRLS bilan ishlaydi, shuning uchun har funksiya tenant'ni aniq parametr bilan oladi.

-- Vaqti kelgan mijozlar: mahalliy soat >= sozlamadagi soat va bugun hali yuborilmagan.
CREATE FUNCTION telegram_due(p_kind text) RETURNS TABLE (tenant_id uuid, day date, chat_ids bigint[])
LANGUAGE sql STABLE AS $$
  SELECT t.id, (now() AT TIME ZONE t.timezone)::date,
         array_agg(c.chat_id)
  FROM tenants t
  JOIN telegram_chats c ON c.tenant_id = t.id
  WHERE t.status <> 'blocked'
    AND coalesce((c.notify->>(CASE p_kind WHEN 'report' THEN 'report' WHEN 'debts' THEN 'debts' ELSE 'low_stock' END))::boolean, true)
    AND extract(hour FROM now() AT TIME ZONE t.timezone) >=
        (t.settings->>(CASE p_kind WHEN 'report' THEN 'report_hour' ELSE 'reminder_hour' END))::int
    AND NOT EXISTS (SELECT 1 FROM telegram_sends s
                    WHERE s.tenant_id = t.id AND s.kind = p_kind AND s.day = (now() AT TIME ZONE t.timezone)::date)
  GROUP BY t.id, t.timezone;
$$;

-- Yuborildi deb belgilash. true — birinchi marta (yuborish kerak), false — allaqachon bor.
CREATE FUNCTION telegram_mark_sent(p_tenant uuid, p_kind text, p_day date) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO telegram_sends (tenant_id, kind, day) VALUES (p_tenant, p_kind, p_day) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

CREATE FUNCTION report_day(p_tenant uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE tz text; tname text; d0 timestamptz; d1 timestamptz; r jsonb;
BEGIN
  SELECT timezone, name INTO tz, tname FROM tenants WHERE id = p_tenant;
  d0 := p_day::timestamp AT TIME ZONE tz;
  d1 := (p_day + 1)::timestamp AT TIME ZONE tz;
  SELECT jsonb_build_object(
    'tenant_name', tname, 'day', p_day,
    'revenue', coalesce(sum(total), 0), 'profit', coalesce(sum(profit), 0), 'sales_count', count(*))
  INTO r
  FROM sales WHERE tenant_id = p_tenant AND status = 'done' AND created_at >= d0 AND created_at < d1;
  r := r || jsonb_build_object(
    'by_payment', coalesce((SELECT jsonb_object_agg(payment_type, s) FROM (
        SELECT payment_type, sum(total) s FROM sales
        WHERE tenant_id = p_tenant AND status = 'done' AND created_at >= d0 AND created_at < d1
        GROUP BY payment_type) z), '{}'::jsonb),
    'top', coalesce((SELECT jsonb_agg(z) FROM (
        SELECT p.name, sum(i.qty) AS qty, sum(i.amount) AS amount
        FROM sale_items i
        JOIN sales s ON s.tenant_id = i.tenant_id AND s.id = i.sale_id
        JOIN products p ON p.tenant_id = i.tenant_id AND p.id = i.product_id
        WHERE i.tenant_id = p_tenant AND s.status = 'done' AND s.created_at >= d0 AND s.created_at < d1
        GROUP BY p.name ORDER BY sum(i.amount) DESC LIMIT 5) z), '[]'::jsonb));
  RETURN r;
END $$;

-- Muddati o'tgan yoki 2 kun ichida tugaydigan mijoz qarzlari.
CREATE FUNCTION debts_due(p_tenant uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH n AS (
    SELECT customer_id, sum(total) AS total, min(due_date) AS due_date
    FROM sales WHERE tenant_id = p_tenant AND payment_type = 'nasiya' AND status = 'done'
    GROUP BY customer_id
  ), p AS (
    SELECT customer_id, sum(amount) AS paid FROM payments WHERE tenant_id = p_tenant GROUP BY customer_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'name', c.name, 'phone', c.phone, 'balance', n.total - coalesce(p.paid, 0),
           'days_left', n.due_date - p_today) ORDER BY n.due_date), '[]'::jsonb)
  FROM n JOIN customers c ON c.tenant_id = p_tenant AND c.id = n.customer_id
  LEFT JOIN p ON p.customer_id = n.customer_id
  WHERE n.total - coalesce(p.paid, 0) > 0 AND n.due_date <= p_today + 2;
$$;

CREATE FUNCTION low_stock_list(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'stock', stock, 'min_stock', min_stock, 'unit', unit)
                  ORDER BY stock / nullif(min_stock, 0)), '[]'::jsonb)
  FROM (SELECT * FROM products
        WHERE tenant_id = p_tenant AND NOT archived AND min_stock > 0 AND stock <= min_stock
        LIMIT 50) z;
$$;

-- ---------------------------------------------------------------- yangilangan funksiyalar
-- create_sale: nasiya muddati sozlamadan (nasiya_days).
CREATE OR REPLACE FUNCTION create_sale(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t     uuid := ctx_require();
  tz    text;
  k     text := p->>'idempotency_key';
  prev  jsonb;
  pay   text := p->>'payment_type';
  n     int;
  cust  uuid;
  due   date;
  off   timestamptz;
  sid   uuid := uuid_v7();
  tot   bigint := 0;
  cst   bigint := 0;
  line  int := 0;
  r     record;
  bad   jsonb;
  res   jsonb;
  req   jsonb;
BEGIN
  tz := tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;

  IF pay IS NULL OR pay NOT IN ('naqd','karta','click_payme','nasiya') THEN
    PERFORM app_error('invalid_payment_type');
  END IF;
  IF jsonb_typeof(p->'items') <> 'array' THEN PERFORM app_error('items_required'); END IF;
  n := jsonb_array_length(p->'items');
  IF n = 0 OR n > 200 THEN PERFORM app_error('items_count', jsonb_build_object('max', 200)); END IF;

  -- So'rovdagi qatorlar (bir xil tovar bir necha marta kelsa — qo'shiladi).
  -- Vaqtinchalik jadval o'rniga jsonb: katta yuklamada katalog shishmaydi.
  SELECT jsonb_agg(jsonb_build_object('pid', pid, 'q', q, 'ord', ord)) INTO req
  FROM (SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q, min(o)::int AS ord
        FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o)
        GROUP BY 1) g;

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int)
             WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 1000000) THEN
    PERFORM app_error('invalid_qty');
  END IF;

  -- Qulf: tovar qatorlari ID tartibida (deadlock bo'lmasligi uchun).
  PERFORM 1 FROM products
  WHERE tenant_id = t AND id IN (SELECT pid FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int))
  ORDER BY id FOR UPDATE;

  SELECT jsonb_agg(_req.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.id IS NULL OR pr.archived;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT jsonb_agg(jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', _req.q))
  INTO bad
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
  WHERE pr.stock < _req.q;
  IF bad IS NOT NULL THEN PERFORM app_error('insufficient_stock', jsonb_build_object('items', bad)); END IF;

  SELECT coalesce(sum(round(_req.q * pr.sell_price)), 0)::bigint,
         coalesce(sum(round(_req.q * pr.buy_price)), 0)::bigint
  INTO tot, cst
  FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid;

  cust := resolve_customer(p->'customer');
  IF pay = 'nasiya' THEN
    IF cust IS NULL THEN PERFORM app_error('customer_required'); END IF;
    due := coalesce((p->>'due_date')::date, local_day(now(), tz) + tenant_setting_int('nasiya_days', 7));
  END IF;

  off := (p->>'offline_created_at')::timestamptz;
  IF off IS NOT NULL AND (off > now() + interval '5 minutes' OR off < now() - interval '7 days') THEN
    off := NULL;
  END IF;

  INSERT INTO sales (tenant_id, id, offline_created_at, cashier_id, payment_type, customer_id,
                     due_date, total, cost, profit)
  VALUES (t, sid, off, app_user_id(), pay, cust, due, tot, cst, tot - cst);

  FOR r IN
    SELECT _req.pid, _req.q, pr.sell_price, pr.buy_price
    FROM jsonb_to_recordset(req) AS _req(pid uuid, q numeric, ord int) JOIN products pr ON pr.tenant_id = t AND pr.id = _req.pid
    ORDER BY _req.ord
  LOOP
    line := line + 1;
    INSERT INTO sale_items (tenant_id, sale_id, line_no, product_id, qty, price, amount, cost)
    VALUES (t, sid, line, r.pid, r.q, r.sell_price,
            round(r.q * r.sell_price)::bigint, round(r.q * r.buy_price)::bigint);
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.pid, 'sotuv', -r.q, sid, app_user_id());
    UPDATE products SET stock = stock - r.q, updated_at = now()
    WHERE tenant_id = t AND id = r.pid;
  END LOOP;

  res := jsonb_build_object(
    'id', sid, 'total', tot, 'profit', tot - cst, 'payment_type', pay,
    'customer_id', cust, 'due_date', due, 'created_at', now());

  PERFORM audit('sale.create', 'sale', sid,
    jsonb_build_object('total', tot, 'payment_type', pay, 'lines', line, 'customer_id', cust));
  PERFORM emit('sale.created', jsonb_build_object(
    'sale_id', sid, 'day', local_day(now(), tz), 'total', tot, 'profit', tot - cst, 'payment_type', pay));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- create_purchase: yetkazib beruvchi jadvali, nasiya uchun majburiy, muddat sozlamadan.
CREATE OR REPLACE FUNCTION create_purchase(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t    uuid := ctx_require();
  k    text := p->>'idempotency_key';
  prev jsonb;
  pay  text := p->>'payment_type';
  pur  uuid := uuid_v7();
  tot  bigint := 0;
  line int := 0;
  r    record;
  bad  jsonb;
  res  jsonb;
  req  jsonb;
  sup  uuid;
  due  date;
BEGIN
  PERFORM tenant_writable();
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF pay IS NULL OR pay NOT IN ('naqd','karta','click_payme','nasiya') THEN
    PERFORM app_error('invalid_payment_type');
  END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 500 THEN
    PERFORM app_error('items_required');
  END IF;

  SELECT jsonb_agg(jsonb_build_object('pid', e->>'product_id', 'q', e->>'qty', 'price', e->>'buy_price', 'ord', o))
  INTO req
  FROM jsonb_array_elements(p->'items') WITH ORDINALITY AS x(e, o);

  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int) WHERE pid IS NULL OR q IS NULL OR q <= 0 OR q > 10000000 OR price IS NULL OR price < 0) THEN
    PERFORM app_error('invalid_item');
  END IF;

  PERFORM 1 FROM products WHERE tenant_id = t AND id IN (SELECT pid FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int)) ORDER BY id FOR UPDATE;

  SELECT jsonb_agg(_preq.pid) INTO bad
  FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int) LEFT JOIN products pr ON pr.tenant_id = t AND pr.id = _preq.pid
  WHERE pr.id IS NULL;
  IF bad IS NOT NULL THEN PERFORM app_error('product_not_found', jsonb_build_object('product_ids', bad)); END IF;

  SELECT coalesce(sum(round(q * price)), 0)::bigint INTO tot FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int);

  -- Yetkazib beruvchi: {supplier_id} yoki {supplier: "nom"} (eski format ham ishlaydi).
  sup := resolve_supplier(CASE
           WHEN p ? 'supplier_id' THEN jsonb_build_object('id', p->>'supplier_id')
           WHEN nullif(btrim(p->>'supplier'), '') IS NOT NULL
             THEN jsonb_build_object('name', p->>'supplier', 'phone', p->>'supplier_phone')
         END);
  IF pay = 'nasiya' THEN
    IF sup IS NULL THEN PERFORM app_error('supplier_required'); END IF;
    due := coalesce((p->>'due_date')::date,
                    local_day(now(), (SELECT timezone FROM tenants WHERE id = t)) + tenant_setting_int('payable_days', 7));
  END IF;

  INSERT INTO purchases (tenant_id, id, user_id, supplier, supplier_id, payment_type, due_date, total)
  VALUES (t, pur, app_user_id(),
          coalesce((SELECT name FROM suppliers WHERE tenant_id = t AND id = sup), btrim(p->>'supplier'), ''),
          sup, pay, due, tot);

  FOR r IN SELECT * FROM jsonb_to_recordset(req) AS _preq(pid uuid, q numeric, price bigint, ord int) ORDER BY ord LOOP
    line := line + 1;
    INSERT INTO purchase_items (tenant_id, purchase_id, line_no, product_id, qty, buy_price, amount)
    VALUES (t, pur, line, r.pid, r.q, r.price, round(r.q * r.price)::bigint);
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id)
    VALUES (t, r.pid, 'kirim', r.q, pur, app_user_id());
    UPDATE products SET stock = stock + r.q, buy_price = r.price, updated_at = now()
    WHERE tenant_id = t AND id = r.pid;
  END LOOP;

  res := jsonb_build_object('id', pur, 'total', tot, 'lines', line);
  PERFORM audit('purchase.create', 'purchase', pur, jsonb_build_object('total', tot, 'supplier_id', sup));
  PERFORM emit('purchase.created', jsonb_build_object('purchase_id', pur, 'total', tot));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- huquqlar

GRANT UPDATE (settings) ON tenants TO app_user;
GRANT SELECT, INSERT, UPDATE ON suppliers TO app_user;
GRANT SELECT, INSERT ON supplier_payments TO app_user;
GRANT SELECT, INSERT, DELETE ON telegram_link_codes TO app_user;
GRANT SELECT, UPDATE (notify) ON telegram_chats TO app_user;
GRANT SELECT ON telegram_sends TO app_user;

GRANT SELECT ON telegram_chats, products, sale_items, customers, payments, users TO app_worker;
GRANT SELECT, INSERT, DELETE ON telegram_sends TO app_worker;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION uuid_v7(), app_tenant(), app_user_id(), app_error(text, jsonb),
  local_day(timestamptz, text) TO app_user, app_worker;
GRANT EXECUTE ON FUNCTION tenant_setting_int(text, int), update_tenant_settings(jsonb),
  update_product(jsonb), add_barcode(uuid, text), remove_barcode(uuid, text), adjust_stock(jsonb),
  supplier_balance(uuid), resolve_supplier(jsonb), add_supplier_payment(jsonb), create_purchase(jsonb), create_sale(jsonb),
  caller_role(), assert_owner_remains(), create_user(jsonb), update_user(jsonb),
  register_device(uuid, text), decide_device(uuid, boolean),
  telegram_link_code(), telegram_link(text, bigint, text), telegram_chat_owner(bigint), telegram_unlink(bigint)
  TO app_user;
-- Telegram buyruqlari (/bugun, /qarzlar, /qoldiq) API'da app_user bilan chaqiriladi: RLS boshqa
-- mijoz ma'lumotini baribir yashiradi, shuning uchun tenant parametri xavfsiz.
GRANT EXECUTE ON FUNCTION report_day(uuid, date), debts_due(uuid, date), low_stock_list(uuid) TO app_user;
GRANT EXECUTE ON FUNCTION telegram_due(text), telegram_mark_sent(uuid, text, date), report_day(uuid, date),
  debts_due(uuid, date), low_stock_list(uuid), refresh_daily_stats(uuid, date) TO app_worker;
