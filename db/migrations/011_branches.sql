-- 5-bosqich: filiallar (TZ 2.3 "Pro: bir nechta filial"). Har do'konda kamida bitta — "Asosiy" filial.
-- Qoldiq har filial bo'yicha (branch_stock); products.stock — barcha filiallar jami (eski kod va hisobotlar uchun).
--
-- Qaysi filial: current_branch() —
--   1) foydalanuvchi filialga biriktirilgan bo'lsa (kassir) — faqat o'sha (so'rovdagi qiymat e'tiborsiz);
--   2) aks holda API o'rnatgan app.branch_id (ilovadagi tanlov), agar shu do'konniki va faol bo'lsa;
--   3) aks holda asosiy filial.
-- Barcha qoldiq o'zgarishlari stock_moves orqali o'tadi: trigger filial qoldig'ini yangilaydi va
-- manfiy bo'lishiga yo'l qo'ymaydi (sotuvda qulf products qatorida — parallel sotuvlar xavfsiz).

CREATE TABLE branches (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  address    text NOT NULL DEFAULT '' CHECK (length(address) <= 200),
  is_main    boolean NOT NULL DEFAULT false,
  archived   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (NOT (is_main AND archived))
);
CREATE UNIQUE INDEX branches_main ON branches (tenant_id) WHERE is_main;
CREATE UNIQUE INDEX branches_name ON branches (tenant_id, lower(name)) WHERE NOT archived;

CREATE TABLE branch_stock (
  tenant_id  uuid NOT NULL,
  branch_id  uuid NOT NULL,
  product_id uuid NOT NULL,
  stock      numeric(14,3) NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, branch_id, product_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX branch_stock_product ON branch_stock (tenant_id, product_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branches','branch_stock'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

-- Mavjud do'konlar: asosiy filial va qoldiqlar
INSERT INTO branches (tenant_id, name, is_main) SELECT id, 'Asosiy', true FROM tenants;
INSERT INTO branch_stock (tenant_id, branch_id, product_id, stock)
SELECT p.tenant_id, b.id, p.id, p.stock FROM products p JOIN branches b ON b.tenant_id = p.tenant_id AND b.is_main;

-- Yangi do'kon — asosiy filial avtomatik
CREATE FUNCTION tenants_main_branch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO branches (tenant_id, name, is_main) VALUES (NEW.id, 'Asosiy', true);
  RETURN NEW;
END $$;
CREATE TRIGGER tenants_main_branch AFTER INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION tenants_main_branch();

ALTER TABLE users ADD COLUMN branch_id uuid;
ALTER TABLE users ADD CONSTRAINT users_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);

CREATE FUNCTION current_branch() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT u.branch_id FROM users u WHERE u.tenant_id = app_tenant() AND u.id = app_user_id()),
    (SELECT b.id FROM branches b WHERE b.tenant_id = app_tenant() AND NOT b.archived
       AND b.id = nullif(current_setting('app.branch_id', true), '')::uuid),
    (SELECT b.id FROM branches b WHERE b.tenant_id = app_tenant() AND b.is_main))
$$;

-- Ko'rinish bitta filial bo'yichami: ilovada filial tanlangan yoki foydalanuvchi filialga biriktirilgan.
-- Aks holda (egasi "barcha filiallar" rejimida) qoldiq va hisobotlar — jami.
CREATE FUNCTION branch_scoped() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('app.branch_id', true), ''), '') <> ''
      OR EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = app_tenant() AND u.id = app_user_id() AND u.branch_id IS NOT NULL)
$$;

-- Sotuv, kirim va harakatlar qaysi filialda
ALTER TABLE sales ADD COLUMN branch_id uuid;
ALTER TABLE purchases ADD COLUMN branch_id uuid;
ALTER TABLE stock_moves ADD COLUMN branch_id uuid;
UPDATE sales s SET branch_id = b.id FROM branches b WHERE b.tenant_id = s.tenant_id AND b.is_main;
UPDATE purchases s SET branch_id = b.id FROM branches b WHERE b.tenant_id = s.tenant_id AND b.is_main;
UPDATE stock_moves s SET branch_id = b.id FROM branches b WHERE b.tenant_id = s.tenant_id AND b.is_main;
ALTER TABLE sales ALTER COLUMN branch_id SET DEFAULT current_branch(), ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE purchases ALTER COLUMN branch_id SET DEFAULT current_branch(), ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE sales ADD CONSTRAINT sales_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
ALTER TABLE purchases ADD CONSTRAINT purchases_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);
CREATE INDEX sales_branch_time ON sales (tenant_id, branch_id, created_at DESC);

ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish','kochirish'));

