-- 021: Loyihalar moduli (ERPNext Projects: Project, Task, Project Costing). Qurilish, ta'mirlash, mebel buyurtmasi, dizayn.
-- Loyiha (obyekt): mijoz, shartnoma summasi, muddat, mas'ul (prorab) → vazifalar (bajarilish foizi) → xarajatlar
-- (material ombordan — qoldiq kamayadi, tannarx bo'yicha; ish haqi, texnika, boshqa) → mijozdan to'lovlar (avans).
-- Foyda = shartnoma − xarajat; kassa = tushgan − xarajat; mijoz qarzi = shartnoma − tushgan.
-- Rol foreman (prorab): faqat o'zi mas'ul loyihalar, vazifa va xarajat yozadi (API tekshiradi).

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','manager','cashier','crm_manager','staff','waiter','cook','master','agent','teacher','foreman'));

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish','kochirish','ishlab_chiqarish','loyiha'));

CREATE TABLE proj_projects (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  id            uuid NOT NULL DEFAULT uuid_v7(),
  number        int NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  client_name   text NOT NULL DEFAULT '' CHECK (length(client_name) <= 120),
  client_phone  text NOT NULL DEFAULT '' CHECK (length(client_phone) <= 20),
  address       text NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  contract      bigint NOT NULL DEFAULT 0 CHECK (contract >= 0),        -- shartnoma summasi
  budget        bigint NOT NULL DEFAULT 0 CHECK (budget >= 0),          -- rejalashtirilgan xarajat
  start_on      date,
  due_on        date,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('planned','active','paused','done','cancelled')),
  manager_id    uuid,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, manager_id) REFERENCES users (tenant_id, id),
  CHECK (due_on IS NULL OR start_on IS NULL OR due_on >= start_on)
);

