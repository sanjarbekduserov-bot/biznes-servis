-- 001_core.sql — asosiy sxema: mijozlar (tenant), foydalanuvchilar, sessiyalar,
-- tovarlar, sotuv, kirim, qoldiq harakatlari, audit, outbox, idempotency, kunlik agregat.
-- Qoidalar (TZ 2.0, 3.4 va 9.6): har jadvalda tenant_id birinchi kalit, RLS majburiy,
-- pul butun so'mda bigint, vaqt timestamptz, ID'lar UUIDv7.

-- ---------------------------------------------------------------- yordamchilar

-- UUIDv7: 48 bit millisekund vaqt + tasodifiy bitlar. Vaqt bo'yicha tartiblanadi,
-- bir nechta serverda to'qnashuvsiz yaratiladi.
CREATE FUNCTION uuid_v7() RETURNS uuid
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  ms bigint := floor(extract(epoch FROM clock_timestamp()) * 1000);
  b  bytea  := uuid_send(gen_random_uuid());
BEGIN
  b := overlay(b PLACING substring(int8send(ms) FROM 3) FROM 1 FOR 6);
  b := set_byte(b, 6, (get_byte(b, 6) & 15) | 112);   -- versiya 7
  RETURN encode(b, 'hex')::uuid;                       -- variant bitlari v4'dan qoladi (10xx)
END $$;

