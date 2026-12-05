-- 033: Murojaatlar (ERPNext: Issue, Service Level Agreement). CRM moduli ichida.
-- Murojaat: mijoz, mavzu, kanal, muhimlik → javob muddati (SLA: urgent 4 soat, high 24, normal 72, low 168 soat),
-- mas'ul, holat open → in_progress → waiting → resolved → closed (qayta ochish mumkin), izohlar (ichki yoki mijozga javob).
-- Birinchi javob vaqti (first_response_at) — birinchi ochiq izoh yoki "jarayonda"ga o'tganda.

CREATE TABLE hd_tickets (
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  id                uuid NOT NULL DEFAULT uuid_v7(),
  number            int NOT NULL,
  customer_id       uuid,
  customer_name     text NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 160),
  customer_phone    text NOT NULL DEFAULT '' CHECK (customer_phone = '' OR customer_phone ~ '^\+998[0-9]{9}$'),
  subject           text NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  description       text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  channel           text NOT NULL DEFAULT 'telefon' CHECK (channel IN ('telefon','telegram','dokon','instagram','boshqa')),
  priority          text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','waiting','resolved','closed')),
  assignee_id       uuid,
  due_at            timestamptz NOT NULL,
  first_response_at timestamptz,
  resolved_at       timestamptz,
  created_by        uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX hd_tickets_status ON hd_tickets (tenant_id, status, due_at);

CREATE TABLE hd_comments (
  tenant_id  uuid NOT NULL,
  id         uuid NOT NULL DEFAULT uuid_v7(),
  ticket_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  internal   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ticket_id) REFERENCES hd_tickets (tenant_id, id)
);
CREATE INDEX hd_comments_ticket ON hd_comments (tenant_id, ticket_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hd_tickets', 'hd_comments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION hd_sla_hours(p text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p WHEN 'urgent' THEN 4 WHEN 'high' THEN 24 WHEN 'low' THEN 168 ELSE 72 END $$;

-- Murojaat. p: {id?, customer_id?, customer_name, customer_phone?, subject, description?, channel?, priority?, assignee_id?}
-- Muhimlik o'zgarsa, muddat yaratilgan vaqtdan qayta hisoblanadi.
CREATE FUNCTION hd_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'id')::uuid; num int; cid uuid := (p->>'customer_id')::uuid; nm text := btrim(p->>'customer_name'); ph text := coalesce(p->>'customer_phone', '');
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  IF cid IS NOT NULL THEN
    SELECT coalesce(nullif(nm, ''), name), CASE WHEN ph = '' THEN coalesce(phone, '') ELSE ph END INTO nm, ph FROM customers WHERE tenant_id = t AND id = cid;
    IF NOT FOUND THEN PERFORM app_error('customer_not_found'); END IF;
  END IF;
  IF p->>'assignee_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = (p->>'assignee_id')::uuid AND status = 'active') THEN
    PERFORM app_error('user_not_found');
  END IF;
  IF tid IS NULL THEN
    IF coalesce(nm, '') = '' THEN PERFORM app_error('customer_name_required'); END IF;
    PERFORM pg_advisory_xact_lock(hashtext('hd_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM hd_tickets WHERE tenant_id = t;
    INSERT INTO hd_tickets (tenant_id, number, customer_id, customer_name, customer_phone, subject, description, channel, priority, assignee_id, due_at, created_by)
    VALUES (t, num, cid, nm, ph, btrim(p->>'subject'), coalesce(btrim(p->>'description'), ''), coalesce(p->>'channel', 'telefon'),
            coalesce(p->>'priority', 'normal'), (p->>'assignee_id')::uuid, now() + hd_sla_hours(coalesce(p->>'priority', 'normal')) * interval '1 hour', app_user_id())
    RETURNING id INTO tid;
  ELSE
    UPDATE hd_tickets SET customer_id = CASE WHEN p ? 'customer_id' THEN cid ELSE customer_id END,
      customer_name = coalesce(nullif(nm, ''), customer_name), customer_phone = CASE WHEN p ? 'customer_phone' OR cid IS NOT NULL THEN ph ELSE customer_phone END,
      subject = coalesce(btrim(p->>'subject'), subject), description = coalesce(btrim(p->>'description'), description),
      channel = coalesce(p->>'channel', channel), priority = coalesce(p->>'priority', priority),
      due_at = CASE WHEN p ? 'priority' THEN created_at + hd_sla_hours(p->>'priority') * interval '1 hour' ELSE due_at END,
      assignee_id = CASE WHEN p ? 'assignee_id' THEN (p->>'assignee_id')::uuid ELSE assignee_id END
    WHERE tenant_id = t AND id = tid;
    IF NOT FOUND THEN PERFORM app_error('ticket_not_found'); END IF;
  END IF;
  PERFORM audit('hd.save', 'ticket', tid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number, 'due_at', due_at) FROM hd_tickets WHERE tenant_id = t AND id = tid);
END $$;

CREATE FUNCTION hd_status(p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); st text;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  SELECT status INTO st FROM hd_tickets WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('ticket_not_found'); END IF;
  IF p_status NOT IN ('open','in_progress','waiting','resolved','closed') OR (st = 'closed' AND p_status NOT IN ('open')) THEN
    PERFORM app_error('invalid_status', jsonb_build_object('from', st, 'to', p_status));
  END IF;
  UPDATE hd_tickets SET status = p_status,
    first_response_at = CASE WHEN p_status <> 'open' THEN coalesce(first_response_at, now()) ELSE first_response_at END,
    resolved_at = CASE WHEN p_status IN ('resolved', 'closed') THEN coalesce(resolved_at, now()) END
  WHERE tenant_id = t AND id = p_id;
  PERFORM audit('hd.status', 'ticket', p_id, jsonb_build_object('from', st, 'to', p_status));
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- Izoh. p: {ticket_id, body, internal?}. Mijozga javob (internal emas) — birinchi javob vaqtini belgilaydi; yopilganga yozilmaydi.
CREATE FUNCTION hd_comment(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'ticket_id')::uuid; st text; cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  SELECT status INTO st FROM hd_tickets WHERE tenant_id = t AND id = tid FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('ticket_not_found'); END IF;
  IF st = 'closed' THEN PERFORM app_error('ticket_closed'); END IF;
  INSERT INTO hd_comments (tenant_id, ticket_id, user_id, body, internal) VALUES (t, tid, app_user_id(), btrim(p->>'body'), coalesce((p->>'internal')::boolean, false))
  RETURNING id INTO cid;
  IF NOT coalesce((p->>'internal')::boolean, false) THEN
    UPDATE hd_tickets SET first_response_at = coalesce(first_response_at, now()) WHERE tenant_id = t AND id = tid;
  END IF;
  RETURN jsonb_build_object('id', cid);
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON hd_tickets TO app_user;
GRANT SELECT, INSERT ON hd_comments TO app_user;
GRANT SELECT ON hd_tickets, hd_comments TO app_worker;
GRANT EXECUTE ON FUNCTION hd_sla_hours(text), hd_save(jsonb), hd_status(uuid, text), hd_comment(jsonb) TO app_user;