-- Harakat filiali: aniq berilmagan bo'lsa — sotuv qaytarilganda sotuv filiali, aks holda joriy filial.
CREATE FUNCTION stock_moves_branch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS NULL AND NEW.kind = 'qaytarish' AND NEW.ref_id IS NOT NULL THEN
    SELECT branch_id INTO NEW.branch_id FROM sales WHERE tenant_id = NEW.tenant_id AND id = NEW.ref_id;
  END IF;
  IF NEW.branch_id IS NULL THEN NEW.branch_id := current_branch(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_moves_branch BEFORE INSERT ON stock_moves FOR EACH ROW EXECUTE FUNCTION stock_moves_branch();
ALTER TABLE stock_moves ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id);

-- Filial qoldig'i: har harakat qo'shiladi; manfiy bo'lsa — "omborda yetarli emas"
CREATE FUNCTION stock_moves_apply() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s numeric;
BEGIN
  INSERT INTO branch_stock (tenant_id, branch_id, product_id, stock)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.product_id, NEW.qty)
  ON CONFLICT (tenant_id, branch_id, product_id) DO UPDATE SET stock = branch_stock.stock + EXCLUDED.stock
  RETURNING stock INTO s;
  IF s < 0 THEN
    PERFORM app_error('insufficient_stock', jsonb_build_object('items', jsonb_build_array(jsonb_build_object(
      'product_id', NEW.product_id, 'name', (SELECT name FROM products WHERE tenant_id = NEW.tenant_id AND id = NEW.product_id),
      'stock', s - NEW.qty, 'requested', -NEW.qty, 'branch_id', NEW.branch_id))));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER stock_moves_apply AFTER INSERT ON stock_moves FOR EACH ROW EXECUTE FUNCTION stock_moves_apply();

-- ---------------------------------------------------------------- inventarizatsiya filial bo'yicha

CREATE OR REPLACE FUNCTION adjust_stock(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t      uuid := ctx_require();
  pid    uuid := (p->>'product_id')::uuid;
  br     uuid := current_branch();
  actual numeric := (p->>'actual_stock')::numeric;
  cur    numeric;
  d      numeric;
BEGIN
  PERFORM tenant_writable();
  IF coalesce(btrim(p->>'reason'), '') = '' THEN PERFORM app_error('reason_required'); END IF;
  IF actual IS NULL OR actual < 0 OR actual > 100000000 THEN PERFORM app_error('invalid_qty'); END IF;
  PERFORM 1 FROM products WHERE tenant_id = t AND id = pid FOR UPDATE;
  IF NOT FOUND THEN PERFORM app_error('product_not_found'); END IF;
  cur := coalesce((SELECT stock FROM branch_stock WHERE tenant_id = t AND branch_id = br AND product_id = pid), 0);
  d := actual - cur;
  IF d <> 0 THEN
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, user_id, branch_id) VALUES (t, pid, 'tuzatish', d, app_user_id(), br);
    UPDATE products SET stock = stock + d, updated_at = now() WHERE tenant_id = t AND id = pid;
    PERFORM audit('stock.adjust', 'product', pid,
      jsonb_build_object('from', cur, 'to', actual, 'delta', d, 'reason', btrim(p->>'reason'), 'branch_id', br));
    PERFORM emit('product.changed', jsonb_build_object('product_id', pid));
  END IF;
  RETURN jsonb_build_object('product_id', pid, 'stock', actual, 'delta', d, 'branch_id', br);
END $$;

-- ---------------------------------------------------------------- filiallar orasida ko'chirish