-- Joriy so'rovning mijozi va foydalanuvchisi. API har tranzaksiya boshida
-- set_config('app.tenant_id', ..., true) bilan o'rnatadi (faqat shu tranzaksiyaga).
CREATE FUNCTION app_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE FUNCTION app_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- Biznes xatolari: API ularni {code, message, details} ko'rinishiga o'giradi.
-- SQLSTATE 'P0001', MESSAGE = mashina kodi, DETAIL = JSON.
CREATE FUNCTION app_error(code text, details jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = code, DETAIL = details::text;
END $$;

-- ---------------------------------------------------------------- mijozlar (tenant)

CREATE TABLE tenants (
  id                 uuid PRIMARY KEY DEFAULT uuid_v7(),
  slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name               text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  plan               text NOT NULL DEFAULT 'pilot' CHECK (plan IN ('pilot','start','biznes','pro')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','readonly','blocked')),
  timezone           text NOT NULL DEFAULT 'Asia/Tashkent',
  modules            text[] NOT NULL DEFAULT '{shop}',
  subscription_until date,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone        text NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  role         text NOT NULL CHECK (role IN ('owner','manager','cashier','crm_manager','staff')),
  extra_perms  text[] NOT NULL DEFAULT '{}',
  pin_hash     text,
  google_sub   text UNIQUE,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  failed_pin   int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, phone)
);

CREATE TABLE devices (
  tenant_id    uuid NOT NULL,
  id           uuid NOT NULL DEFAULT uuid_v7(),
  user_id      uuid NOT NULL,
  name         text NOT NULL DEFAULT '',
  approved     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);

-- Refresh token: bazada faqat SHA-256 xeshi. family_id — bitta kirishdan tug'ilgan
-- tokenlar zanjiri; eski token qayta ishlatilsa butun oila bekor qilinadi (TZ 6.2).
CREATE TABLE sessions (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuid_v7(),
  user_id     uuid NOT NULL,
  family_id   uuid NOT NULL,
  token_hash  bytea NOT NULL UNIQUE,
  device_id   uuid,
  expires_at  timestamptz NOT NULL,
  rotated_at  timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX sessions_family ON sessions (tenant_id, family_id);

-- ---------------------------------------------------------------- tovarlar va qoldiq

CREATE TABLE products (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  code       text NOT NULL CHECK (length(code) BETWEEN 1 AND 40),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  category   text NOT NULL DEFAULT '',
  unit       text NOT NULL DEFAULT 'dona' CHECK (unit IN ('dona','kg','litr','metr','quti')),
  buy_price  bigint NOT NULL DEFAULT 0 CHECK (buy_price >= 0),
  sell_price bigint NOT NULL CHECK (sell_price >= 0),
  min_stock  numeric(14,3) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  -- Joriy qoldiq: stock_moves yig'indisi bilan bir xil saqlanadi (bitta tranzaksiyada).
  -- Sotuvda shu qator FOR UPDATE bilan qulflanadi — ikki kassa bir vaqtda sotsa ham manfiy bo'lmaydi.
  stock      numeric(14,3) NOT NULL DEFAULT 0 CHECK (stock >= 0),
  archived   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, code)
);
CREATE INDEX products_name ON products (tenant_id, lower(name));

CREATE TABLE barcodes (
  tenant_id  uuid NOT NULL,
  code       text NOT NULL CHECK (code ~ '^[0-9A-Za-z\-]{4,64}$'),
  product_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, code),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX barcodes_product ON barcodes (tenant_id, product_id);

CREATE TABLE customers (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  id         uuid NOT NULL DEFAULT uuid_v7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone      text CHECK (phone IS NULL OR phone ~ '^\+998[0-9]{9}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE UNIQUE INDEX customers_phone ON customers (tenant_id, phone) WHERE phone IS NOT NULL;

CREATE TABLE sales (
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  id                 uuid NOT NULL DEFAULT uuid_v7(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  offline_created_at timestamptz,
  cashier_id         uuid NOT NULL,
  payment_type       text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','nasiya')),
  customer_id        uuid,
  due_date           date,
  total              bigint NOT NULL CHECK (total >= 0),
  cost               bigint NOT NULL CHECK (cost >= 0),
  profit             bigint NOT NULL,
  status             text NOT NULL DEFAULT 'done' CHECK (status IN ('done','cancelled')),
  cancelled_at       timestamptz,
  cancelled_by       uuid,
  cancel_reason      text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, cashier_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  CHECK (payment_type <> 'nasiya' OR customer_id IS NOT NULL)
);
CREATE INDEX sales_time ON sales (tenant_id, created_at DESC);
CREATE INDEX sales_customer ON sales (tenant_id, customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE sale_items (
  tenant_id  uuid NOT NULL,
  sale_id    uuid NOT NULL,
  line_no    smallint NOT NULL,
  product_id uuid NOT NULL,
  qty        numeric(14,3) NOT NULL CHECK (qty > 0),
  price      bigint NOT NULL CHECK (price >= 0),
  amount     bigint NOT NULL CHECK (amount >= 0),
  cost       bigint NOT NULL CHECK (cost >= 0),
  PRIMARY KEY (tenant_id, sale_id, line_no),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX sale_items_product ON sale_items (tenant_id, product_id);

CREATE TABLE purchases (
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  id           uuid NOT NULL DEFAULT uuid_v7(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  user_id      uuid NOT NULL,
  supplier     text NOT NULL DEFAULT '',
  payment_type text NOT NULL CHECK (payment_type IN ('naqd','karta','click_payme','nasiya')),
  due_date     date,
  total        bigint NOT NULL CHECK (total >= 0),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX purchases_time ON purchases (tenant_id, created_at DESC);

CREATE TABLE purchase_items (
  tenant_id   uuid NOT NULL,
  purchase_id uuid NOT NULL,
  line_no     smallint NOT NULL,
  product_id  uuid NOT NULL,
  qty         numeric(14,3) NOT NULL CHECK (qty > 0),
  buy_price   bigint NOT NULL CHECK (buy_price >= 0),
  amount      bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (tenant_id, purchase_id, line_no),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

-- Qoldiq harakatlari: har bir o'zgarishning tarixi (+ kirim, - sotuv).
CREATE TABLE stock_moves (
  tenant_id  uuid NOT NULL,
  id         uuid NOT NULL DEFAULT uuid_v7(),
  product_id uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('boshlangich','kirim','sotuv','qaytarish','tuzatish')),
  qty        numeric(14,3) NOT NULL CHECK (qty <> 0),
  ref_id     uuid,
  user_id    uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX stock_moves_product ON stock_moves (tenant_id, product_id, created_at);

CREATE TABLE payments (
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  id          uuid NOT NULL DEFAULT uuid_v7(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_id     uuid NOT NULL,
  customer_id uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('naqd','karta','click_payme')),
  note        text NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
CREATE INDEX payments_customer ON payments (tenant_id, customer_id);

-- ---------------------------------------------------------------- audit, outbox, idempotency, agregat

-- Audit faqat qo'shiladi: UPDATE/DELETE trigger bilan taqiqlangan (TZ 6.5).
CREATE TABLE audit_log (
  tenant_id uuid NOT NULL,
  id        uuid NOT NULL DEFAULT uuid_v7(),
  at        timestamptz NOT NULL DEFAULT now(),
  user_id   uuid,
  action    text NOT NULL,
  entity    text NOT NULL,
  entity_id uuid,
  data      jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX audit_time ON audit_log (tenant_id, at DESC);

CREATE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log faqat qo''shiladi';
END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_immutable();

-- Outbox: biznes tranzaksiyasi bilan birga yoziladigan hodisalar (TZ 9.6, 3-qoida).
-- Worker ularni o'qib navbatga (BullMQ, keyinchalik Kafka) uzatadi.
CREATE TABLE outbox (
  id           bigserial PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  topic        text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX outbox_pending ON outbox (id) WHERE processed_at IS NULL;

CREATE TABLE idempotency_keys (
  tenant_id    uuid NOT NULL,
  key          text NOT NULL CHECK (length(key) BETWEEN 8 AND 100),
  user_id      uuid,
  request_hash text NOT NULL,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)
);

CREATE TABLE daily_stats (
  tenant_id   uuid NOT NULL,
  day         date NOT NULL,
  revenue     bigint NOT NULL DEFAULT 0,
  profit      bigint NOT NULL DEFAULT 0,
  sales_count int NOT NULL DEFAULT 0,
  by_payment  jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, day)
);

-- ---------------------------------------------------------------- Row Level Security

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','devices','sessions','products','barcodes','customers',
    'sales','sale_items','purchases','purchase_items','stock_moves','payments',
    'audit_log','outbox','idempotency_keys','daily_stats']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', t);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants USING (id = app_tenant());

-- ---------------------------------------------------------------- huquqlar

GRANT SELECT, UPDATE (name, timezone) ON tenants TO app_user;
GRANT SELECT, INSERT, UPDATE ON users, devices, sessions, products, customers,
  sales, purchases, idempotency_keys TO app_user;
GRANT SELECT, INSERT, DELETE ON barcodes TO app_user;
GRANT SELECT, INSERT ON sale_items, purchase_items, stock_moves, payments, audit_log TO app_user;
GRANT INSERT ON outbox TO app_user;
GRANT USAGE ON SEQUENCE outbox_id_seq TO app_user;
GRANT SELECT ON daily_stats TO app_user;

GRANT SELECT, UPDATE ON outbox TO app_worker;
GRANT SELECT ON tenants, sales TO app_worker;
GRANT SELECT, INSERT, UPDATE ON daily_stats TO app_worker;
