-- Restore the Migration 001 function body without the serialization lock.
BEGIN;
SET LOCAL lock_timeout = '5s';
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
    FROM public.users WHERE user_id = v_id;

  IF v_role IS DISTINCT FROM 'admin' OR v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'User % is not an active admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;
COMMIT;
