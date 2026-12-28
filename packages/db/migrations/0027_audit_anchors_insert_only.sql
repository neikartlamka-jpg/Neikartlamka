-- Audit chain anchors are insert-only, like audit_logs: the app's roles can't change or remove them, and a trigger
-- refuses UPDATE and DELETE for everyone (even the owner role), so only a superuser dropping the trigger could.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_anchors FROM app_rw;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worker') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_anchors FROM worker;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION tb_audit_anchors_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit anchors cannot be changed or removed' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_anchors_frozen BEFORE UPDATE OR DELETE ON audit_anchors
  FOR EACH ROW EXECUTE FUNCTION tb_audit_anchors_frozen();
