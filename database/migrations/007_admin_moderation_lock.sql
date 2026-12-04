-- Serialize moderation authorization with any account suspension UPDATE on the same admin row.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF to_regprocedure('public.fn_require_admin()') IS NULL OR (
    SELECT count(*) FROM pg_trigger WHERE tgfoid='public.fn_require_admin()'::regprocedure AND NOT tgisinternal
  ) <> 3 THEN RAISE EXCEPTION 'Migration 007: expected fn_require_admin() with its three existing triggers'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.fn_require_admin()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_id     BIGINT;
  v_role   VARCHAR(20);
  v_status VARCHAR(20);
BEGIN
  v_id := (to_jsonb(NEW) ->> TG_ARGV[0])::bigint;

  IF v_id IS NULL THEN
    -- Only a PENDING verification record legitimately has no reviewer.
    IF TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'verification_records'
       AND (to_jsonb(NEW) ->> 'status') = 'pending' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An active admin is required for this operation'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT role, account_status INTO v_role, v_status
    FROM public.users WHERE user_id = v_id FOR UPDATE;

  IF v_role IS DISTINCT FROM 'admin' OR v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'User % is not an active admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;
COMMIT;
