-- Production Postgres settings for the 8 GB launch server, shared with the apps (phase4plan.md sections 2.1, 3.1).
-- Applied by the Kamal pre-deploy hook with ALTER SYSTEM (kept in the data volume's postgresql.auto.conf), so a
-- rebuilt server gets the same settings. Safe to run again. Settings marked (restart) take effect only after
--   ssh deploy@SERVER docker restart neikart-api-postgres
-- which the hook does by itself when one of them changed.
-- Per-role limits (statement and idle-in-transaction timeouts) live in migration 0022.

\set ON_ERROR_STOP on
ALTER SYSTEM SET shared_buffers = '1536MB';                 -- (restart)
ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements'; -- (restart) weekly slow-query review
ALTER SYSTEM SET effective_cache_size = '4GB';
ALTER SYSTEM SET work_mem = '16MB';
ALTER SYSTEM SET maintenance_work_mem = '256MB';
ALTER SYSTEM SET random_page_cost = 1.1;                    -- NVMe
ALTER SYSTEM SET effective_io_concurrency = 200;
ALTER SYSTEM SET wal_compression = 'zstd';
ALTER SYSTEM SET checkpoint_completion_target = 0.9;
ALTER SYSTEM SET max_wal_size = '2GB';
ALTER SYSTEM SET log_min_duration_statement = '500ms';      -- slow queries go to the journald log
ALTER SYSTEM SET log_lock_waits = on;
ALTER SYSTEM SET log_temp_files = '16MB';
ALTER SYSTEM SET password_encryption = 'scram-sha-256';
ALTER SYSTEM SET timezone = 'UTC';
SELECT pg_reload_conf();
