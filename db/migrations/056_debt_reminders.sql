-- 056: qarz eslatmasi (ERPNext: Dunning / Payment Request). Do'kon egasiga Telegram ro'yxati 003 da bor; bu — mijozning o'ziga:
-- kassir/egasi telefonidan SMS, Telegram yoki WhatsApp orqali tayyor matn (shablon), eslatmalar jurnali (kimga, qachon, qaysi
-- yo'l bilan — takror bezovta qilmaslik uchun) va mijozning qarz holati sahifasi (kirishsiz havola: qarz, nasiya xaridlari,
-- to'lovlar, to'lov uchun karta). Havola tokeni API'da kriptografik tasodifiy yaratiladi, bazada faqat saqlanadi.

CREATE TABLE debt_reminders (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  customer_id uuid NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('sms', 'telegram', 'whatsapp', 'call', 'copy')),
  balance     bigint NOT NULL,
  text        text NOT NULL DEFAULT '' CHECK (length(text) <= 1000),
  user_id     uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX debt_reminders_customer ON debt_reminders (tenant_id, customer_id, created_at DESC);

CREATE TABLE debt_links (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid NOT NULL,
  token       text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{22,64}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  PRIMARY KEY (tenant_id, token),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
CREATE UNIQUE INDEX debt_links_active ON debt_links (tenant_id, customer_id) WHERE revoked_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['debt_reminders', 'debt_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Matnli sozlamalar: debt_template (shablon: {ism} {qarz} {muddat} {dokon} {telefon} {karta} {havola}), pay_card, contact_phone
CREATE FUNCTION update_tenant_texts(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require();
  s jsonb;
  k text;
  v text;
BEGIN
  PERFORM tenant_writable();
  SELECT settings INTO s FROM tenants WHERE id = t FOR UPDATE;
  FOREACH k IN ARRAY ARRAY['debt_template', 'pay_card', 'contact_phone'] LOOP
    IF p ? k THEN
      v := btrim(coalesce(p->>k, ''));
      IF (k = 'debt_template' AND length(v) > 600)
         OR (k = 'pay_card' AND v !~ '^[0-9 ]{0,23}$')
         OR (k = 'contact_phone' AND v <> '' AND v !~ '^\+998[0-9]{9}$') THEN
        PERFORM app_error('invalid_setting', jsonb_build_object('key', k));
      END IF;
      s := CASE WHEN v = '' THEN s - k ELSE jsonb_set(s, ARRAY[k], to_jsonb(v)) END;
    END IF;
  END LOOP;
  UPDATE tenants SET settings = s WHERE id = t;
  PERFORM audit('tenant.texts', 'tenant', t, p);
  RETURN s;
END $$;

-- Eslatma yuborildi (kassir telefonidan). p: {customer_id, channel, text?}
CREATE FUNCTION debt_reminder_log(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  cid uuid := (p->>'customer_id')::uuid;
  bal bigint;
  rid uuid;
BEGIN
  PERFORM tenant_writable();
  IF NOT EXISTS (SELECT 1 FROM customers WHERE tenant_id = t AND id = cid) THEN PERFORM app_error('customer_not_found'); END IF;
  bal := customer_balance(cid);
  IF bal <= 0 THEN PERFORM app_error('no_debt'); END IF;
  INSERT INTO debt_reminders (tenant_id, customer_id, channel, balance, text, user_id)
  VALUES (t, cid, p->>'channel', bal, left(coalesce(p->>'text', ''), 1000), app_user_id())
  RETURNING id INTO rid;
  RETURN jsonb_build_object('id', rid, 'balance', bal);
END $$;

-- Mijozning faol havolasi: bo'lsa o'sha, bo'lmasa p_token bilan yangisi; p_renew — eskisini bekor qilib yangisi
CREATE FUNCTION debt_link_get(p_customer uuid, p_token text, p_renew boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  t   uuid := ctx_require();
  tok text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM customers WHERE tenant_id = t AND id = p_customer) THEN PERFORM app_error('customer_not_found'); END IF;
  IF p_renew THEN
    PERFORM tenant_writable();
    UPDATE debt_links SET revoked_at = now() WHERE tenant_id = t AND customer_id = p_customer AND revoked_at IS NULL;
  END IF;
  SELECT token INTO tok FROM debt_links WHERE tenant_id = t AND customer_id = p_customer AND revoked_at IS NULL;
  IF tok IS NULL THEN
    PERFORM tenant_writable();
    INSERT INTO debt_links (tenant_id, customer_id, token) VALUES (t, p_customer, p_token);
    tok := p_token;
  END IF;
  RETURN tok;
END $$;

-- Ochiq sahifa uchun (kirishsiz, faqat app_system): token → do'kon, mijoz, qarz, oxirgi xaridlar va to'lovlar.
-- Mijozning telefoni, boshqa mijozlar va tovar tannarxi qaytarilmaydi.
CREATE FUNCTION public_debt_statement(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l   record;
  tn  record;
  cn  text;
  deb bigint;
  paid bigint;
  due date;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{22,64}$' THEN RETURN NULL; END IF;
  SELECT tenant_id, customer_id INTO l FROM debt_links WHERE token = p_token AND revoked_at IS NULL;
  IF l.tenant_id IS NULL THEN RETURN NULL; END IF;
  SELECT name, status, settings, timezone INTO tn FROM tenants WHERE id = l.tenant_id;
  IF tn.status = 'blocked' THEN RETURN NULL; END IF;
  SELECT name INTO cn FROM customers WHERE tenant_id = l.tenant_id AND id = l.customer_id;
  SELECT coalesce(sum(total), 0), min(due_date) INTO deb, due FROM nasiya_debits WHERE tenant_id = l.tenant_id AND customer_id = l.customer_id;
  SELECT coalesce(sum(amount), 0) INTO paid FROM payments WHERE tenant_id = l.tenant_id AND customer_id = l.customer_id;
  RETURN jsonb_build_object(
    'shop', tn.name, 'contact_phone', tn.settings->>'contact_phone', 'pay_card', tn.settings->>'pay_card',
    'customer', cn, 'balance', deb - paid, 'due_date', CASE WHEN deb - paid > 0 THEN due END,
    'today', (now() AT TIME ZONE tn.timezone)::date,
    'debits', coalesce((SELECT jsonb_agg(jsonb_build_object('day', (d.created_at AT TIME ZONE tn.timezone)::date, 'amount', d.total,
                          'kind', d.kind, 'due_date', d.due_date) ORDER BY d.created_at DESC)
                        FROM (SELECT * FROM nasiya_debits WHERE tenant_id = l.tenant_id AND customer_id = l.customer_id
                              ORDER BY created_at DESC LIMIT 30) d), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('day', (x.created_at AT TIME ZONE tn.timezone)::date, 'amount', x.amount)
                          ORDER BY x.created_at DESC)
                          FROM (SELECT * FROM payments WHERE tenant_id = l.tenant_id AND customer_id = l.customer_id
                                ORDER BY created_at DESC LIMIT 30) x), '[]'::jsonb));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT ON debt_reminders TO app_user;
GRANT SELECT, INSERT, UPDATE ON debt_links TO app_user;
GRANT EXECUTE ON FUNCTION update_tenant_texts(jsonb), debt_reminder_log(jsonb), debt_link_get(uuid, text, boolean) TO app_user;
GRANT EXECUTE ON FUNCTION public_debt_statement(text) TO app_system;
