-- Phase 3 (phase3plan.md section 4): database roles and row-level security on seller-owned tables.
-- Design and how requests set the scope: docs/adr/019-row-level-security.md and packages/db/src/scope.ts.
--
-- Roles (no passwords here: the deploy sets LOGIN and passwords, infra/postgres/roles.sql):
--   app_rw             DML only, never BYPASSRLS, never a table owner. Seller requests always run as it.
--   worker             same rights as app_rw, its own login and limits.
--   readonly_analytics read-only, only the masked views in schema "analytics".
-- The table owner (the migrator in production) runs migrations.

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_rw', 'worker', 'readonly_analytics'] LOOP
    BEGIN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE', r);
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; -- created by an earlier run or another database
    END;
  END LOOP;
END $$;

-- The connecting user may switch to app_rw (seller requests do SET ROLE app_rw).
DO $$ BEGIN EXECUTE format('GRANT app_rw TO %I', current_user); EXCEPTION WHEN others THEN NULL; END $$;

GRANT USAGE ON SCHEMA public TO app_rw, worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw, worker;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO app_rw, worker;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_rw, worker;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw, worker;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO app_rw, worker;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO app_rw, worker;

-- The audit log is append-only for the application (the triggers from 0016 also refuse it for everyone).
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM app_rw, worker;
-- Money and stock history stay append-only too.
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM app_rw, worker;

-- Limits per role (take effect when the role logs in directly, as in production).
ALTER ROLE app_rw SET statement_timeout = '15s';
ALTER ROLE app_rw SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE app_rw SET lock_timeout = '5s';
ALTER ROLE worker SET statement_timeout = '120s';
ALTER ROLE worker SET idle_in_transaction_session_timeout = '120s';
ALTER ROLE readonly_analytics SET statement_timeout = '60s';
ALTER ROLE readonly_analytics SET default_transaction_read_only = on;

-- Who is asking. 'service' = trusted application code (customer, admin, worker, system), set on every pooled
-- connection; 'seller' + app.seller_id = one shop; anything else = no seller-owned rows at all.
CREATE OR REPLACE FUNCTION tb_rls_service() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.role', true), '') = 'service'
$$;
CREATE OR REPLACE FUNCTION tb_rls_seller() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN current_setting('app.role', true) = 'seller'
    THEN nullif(current_setting('app.seller_id', true), '')::uuid END
$$;

-- Tables with the shop's id on the row.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stores', 'seller_orders', 'payouts', 'payout_holds', 'seller_payout_accounts',
                           'seller_kyc_documents', 'seller_members', 'invoices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tb_shop ON %I', t);
    EXECUTE format(
      'CREATE POLICY tb_shop ON %I USING (tb_rls_service() OR seller_id = tb_rls_seller()) WITH CHECK (tb_rls_service() OR seller_id = tb_rls_seller())',
      t);
  END LOOP;
END $$;

-- Tables that belong to a shop through a parent row. The parent is itself limited, so "in (select id from parent)"
-- is exactly the shop's own rows.
DO $$
DECLARE spec text[];
BEGIN
  FOREACH spec SLICE 1 IN ARRAY ARRAY[
    ARRAY['products', 'store_id', 'stores'],
    ARRAY['promotions', 'store_id', 'stores'],
    ARRAY['product_variants', 'product_id', 'products'],
    ARRAY['reviews', 'product_id', 'products'],
    ARRAY['inventory', 'variant_id', 'product_variants'],
    ARRAY['order_items', 'seller_order_id', 'seller_orders'],
    ARRAY['returns', 'seller_order_id', 'seller_orders']
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', spec[1]);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', spec[1]);
    EXECUTE format('DROP POLICY IF EXISTS tb_shop ON %I', spec[1]);
    EXECUTE format(
      'CREATE POLICY tb_shop ON %I USING (tb_rls_service() OR %I IN (SELECT id FROM %I)) WITH CHECK (tb_rls_service() OR %I IN (SELECT id FROM %I))',
      spec[1], spec[2], spec[3], spec[2], spec[3]);
  END LOOP;
END $$;

-- Read-only reporting without personal data.
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE OR REPLACE VIEW analytics.daily_sales AS
  SELECT date_trunc('day', so.created_at) AS day, so.store_id, so.status, count(*) AS orders, sum(so.total_paise) AS total_paise
  FROM seller_orders so GROUP BY 1, 2, 3;
CREATE OR REPLACE VIEW analytics.products AS
  SELECT p.id, p.store_id, p.category_id, p.status, p.created_at FROM products p;
-- The views read the tables with the owner's rights, which FORCE ROW LEVEL SECURITY still limits: the analytics
-- login is trusted (it can only reach these views), the others start trusted from the application's pool settings.
ALTER ROLE readonly_analytics SET app.role = 'service';
ALTER ROLE worker SET app.role = 'service';
GRANT USAGE ON SCHEMA analytics TO readonly_analytics;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO readonly_analytics;