-- p: {from_branch?, to_branch, items: [{product_id, qty}], note?, idempotency_key?}. from — standart joriy filial.
CREATE FUNCTION transfer_stock(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  t uuid := ctx_require(); k text := p->>'idempotency_key'; prev jsonb;
  src uuid := coalesce((p->>'from_branch')::uuid, current_branch()); dst uuid := (p->>'to_branch')::uuid;
  tid uuid := uuid_v7(); r record; n int := 0; res jsonb;
BEGIN
  PERFORM tenant_writable();
  IF coalesce(caller_role(), '') NOT IN ('owner','manager') THEN PERFORM app_error('forbidden'); END IF;
  prev := idem_begin(k, p - 'idempotency_key');
  IF prev IS NOT NULL THEN RETURN prev; END IF;
  IF src = dst THEN PERFORM app_error('same_branch'); END IF;
  IF NOT EXISTS (SELECT 1 FROM branches WHERE tenant_id = t AND id = src AND NOT archived)
     OR NOT EXISTS (SELECT 1 FROM branches WHERE tenant_id = t AND id = dst AND NOT archived) THEN
    PERFORM app_error('branch_not_found');
  END IF;
  IF jsonb_typeof(p->'items') <> 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 500 THEN
    PERFORM app_error('items_required');
  END IF;
  -- Qulf: tovarlar ID tartibida
  PERFORM 1 FROM products WHERE tenant_id = t
    AND id IN (SELECT (e->>'product_id')::uuid FROM jsonb_array_elements(p->'items') e) ORDER BY id FOR UPDATE;
  FOR r IN SELECT (e->>'product_id')::uuid AS pid, sum((e->>'qty')::numeric) AS q
           FROM jsonb_array_elements(p->'items') e GROUP BY 1 ORDER BY 1 LOOP
    IF r.q IS NULL OR r.q <= 0 THEN PERFORM app_error('invalid_qty'); END IF;
    IF NOT EXISTS (SELECT 1 FROM products WHERE tenant_id = t AND id = r.pid) THEN PERFORM app_error('product_not_found'); END IF;
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id, branch_id) VALUES (t, r.pid, 'kochirish', -r.q, tid, app_user_id(), src);
    INSERT INTO stock_moves (tenant_id, product_id, kind, qty, ref_id, user_id, branch_id) VALUES (t, r.pid, 'kochirish', r.q, tid, app_user_id(), dst);
    n := n + 1;
  END LOOP;
  res := jsonb_build_object('id', tid, 'lines', n, 'from_branch', src, 'to_branch', dst);
  PERFORM audit('stock.transfer', 'branch', src, res || jsonb_build_object('items', p->'items', 'note', p->>'note'));
  PERFORM emit('product.changed', jsonb_build_object('transfer_id', tid));
  PERFORM idem_finish(k, res);
  RETURN res;
END $$;

-- ---------------------------------------------------------------- filiallarni boshqarish

-- p: {id?, name, address?, archived?}
CREATE FUNCTION save_branch(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); bid uuid := coalesce((p->>'id')::uuid, uuid_v7()); b record;
BEGIN
  PERFORM tenant_writable();
  IF coalesce(caller_role(), '') <> 'owner' THEN PERFORM app_error('forbidden'); END IF;
  BEGIN
    IF NOT (p ? 'id') THEN
      INSERT INTO branches (tenant_id, id, name, address) VALUES (t, bid, btrim(p->>'name'), coalesce(btrim(p->>'address'), ''));
    ELSE
      SELECT * INTO b FROM branches WHERE tenant_id = t AND id = bid FOR UPDATE;
      IF b.id IS NULL THEN PERFORM app_error('branch_not_found'); END IF;
      IF coalesce((p->>'archived')::boolean, false) AND NOT b.archived THEN
        IF b.is_main THEN PERFORM app_error('main_branch'); END IF;
        IF EXISTS (SELECT 1 FROM branch_stock WHERE tenant_id = t AND branch_id = bid AND stock <> 0) THEN
          PERFORM app_error('branch_has_stock');
        END IF;
        UPDATE users SET branch_id = NULL WHERE tenant_id = t AND branch_id = bid;
      END IF;
      UPDATE branches SET name = coalesce(nullif(btrim(p->>'name'), ''), name),
                          address = coalesce(btrim(p->>'address'), address),
                          archived = coalesce((p->>'archived')::boolean, archived)
      WHERE tenant_id = t AND id = bid;
    END IF;
  EXCEPTION WHEN unique_violation THEN PERFORM app_error('branch_exists');
  END;
  PERFORM audit(CASE WHEN p ? 'id' THEN 'branch.update' ELSE 'branch.create' END, 'branch', bid, p - 'id');
  RETURN jsonb_build_object('id', bid);
END $$;

