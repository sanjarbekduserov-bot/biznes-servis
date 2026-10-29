-- 3-bosqich: CRM moduli (TZ 2.0, 2.1): kontaktlar, buyurtmalar (Kanban bosqichlari),
-- to'lovlar, muloqot va vazifalar ("Bugungi ishlar"). Hamma jadvalda tenant_id + majburiy RLS.

CREATE TABLE crm_contacts (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone      text CHECK (phone ~ '^\+998[0-9]{9}$'),
  company    text NOT NULL DEFAULT '' CHECK (length(company) <= 120),
  source     text NOT NULL DEFAULT '' CHECK (length(source) <= 60),   -- OLX, Instagram, tanish...
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  owner_id   uuid,                                                      -- mas'ul menejer
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX crm_contacts_phone ON crm_contacts (tenant_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX crm_contacts_name ON crm_contacts (tenant_id, lower(name));

-- Bosqichlar: new → contacted → proposal → won / lost
CREATE TABLE crm_orders (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuid_v7(),
  contact_id  uuid NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  amount      bigint NOT NULL DEFAULT 0 CHECK (amount >= 0),
  stage       text NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','proposal','won','lost')),
  assignee_id uuid,
  due_date    date,
  lost_reason text NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 300),
  version     int NOT NULL DEFAULT 1,       -- ikki menejer bir vaqtda surganda ziddiyatni aniqlash
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES crm_contacts (tenant_id, id)
);
CREATE INDEX crm_orders_stage ON crm_orders (tenant_id, stage, updated_at DESC);
CREATE INDEX crm_orders_contact ON crm_orders (tenant_id, contact_id);

CREATE TABLE crm_payments (
  tenant_id  uuid NOT NULL,
  id         uuid NOT NULL DEFAULT uuid_v7(),
  order_id   uuid NOT NULL,
  amount     bigint NOT NULL CHECK (amount > 0),
  method     text NOT NULL DEFAULT 'naqd' CHECK (method IN ('naqd','karta','click_payme')),
  user_id    uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES crm_orders (tenant_id, id)
);
CREATE INDEX crm_payments_order ON crm_payments (tenant_id, order_id);

-- Muloqot (qo'ng'iroq, uchrashuv, izoh) va vazifalar (due_at bilan)
CREATE TABLE crm_activities (
  tenant_id  uuid NOT NULL,
  id         uuid NOT NULL DEFAULT uuid_v7(),
  contact_id uuid NOT NULL,
  order_id   uuid,
  kind       text NOT NULL CHECK (kind IN ('call','meeting','note','task')),
  text       text NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  due_at     timestamptz,
  done_at    timestamptz,
  user_id    uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES crm_contacts (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES crm_orders (tenant_id, id)
);
CREATE INDEX crm_activities_contact ON crm_activities (tenant_id, contact_id, created_at DESC);
CREATE INDEX crm_activities_due ON crm_activities (tenant_id, due_at) WHERE done_at IS NULL AND due_at IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_contacts','crm_orders','crm_payments','crm_activities'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- kontaktlar

-- p: {id?, name, phone?, company?, source?, note?, owner_id?}. id bo'lsa — tahrir; telefon band bo'lsa — rad.
CREATE FUNCTION crm_save_contact(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); cid uuid := coalesce((p->>'id')::uuid, uuid_v7()); is_new boolean := NOT (p ? 'id');
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  BEGIN
    IF is_new THEN
      INSERT INTO crm_contacts (tenant_id, id, name, phone, company, source, note, owner_id)
      VALUES (t, cid, btrim(p->>'name'), nullif(btrim(p->>'phone'), ''), coalesce(btrim(p->>'company'), ''),
              coalesce(btrim(p->>'source'), ''), coalesce(p->>'note', ''), coalesce((p->>'owner_id')::uuid, app_user_id()));
    ELSE
      UPDATE crm_contacts SET
        name     = coalesce(btrim(p->>'name'), name),
        phone    = CASE WHEN p ? 'phone' THEN nullif(btrim(p->>'phone'), '') ELSE phone END,
        company  = coalesce(btrim(p->>'company'), company),
        source   = coalesce(btrim(p->>'source'), source),
        note     = coalesce(p->>'note', note),
        owner_id = CASE WHEN p ? 'owner_id' THEN (p->>'owner_id')::uuid ELSE owner_id END
      WHERE tenant_id = t AND id = cid;
      IF NOT FOUND THEN PERFORM app_error('contact_not_found'); END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    PERFORM app_error('phone_taken', jsonb_build_object('contact_id',
      (SELECT id FROM crm_contacts WHERE tenant_id = t AND phone = btrim(p->>'phone'))));
  END;
  PERFORM audit(CASE WHEN is_new THEN 'crm.contact.create' ELSE 'crm.contact.update' END, 'crm_contact', cid, p - 'id');
  PERFORM emit('crm.changed', jsonb_build_object('contact_id', cid));
  RETURN jsonb_build_object('id', cid);
END $$;

-- ---------------------------------------------------------------- buyurtmalar

-- p: {contact_id | contact: {name, phone?}, title, amount?, stage?, assignee_id?, due_date?, idempotency_key?}
CREATE FUNCTION crm_create_order(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require(); k text := p->>'idempotency_key'; prev jsonb;
  oid uuid := uuid_v7(); cid uuid := (p->>'contact_id')::uuid; res jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF cid IS NULL AND p ? 'contact' THEN
    -- Yangi mijoz: telefon bo'yicha mavjud bo'lsa o'shani olamiz
    SELECT id INTO cid FROM crm_contacts WHERE tenant_id = t AND phone = nullif(btrim(p->'contact'->>'phone'), '');
    IF cid IS NULL THEN cid := (crm_save_contact((p->'contact') - 'id'::text)->>'id')::uuid; END IF;
  END IF;
  PERFORM 1 FROM crm_contacts WHERE tenant_id = t AND id = cid;
  IF NOT FOUND THEN PERFORM app_error('contact_not_found'); END IF;
  INSERT INTO crm_orders (tenant_id, id, contact_id, title, amount, stage, assignee_id, due_date)
  VALUES (t, oid, cid, btrim(p->>'title'), coalesce((p->>'amount')::bigint, 0), coalesce(p->>'stage', 'new'),
          coalesce((p->>'assignee_id')::uuid, app_user_id()), (p->>'due_date')::date);
  res := jsonb_build_object('id', oid, 'contact_id', cid, 'version', 1);
  PERFORM audit('crm.order.create', 'crm_order', oid, p - 'idempotency_key');
  PERFORM emit('crm.changed', jsonb_build_object('order_id', oid));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- Tahrir va Kanban'da surish. p: {id, version, stage?, title?, amount?, assignee_id?, due_date?, lost_reason?}
-- version mos kelmasa (kimdir oldinroq o'zgartirgan) — version_conflict, ilova yangilab qayta ko'rsatadi.
CREATE FUNCTION crm_update_order(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); oid uuid := (p->>'id')::uuid; o record; st text; nv int;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  SELECT * INTO o FROM crm_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF o.id IS NULL THEN PERFORM app_error('order_not_found'); END IF;
  IF (p->>'version')::int IS DISTINCT FROM o.version THEN
    PERFORM app_error('version_conflict', jsonb_build_object('version', o.version, 'stage', o.stage));
  END IF;
  st := coalesce(p->>'stage', o.stage);
  IF st = 'lost' AND o.stage <> 'lost' AND coalesce(btrim(p->>'lost_reason'), '') = '' THEN
    PERFORM app_error('reason_required');
  END IF;
  UPDATE crm_orders SET
    stage       = st,
    title       = coalesce(btrim(p->>'title'), title),
    amount      = coalesce((p->>'amount')::bigint, amount),
    assignee_id = CASE WHEN p ? 'assignee_id' THEN (p->>'assignee_id')::uuid ELSE assignee_id END,
    due_date    = CASE WHEN p ? 'due_date' THEN (p->>'due_date')::date ELSE due_date END,
    lost_reason = CASE WHEN st = 'lost' THEN coalesce(btrim(p->>'lost_reason'), lost_reason) ELSE '' END,
    closed_at   = CASE WHEN st IN ('won','lost') THEN coalesce(closed_at, now()) ELSE NULL END,
    version     = version + 1,
    updated_at  = now()
  WHERE tenant_id = t AND id = oid
  RETURNING version INTO nv;
  PERFORM audit('crm.order.update', 'crm_order', oid, (p - 'id' - 'version') || jsonb_build_object('from_stage', o.stage));
  PERFORM emit('crm.changed', jsonb_build_object('order_id', oid, 'stage', st));
  RETURN jsonb_build_object('id', oid, 'stage', st, 'version', nv);
END $$;

-- Buyurtma bo'yicha to'lov: to'langan jami summa buyurtma summasidan oshmaydi.
CREATE FUNCTION crm_add_payment(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require(); k text := p->>'idempotency_key'; prev jsonb;
  oid uuid := (p->>'order_id')::uuid; amt bigint := (p->>'amount')::bigint;
  total bigint; paid bigint; pid uuid := uuid_v7(); res jsonb;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  SELECT amount INTO total FROM crm_orders WHERE tenant_id = t AND id = oid FOR UPDATE;
  IF total IS NULL THEN PERFORM app_error('order_not_found'); END IF;
  SELECT coalesce(sum(amount), 0) INTO paid FROM crm_payments WHERE tenant_id = t AND order_id = oid;
  IF paid + amt > total THEN PERFORM app_error('overpayment', jsonb_build_object('balance', total - paid)); END IF;
  INSERT INTO crm_payments (tenant_id, id, order_id, amount, method, user_id)
  VALUES (t, pid, oid, amt, coalesce(p->>'method', 'naqd'), app_user_id());
  res := jsonb_build_object('id', pid, 'paid', paid + amt, 'balance', total - paid - amt);
  PERFORM audit('crm.payment', 'crm_order', oid, jsonb_build_object('amount', amt));
  PERFORM emit('crm.changed', jsonb_build_object('order_id', oid));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- muloqot va vazifalar

-- p: {contact_id, order_id?, kind, text, due_at?}
CREATE FUNCTION crm_add_activity(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); aid uuid := uuid_v7(); cid uuid := (p->>'contact_id')::uuid; oid uuid := (p->>'order_id')::uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  IF oid IS NOT NULL THEN
    SELECT contact_id INTO cid FROM crm_orders WHERE tenant_id = t AND id = oid;
    IF cid IS NULL THEN PERFORM app_error('order_not_found'); END IF;
  END IF;
  PERFORM 1 FROM crm_contacts WHERE tenant_id = t AND id = cid;
  IF NOT FOUND THEN PERFORM app_error('contact_not_found'); END IF;
  IF p->>'kind' = 'task' AND p->>'due_at' IS NULL THEN PERFORM app_error('due_required'); END IF;
  INSERT INTO crm_activities (tenant_id, id, contact_id, order_id, kind, text, due_at, user_id)
  VALUES (t, aid, cid, oid, p->>'kind', btrim(p->>'text'), (p->>'due_at')::timestamptz, app_user_id());
  PERFORM audit('crm.activity', 'crm_contact', cid, jsonb_build_object('activity_id', aid, 'kind', p->>'kind'));
  RETURN jsonb_build_object('id', aid);
END $$;

CREATE FUNCTION crm_complete_activity(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE cid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('crm');
  UPDATE crm_activities SET done_at = now()
   WHERE tenant_id = app_tenant() AND id = p_id AND done_at IS NULL RETURNING contact_id INTO cid;
  IF cid IS NULL THEN PERFORM app_error('not_found'); END IF;
  PERFORM audit('crm.activity.done', 'crm_contact', cid, jsonb_build_object('activity_id', p_id));
  RETURN jsonb_build_object('id', p_id, 'done', true);
END $$;

-- Bugungi ishlar: muddati bugun yoki o'tgan vazifalar va bugun muddati tugaydigan ochiq buyurtmalar.
-- p_user berilsa — faqat shu menejerniki.
CREATE FUNCTION crm_today(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE tz text; d date;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = app_tenant();
  d := local_day(now(), tz);
  RETURN jsonb_build_object(
    'day', d,
    'tasks', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'text', a.text, 'due_at', a.due_at,
               'overdue', local_day(a.due_at, tz) < d, 'contact_id', c.id, 'contact', c.name, 'phone', c.phone,
               'order_id', a.order_id) ORDER BY a.due_at)
      FROM crm_activities a JOIN crm_contacts c ON c.tenant_id = a.tenant_id AND c.id = a.contact_id
      WHERE a.tenant_id = app_tenant() AND a.done_at IS NULL AND a.due_at IS NOT NULL
        AND local_day(a.due_at, tz) <= d AND (p_user IS NULL OR a.user_id = p_user)), '[]'::jsonb),
    'orders', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'amount', o.amount, 'stage', o.stage,
               'due_date', o.due_date, 'overdue', o.due_date < d, 'contact', c.name, 'phone', c.phone) ORDER BY o.due_date)
      FROM crm_orders o JOIN crm_contacts c ON c.tenant_id = o.tenant_id AND c.id = o.contact_id
      WHERE o.tenant_id = app_tenant() AND o.stage NOT IN ('won','lost') AND o.due_date <= d
        AND (p_user IS NULL OR o.assignee_id = p_user)), '[]'::jsonb),
    'won_today', (SELECT count(*) FROM crm_orders WHERE tenant_id = app_tenant() AND stage = 'won'
                   AND local_day(closed_at, tz) = d)
  );
END $$;

-- ---------------------------------------------------------------- huquqlar

-- Yangi funksiyalar standart holatda PUBLIC uchun ochiq — yopib, faqat kerakli rollarga beramiz.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

GRANT SELECT, INSERT, UPDATE ON crm_contacts, crm_orders TO app_user;
GRANT SELECT, INSERT ON crm_payments TO app_user;
GRANT SELECT, INSERT, UPDATE (done_at) ON crm_activities TO app_user;
GRANT SELECT ON crm_contacts, crm_orders, crm_payments, crm_activities TO app_worker;
GRANT EXECUTE ON FUNCTION crm_save_contact(jsonb), crm_create_order(jsonb), crm_update_order(jsonb),
  crm_add_payment(jsonb), crm_add_activity(jsonb), crm_complete_activity(uuid), crm_today(uuid) TO app_user;
