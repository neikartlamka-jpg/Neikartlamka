-- One-time production setup of the database logins (phase3plan.md section 8 "Database", ADR 019).
-- Run as the owner (POSTGRES_USER) AFTER the first migration (0022 creates the roles without logins):
--
--   psql "$MIGRATE_DATABASE_URL" -v app_rw_password="$(openssl rand -hex 24)" \
--        -v worker_password="$(openssl rand -hex 24)" -v analytics_password="$(openssl rand -hex 24)" \
--        -f infra/postgres/roles.sql
--
-- Then store the three URLs as Kamal secrets (never in git):
--   DATABASE_URL          postgres://app_rw:<app_rw_password>@neikart-api-postgres:5432/neikart?sslmode=...   (api role)
--   DATABASE_URL          postgres://worker:<worker_password>@...                                              (worker role env)
--   MIGRATE_DATABASE_URL  postgres://neikart:<POSTGRES_PASSWORD>@...                                           (pre-deploy hook only)
-- Re-running it rotates the passwords.

\set ON_ERROR_STOP on
ALTER ROLE app_rw LOGIN PASSWORD :'app_rw_password' CONNECTION LIMIT 60;
ALTER ROLE worker LOGIN PASSWORD :'worker_password' CONNECTION LIMIT 20;
ALTER ROLE readonly_analytics LOGIN PASSWORD :'analytics_password' CONNECTION LIMIT 5;

-- The job queue (pg-boss) lives in its own schema, owned by the worker; the API only reads it for the admin
-- System page.
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION worker;
-- pg-boss runs "CREATE SCHEMA IF NOT EXISTS pgboss" on start, and Postgres checks CREATE on the database before it
-- sees the schema already exists ("permission denied for database"), so the worker needs that one privilege.
DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO worker', current_database()); END $$;
GRANT USAGE ON SCHEMA pgboss TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE worker IN SCHEMA pgboss GRANT SELECT ON TABLES TO app_rw;
GRANT SELECT ON ALL TABLES IN SCHEMA pgboss TO app_rw;

-- Nobody but the owner creates objects in public.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Record schema and role changes (pgaudit is loaded by the server config: shared_preload_libraries = 'pgaudit').
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pgaudit') THEN
    CREATE EXTENSION IF NOT EXISTS pgaudit;
    EXECUTE format('ALTER DATABASE %I SET pgaudit.log = %L', current_database(), 'ddl, role');
  END IF;
END $$;
