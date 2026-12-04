-- Rollback for migration 001_admin_authorization_active_status.sql
--
-- Restores the ORIGINAL fn_require_admin() body exactly as in database/tutorlink_db_schema_only.sql:
-- role-only check, NULL id accepted, unqualified users table, same SQLSTATE.
-- Rolling back reopens the suspended-admin gap at the trigger level (the API guards still apply).
-- CREATE OR REPLACE keeps owner and ACL; no trigger, table or privilege is touched.
-- Run as the owner of the function.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regprocedure('public.fn_require_admin()') IS NULL THEN
    RAISE EXCEPTION 'Rollback 001: public.fn_require_admin() does not exist';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_require_admin()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE v_id BIGINT; v_role VARCHAR(20);
BEGIN
  v_id := (to_jsonb(NEW) ->> TG_ARGV[0])::bigint;
  IF v_id IS NULL THEN RETURN NEW; END IF;
  SELECT role INTO v_role FROM users WHERE user_id = v_id;
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'User % is not an admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
