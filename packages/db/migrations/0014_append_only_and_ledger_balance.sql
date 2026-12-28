-- Database guards from phase1plan.md section 4 (gaps P13, docs/adr/013-database-guards.md).
--
-- 1. Money and history tables are append-only: UPDATE, DELETE and TRUNCATE are refused for every role the app
--    uses. A mistake is corrected by a new row (a reversing journal entry, a new status row), never by an edit.
-- 2. Every journal entry balances: at commit, its ledger lines' debits equal its credits and it has at least two
--    lines. Deferred, so an entry and its lines can be written one statement at a time inside one transaction.

CREATE OR REPLACE FUNCTION tb_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation', HINT = 'Add a correcting row instead of changing history.';
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_logs', 'journal_entries', 'ledger_lines', 'order_status_history', 'inventory_movements', 'price_history'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION tb_append_only()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION tb_append_only()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- TG_ARGV[0] names the column holding the journal entry id on the table the trigger is on.
CREATE OR REPLACE FUNCTION tb_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  lines int;
  debit bigint;
  credit bigint;
BEGIN
  SELECT count(*), coalesce(sum(debit_paise), 0), coalesce(sum(credit_paise), 0)
    INTO lines, debit, credit
    FROM ledger_lines WHERE entry_id = entry;
  IF lines < 2 OR debit <> credit THEN
    RAISE EXCEPTION 'journal entry % is not balanced: debit % paise, credit % paise, % line(s)', entry, debit, credit, lines
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tb_journal_balanced('id');
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_lines_balanced AFTER INSERT ON ledger_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tb_journal_balanced('entry_id');