CREATE TABLE proj_tasks (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  project_id  uuid NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  assignee_id uuid,
  status      text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
  weight      smallint NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 100),   -- bajarilish foiziga ulushi
  due_on      date,
  sort        int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES proj_projects (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX proj_tasks_project ON proj_tasks (tenant_id, project_id, sort);

CREATE TABLE proj_costs (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  project_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('material','labor','equipment','other')),
  amount       bigint NOT NULL CHECK (amount > 0),
  product_id   uuid,                                     -- ombordan material
  qty          numeric(14,3) CHECK (qty > 0),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  spent_on     date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES proj_projects (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  CHECK ((product_id IS NULL) = (qty IS NULL))
);
CREATE INDEX proj_costs_project ON proj_costs (tenant_id, project_id, spent_on DESC);
CREATE UNIQUE INDEX proj_costs_idem ON proj_costs (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

CREATE TABLE proj_payments (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  project_id   uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','otkazma')),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  paid_on      date NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  idem_key     text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES proj_projects (tenant_id, id)
);
CREATE INDEX proj_payments_project ON proj_payments (tenant_id, project_id, paid_on DESC);
CREATE UNIQUE INDEX proj_payments_idem ON proj_payments (tenant_id, idem_key) WHERE idem_key IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['proj_projects', 'proj_tasks', 'proj_costs', 'proj_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

CREATE FUNCTION proj_today() RETURNS date
LANGUAGE sql STABLE AS $$ SELECT local_day(now(), timezone) FROM tenants WHERE id = app_tenant() $$;

-- Loyiha hisobi: xarajat (turlari bo'yicha), tushgan, foyda, bajarilish foizi
CREATE FUNCTION proj_summary(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  WITH c AS (SELECT kind, sum(amount) AS s FROM proj_costs WHERE tenant_id = app_tenant() AND project_id = p_id AND cancelled_at IS NULL GROUP BY kind),
       pr AS (SELECT contract, budget FROM proj_projects WHERE tenant_id = app_tenant() AND id = p_id),
       pay AS (SELECT coalesce(sum(amount), 0) AS s FROM proj_payments WHERE tenant_id = app_tenant() AND project_id = p_id AND cancelled_at IS NULL),
       tk AS (SELECT coalesce(sum(weight), 0) AS w, coalesce(sum(weight) FILTER (WHERE status = 'done'), 0) AS d, count(*) AS n,
                     count(*) FILTER (WHERE status = 'done') AS nd
              FROM proj_tasks WHERE tenant_id = app_tenant() AND project_id = p_id)
  SELECT jsonb_build_object(
    'contract', pr.contract, 'budget', pr.budget,
    'cost', coalesce((SELECT sum(s) FROM c), 0),
    'cost_by_kind', coalesce((SELECT jsonb_object_agg(kind, s) FROM c), '{}'::jsonb),
    'paid', pay.s,
    'client_debt', greatest(pr.contract - pay.s, 0),
    'profit', pr.contract - coalesce((SELECT sum(s) FROM c), 0),
    'cash', pay.s - coalesce((SELECT sum(s) FROM c), 0),
    'progress', CASE WHEN tk.w = 0 THEN 0 ELSE round(tk.d * 100.0 / tk.w)::int END,
    'tasks', tk.n, 'tasks_done', tk.nd)
  FROM pr, pay, tk
$$;

-- Loyiha. p: {id?, name, client_name?, client_phone?, address?, contract?, budget?, start_on?, due_on?, manager_id?, note?, status?}
-- Holat: planned → active ↔ paused → done; cancelled. Yopilgan loyihaga xarajat/to'lov yozilmaydi.
CREATE FUNCTION proj_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'id')::uuid; st text; mgr uuid; num int; new_st text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  IF p ? 'manager_id' AND p->>'manager_id' IS NOT NULL THEN
    mgr := (p->>'manager_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = mgr AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  END IF;
  IF new_st IS NOT NULL AND new_st NOT IN ('planned','active','paused','done','cancelled') THEN PERFORM app_error('invalid_status'); END IF;
  IF pid IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('proj_number:' || t::text));
    SELECT coalesce(max(number), 0) + 1 INTO num FROM proj_projects WHERE tenant_id = t;
    INSERT INTO proj_projects (tenant_id, number, name, client_name, client_phone, address, contract, budget, start_on, due_on, status, manager_id, note)
    VALUES (t, num, btrim(p->>'name'), coalesce(btrim(p->>'client_name'), ''), coalesce(btrim(p->>'client_phone'), ''), coalesce(btrim(p->>'address'), ''),
            coalesce((p->>'contract')::bigint, 0), coalesce((p->>'budget')::bigint, 0), coalesce((p->>'start_on')::date, proj_today()),
            (p->>'due_on')::date, coalesce(new_st, 'active'), mgr, coalesce(btrim(p->>'note'), ''))
    RETURNING id INTO pid;
  ELSE
    SELECT status INTO st FROM proj_projects WHERE tenant_id = t AND id = pid FOR UPDATE;
    IF st IS NULL THEN PERFORM app_error('project_not_found'); END IF;
    IF st IN ('done', 'cancelled') AND coalesce(new_st, st) IN ('done', 'cancelled') AND (p - 'id' - 'status' - 'note') <> '{}'::jsonb THEN
      PERFORM app_error('project_closed');
    END IF;
    UPDATE proj_projects SET
      name = coalesce(btrim(p->>'name'), name), client_name = coalesce(btrim(p->>'client_name'), client_name),
      client_phone = coalesce(btrim(p->>'client_phone'), client_phone), address = coalesce(btrim(p->>'address'), address),
      contract = coalesce((p->>'contract')::bigint, contract), budget = coalesce((p->>'budget')::bigint, budget),
      start_on = CASE WHEN p ? 'start_on' THEN (p->>'start_on')::date ELSE start_on END,
      due_on = CASE WHEN p ? 'due_on' THEN (p->>'due_on')::date ELSE due_on END,
      manager_id = CASE WHEN p ? 'manager_id' THEN mgr ELSE manager_id END,
      note = coalesce(btrim(p->>'note'), note), status = coalesce(new_st, status),
      closed_at = CASE WHEN coalesce(new_st, status) IN ('done', 'cancelled') THEN coalesce(closed_at, now()) END
    WHERE tenant_id = t AND id = pid;
  END IF;
  PERFORM audit('proj.save', 'project', pid, p);
  RETURN (SELECT jsonb_build_object('id', id, 'number', number) FROM proj_projects WHERE tenant_id = t AND id = pid);
END $$;

-- Yopilmagan loyihani qulflab olish
CREATE FUNCTION proj_lock_open(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM proj_projects WHERE tenant_id = app_tenant() AND id = p_id FOR UPDATE;
  IF st IS NULL THEN PERFORM app_error('project_not_found'); END IF;
  IF st IN ('done', 'cancelled') THEN PERFORM app_error('project_closed'); END IF;
END $$;

-- Vazifa. p: {id?, project_id, title?, assignee_id?, status?, weight?, due_on?, sort?}
CREATE FUNCTION proj_task_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); tid uuid := (p->>'id')::uuid; pid uuid := (p->>'project_id')::uuid; asg uuid; st text := p->>'status';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  IF tid IS NOT NULL THEN
    SELECT project_id INTO pid FROM proj_tasks WHERE tenant_id = t AND id = tid;
    IF pid IS NULL THEN PERFORM app_error('task_not_found'); END IF;
  END IF;
  PERFORM proj_lock_open(pid);
  IF st IS NOT NULL AND st NOT IN ('todo','doing','done') THEN PERFORM app_error('invalid_status'); END IF;
  IF p ? 'assignee_id' AND p->>'assignee_id' IS NOT NULL THEN
    asg := (p->>'assignee_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = t AND id = asg AND status = 'active') THEN PERFORM app_error('user_not_found'); END IF;
  END IF;
  IF tid IS NULL THEN
    INSERT INTO proj_tasks (tenant_id, project_id, title, assignee_id, status, weight, due_on, sort, done_at)
    VALUES (t, pid, btrim(p->>'title'), asg, coalesce(st, 'todo'), coalesce((p->>'weight')::smallint, 1), (p->>'due_on')::date,
            coalesce((p->>'sort')::int, (SELECT coalesce(max(sort), 0) + 1 FROM proj_tasks WHERE tenant_id = t AND project_id = pid)),
            CASE WHEN st = 'done' THEN now() END)
    RETURNING id INTO tid;
  ELSE
    UPDATE proj_tasks SET title = coalesce(btrim(p->>'title'), title),
           assignee_id = CASE WHEN p ? 'assignee_id' THEN asg ELSE assignee_id END,
           status = coalesce(st, status), weight = coalesce((p->>'weight')::smallint, weight),
           due_on = CASE WHEN p ? 'due_on' THEN (p->>'due_on')::date ELSE due_on END, sort = coalesce((p->>'sort')::int, sort),
           done_at = CASE WHEN coalesce(st, status) = 'done' THEN coalesce(done_at, now()) END
    WHERE tenant_id = t AND id = tid;
  END IF;
  PERFORM audit('proj.task', 'project', pid, p);
  RETURN jsonb_build_object('id', tid, 'summary', proj_summary(pid));
END $$;

CREATE FUNCTION proj_task_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  SELECT project_id INTO pid FROM proj_tasks WHERE tenant_id = t AND id = p_id;
  IF pid IS NULL THEN PERFORM app_error('task_not_found'); END IF;
  PERFORM proj_lock_open(pid);
  DELETE FROM proj_tasks WHERE tenant_id = t AND id = p_id;
  PERFORM audit('proj.task_delete', 'project', pid, jsonb_build_object('task_id', p_id));
  RETURN jsonb_build_object('id', p_id, 'summary', proj_summary(pid));
END $$;

-- Xarajat. p: {project_id, kind, amount?, product_id?, qty?, note?, spent_on?, idempotency_key?}
-- Material ombordan: product_id + qty → qoldiq kamayadi (yetmasa insufficient_stock), summa = qty × tannarx.
CREATE FUNCTION proj_cost_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'project_id')::uuid; cid uuid; prd uuid := (p->>'product_id')::uuid;
        q numeric := (p->>'qty')::numeric; amt bigint := (p->>'amount')::bigint; pr record; kind text := p->>'kind';
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO cid FROM proj_costs WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF cid IS NOT NULL THEN RETURN jsonb_build_object('id', cid, 'summary', proj_summary(pid), 'replayed', true); END IF;
  END IF;
  PERFORM proj_lock_open(pid);
  IF kind IS NULL OR kind NOT IN ('material','labor','equipment','other') THEN PERFORM app_error('validation'); END IF;
  IF prd IS NOT NULL THEN
    IF q IS NULL OR q <= 0 OR q > 1000000 THEN PERFORM app_error('invalid_qty'); END IF;
    SELECT id, name, unit, stock, buy_price, track_stock, archived INTO pr FROM products WHERE tenant_id = t AND id = prd FOR UPDATE;
    IF pr.id IS NULL OR pr.archived THEN PERFORM app_error('product_not_found'); END IF;
    IF unit_whole(pr.unit) AND q <> trunc(q) THEN PERFORM app_error('qty_whole'); END IF;
    IF pr.track_stock AND pr.stock < q THEN
      PERFORM app_error('insufficient_stock', jsonb_build_object('items', jsonb_build_array(
        jsonb_build_object('product_id', pr.id, 'name', pr.name, 'stock', pr.stock, 'requested', q))));
    END IF;
    amt := round(q * pr.buy_price)::bigint;
    kind := 'material';
    IF amt <= 0 THEN PERFORM app_error('invalid_amount', jsonb_build_object('reason', 'tovar tannarxi 0')); END IF;
  ELSIF amt IS NULL OR amt <= 0 THEN
    PERFORM app_error('invalid_amount');
  END IF;
  INSERT INTO proj_costs (tenant_id, project_id, kind, amount, product_id, qty, note, spent_on, user_id, idem_key)
  VALUES (t, pid, kind, amt, prd, CASE WHEN prd IS NOT NULL THEN q END, coalesce(btrim(p->>'note'), ''),
          coalesce((p->>'spent_on')::date, proj_today()), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO cid;
  IF prd IS NOT NULL AND pr.track_stock THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id) VALUES (t, prd, 'loyiha', -q, cid, app_user_id());
    UPDATE products SET stock = stock - q, updated_at = now() WHERE tenant_id = t AND id = prd;
  END IF;
  PERFORM audit('proj.cost', 'project', pid, p - 'idempotency_key');
  RETURN jsonb_build_object('id', cid, 'amount', amt, 'summary', proj_summary(pid));
END $$;

-- Xarajatni bekor qilish: ombordan olingan material qaytadi
CREATE FUNCTION proj_cost_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); c record;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  SELECT * INTO c FROM proj_costs WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF c.id IS NULL THEN PERFORM app_error('cost_not_found'); END IF;
  IF c.cancelled_at IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  PERFORM proj_lock_open(c.project_id);
  UPDATE proj_costs SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  IF c.product_id IS NOT NULL AND (SELECT track_stock FROM products WHERE tenant_id = t AND id = c.product_id FOR UPDATE) THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id) VALUES (t, c.product_id, 'loyiha', c.qty, c.id, app_user_id());
    UPDATE products SET stock = stock + c.qty, updated_at = now() WHERE tenant_id = t AND id = c.product_id;
  END IF;
  PERFORM audit('proj.cost_cancel', 'project', c.project_id, jsonb_build_object('cost_id', p_id));
  RETURN jsonb_build_object('id', p_id, 'summary', proj_summary(c.project_id));
END $$;

-- Mijozdan to'lov (avans). p: {project_id, amount, payment_type, note?, paid_on?, idempotency_key?}
CREATE FUNCTION proj_payment_add(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid := (p->>'project_id')::uuid; pay uuid; amt bigint := (p->>'amount')::bigint;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT id INTO pay FROM proj_payments WHERE tenant_id = t AND idem_key = p->>'idempotency_key';
    IF pay IS NOT NULL THEN RETURN jsonb_build_object('id', pay, 'summary', proj_summary(pid), 'replayed', true); END IF;
  END IF;
  PERFORM proj_lock_open(pid);
  IF amt IS NULL OR amt <= 0 THEN PERFORM app_error('invalid_amount'); END IF;
  IF coalesce(p->>'payment_type', '') NOT IN ('naqd','karta','click_payme','otkazma') THEN PERFORM app_error('validation'); END IF;
  INSERT INTO proj_payments (tenant_id, project_id, amount, payment_type, note, paid_on, user_id, idem_key)
  VALUES (t, pid, amt, p->>'payment_type', coalesce(btrim(p->>'note'), ''), coalesce((p->>'paid_on')::date, proj_today()), app_user_id(), p->>'idempotency_key')
  RETURNING id INTO pay;
  PERFORM audit('proj.payment', 'project', pid, p - 'idempotency_key');
  PERFORM emit('proj.payment', jsonb_build_object('project_id', pid, 'payment_id', pay, 'amount', amt));
  RETURN jsonb_build_object('id', pay, 'summary', proj_summary(pid));
END $$;

CREATE FUNCTION proj_payment_cancel(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); pid uuid; c timestamptz;
BEGIN
  PERFORM tenant_writable();
  PERFORM require_module('projects');
  SELECT project_id, cancelled_at INTO pid, c FROM proj_payments WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF pid IS NULL THEN PERFORM app_error('payment_not_found'); END IF;
  IF c IS NOT NULL THEN PERFORM app_error('already_cancelled'); END IF;
  UPDATE proj_payments SET cancelled_at = now() WHERE tenant_id = t AND id = p_id;
  PERFORM audit('proj.payment_cancel', 'project', pid, jsonb_build_object('payment_id', p_id));
  RETURN jsonb_build_object('id', p_id, 'summary', proj_summary(pid));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON proj_projects, proj_costs, proj_payments TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON proj_tasks TO app_user;
GRANT SELECT ON proj_projects, proj_tasks, proj_costs, proj_payments TO app_worker;
GRANT EXECUTE ON FUNCTION proj_today(), proj_summary(uuid), proj_save(jsonb), proj_lock_open(uuid), proj_task_save(jsonb), proj_task_delete(uuid),
  proj_cost_add(jsonb), proj_cost_cancel(uuid), proj_payment_add(jsonb), proj_payment_cancel(uuid) TO app_user;