-- Foydalanuvchini filialga biriktirish (NULL — barcha filiallar). Egasi biriktirilmaydi.
CREATE FUNCTION set_user_branch(p_user uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE t uuid := ctx_require(); r text;
BEGIN
  PERFORM tenant_writable();
  IF coalesce(caller_role(), '') NOT IN ('owner','manager') THEN PERFORM app_error('forbidden'); END IF;
  SELECT role INTO r FROM users WHERE tenant_id = t AND id = p_user FOR UPDATE;
  IF r IS NULL THEN PERFORM app_error('user_not_found'); END IF;
  IF r = 'owner' AND p_branch IS NOT NULL THEN PERFORM app_error('forbidden_role'); END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM branches WHERE tenant_id = t AND id = p_branch AND NOT archived) THEN
    PERFORM app_error('branch_not_found');
  END IF;
  UPDATE users SET branch_id = p_branch WHERE tenant_id = t AND id = p_user;
  PERFORM audit('user.branch', 'user', p_user, jsonb_build_object('branch_id', p_branch));
  RETURN jsonb_build_object('id', p_user, 'branch_id', p_branch);
END $$;

-- ---------------------------------------------------------------- hisobot filial bo'yicha

-- Hisobot: p_branch NULL — barcha filiallar; aks holda shu filial sotuvlari, kirimlari va qoldig'i.
DROP FUNCTION report_period(date, date);
CREATE FUNCTION report_period(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
  tz text; f timestamptz; t timestamptz; pf timestamptz; len int; r jsonb;
BEGIN
  SELECT timezone INTO tz FROM tenants WHERE id = app_tenant();
  IF tz IS NULL THEN PERFORM app_error('no_context'); END IF;
  IF p_to < p_from OR p_to - p_from > 366 THEN PERFORM app_error('invalid_period'); END IF;
  len := p_to - p_from + 1;
  f  := p_from::timestamp AT TIME ZONE tz;
  t  := (p_to + 1)::timestamp AT TIME ZONE tz;
  pf := (p_from - len)::timestamp AT TIME ZONE tz;     -- oldingi teng davr boshi

  WITH s AS (
    SELECT * FROM sales WHERE tenant_id = app_tenant() AND created_at >= f AND created_at < t
      AND (p_branch IS NULL OR branch_id = p_branch)
  ), ok AS (SELECT * FROM s WHERE status = 'done'),
  prev AS (
    SELECT coalesce(sum(total), 0) AS revenue, coalesce(sum(profit), 0) AS profit, count(*) AS cnt
    FROM sales WHERE tenant_id = app_tenant() AND status = 'done' AND created_at >= pf AND created_at < f
      AND (p_branch IS NULL OR branch_id = p_branch)
  ),
  items AS (
    SELECT i.product_id, i.qty, i.amount, i.cost FROM sale_items i JOIN ok ON ok.tenant_id = i.tenant_id AND ok.id = i.sale_id
  )
  SELECT jsonb_build_object(
    'from', p_from, 'to', p_to, 'days', len,
    'totals', (SELECT jsonb_build_object(
        'revenue', coalesce(sum(total), 0), 'profit', coalesce(sum(profit), 0), 'sales_count', count(*),
        'avg_check', coalesce(round(avg(total)), 0),
        'margin', CASE WHEN sum(total) > 0 THEN round(sum(profit) * 100.0 / sum(total), 1) ELSE 0 END,
        'cancelled', (SELECT count(*) FROM s WHERE status = 'cancelled'),
        'nasiya_given', coalesce(sum(total) FILTER (WHERE payment_type = 'nasiya'), 0),
        'debt_collected', (SELECT coalesce(sum(amount), 0) FROM payments
                            WHERE tenant_id = app_tenant() AND created_at >= f AND created_at < t),
        'purchases', (SELECT coalesce(sum(total), 0) FROM purchases
                       WHERE tenant_id = app_tenant() AND created_at >= f AND created_at < t
                         AND (p_branch IS NULL OR branch_id = p_branch))
      ) FROM ok),
    'previous', (SELECT jsonb_build_object('revenue', revenue, 'profit', profit, 'sales_count', cnt) FROM prev),
    'by_day', coalesce((SELECT jsonb_agg(jsonb_build_object('day', d::date, 'revenue', coalesce(x.revenue, 0),
                         'profit', coalesce(x.profit, 0), 'sales_count', coalesce(x.cnt, 0)) ORDER BY d)
                        FROM generate_series(p_from, p_to, interval '1 day') d
                        LEFT JOIN (SELECT local_day(created_at, tz) AS day, sum(total) AS revenue, sum(profit) AS profit, count(*) AS cnt
                                   FROM ok GROUP BY 1) x ON x.day = d::date), '[]'::jsonb),
    'by_hour', coalesce((SELECT jsonb_agg(jsonb_build_object('hour', h, 'revenue', revenue, 'sales_count', cnt) ORDER BY h)
                         FROM (SELECT extract(hour FROM created_at AT TIME ZONE tz)::int AS h, sum(total) AS revenue, count(*) AS cnt
                               FROM ok GROUP BY 1) z), '[]'::jsonb),
    'by_payment', coalesce((SELECT jsonb_object_agg(payment_type, v) FROM (SELECT payment_type, sum(total) AS v FROM ok GROUP BY 1) z), '{}'::jsonb),
    'top_products', coalesce((SELECT jsonb_agg(jsonb_build_object('product_id', z.product_id, 'code', p.code, 'name', p.name,
                               'unit', p.unit, 'qty', z.qty, 'revenue', z.revenue, 'profit', z.profit) ORDER BY z.revenue DESC)
                              FROM (SELECT product_id, sum(qty) AS qty, sum(amount) AS revenue, sum(amount - cost) AS profit
                                    FROM items GROUP BY 1 ORDER BY 3 DESC LIMIT 15) z
                              JOIN products p ON p.tenant_id = app_tenant() AND p.id = z.product_id), '[]'::jsonb),
    'by_category', coalesce((SELECT jsonb_agg(jsonb_build_object('category', cat, 'revenue', revenue, 'profit', profit) ORDER BY revenue DESC)
                             FROM (SELECT coalesce(nullif(p.category, ''), 'Boshqa') AS cat, sum(i.amount) AS revenue, sum(i.amount - i.cost) AS profit
                                   FROM items i JOIN products p ON p.tenant_id = app_tenant() AND p.id = i.product_id GROUP BY 1) z), '[]'::jsonb),
    'by_cashier', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', z.cashier_id, 'name', u.name, 'sales_count', z.cnt,
                              'revenue', z.revenue, 'cancelled', z.cancelled) ORDER BY z.revenue DESC)
                            FROM (SELECT cashier_id, count(*) FILTER (WHERE status = 'done') AS cnt,
                                         coalesce(sum(total) FILTER (WHERE status = 'done'), 0) AS revenue,
                                         count(*) FILTER (WHERE status = 'cancelled') AS cancelled
                                  FROM s GROUP BY 1) z
                            JOIN users u ON u.tenant_id = app_tenant() AND u.id = z.cashier_id), '[]'::jsonb),
    -- Sotilmagan tovarlar (davrda bir marta ham sotilmagan, qoldig'i bor) — "o'lik tovar"
    'not_sold', coalesce((SELECT jsonb_agg(z) FROM (SELECT jsonb_build_object('code', p.code, 'name', p.name, 'stock', p.stock,
                            'value', round(p.stock * p.buy_price)) AS z
                          FROM (SELECT p.id, p.code, p.name, p.buy_price,
                                       CASE WHEN p_branch IS NULL THEN p.stock
                                            ELSE coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = p.tenant_id
                                                             AND bs.branch_id = p_branch AND bs.product_id = p.id), 0) END AS stock
                                FROM products p
                                WHERE p.tenant_id = app_tenant() AND NOT p.archived
                                  AND NOT EXISTS (SELECT 1 FROM items i WHERE i.product_id = p.id)) p
                          WHERE p.stock > 0 ORDER BY p.stock * p.buy_price DESC LIMIT 15) q), '[]'::jsonb),
    'stock_value', (SELECT jsonb_build_object('buy', coalesce(round(sum(x.st * x.buy_price)), 0), 'sell', coalesce(round(sum(x.st * x.sell_price)), 0))
                    FROM (SELECT p.buy_price, p.sell_price,
                                 CASE WHEN p_branch IS NULL THEN p.stock
                                      ELSE coalesce((SELECT bs.stock FROM branch_stock bs WHERE bs.tenant_id = p.tenant_id
                                                       AND bs.branch_id = p_branch AND bs.product_id = p.id), 0) END AS st
                          FROM products p WHERE p.tenant_id = app_tenant() AND NOT p.archived) x WHERE x.st > 0)
  ) INTO r;
  RETURN r;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON branches TO app_user;
GRANT SELECT, INSERT, UPDATE ON branch_stock TO app_user;
GRANT SELECT ON branches, branch_stock TO app_worker;
GRANT EXECUTE ON FUNCTION current_branch(), branch_scoped(), adjust_stock(jsonb), transfer_stock(jsonb), save_branch(jsonb),
  set_user_branch(uuid, uuid), report_period(date, date, uuid) TO app_user;
