-- Rollar (bir marta, superuser bilan). Parollarni prod'da Secret Manager'dan bering.
-- app_owner  : jadvallar egasi, migratsiyalar. BYPASSRLS faqat SECURITY DEFINER kirish funksiyalari uchun.
-- app_user   : API. RLS majburiy, BYPASSRLS yo'q, DDL huquqi yo'q.
-- app_worker : worker. outbox va agregatlar uchun barcha mijozlar bo'ylab o'qiydi.
-- app_system : API'ning tizim so'rovlari (Payme/Click webhook, super-admin). Faqat aniq funksiyalar, jadvallarga huquq yo'q.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_owner') THEN
    CREATE ROLE app_owner LOGIN PASSWORD 'owner_parol' BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'user_parol' NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_worker') THEN
    CREATE ROLE app_worker LOGIN PASSWORD 'worker_parol' BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_system') THEN
    CREATE ROLE app_system LOGIN PASSWORD 'system_parol' NOBYPASSRLS;
  END IF;
END $$;

SELECT 'CREATE DATABASE biznes OWNER app_owner'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'biznes')\gexec

ALTER DATABASE biznes OWNER TO app_owner;
\connect biznes
ALTER SCHEMA public OWNER TO app_owner;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_user, app_worker, app_system;
