-- Migration 001: require an ACTIVE admin in fn_require_admin()
--
-- Problem: fn_require_admin() (used by trg_profile_moderation_admin, trg_review_moderation_admin and
-- trg_verification_admin) checked only users.role = 'admin'. A suspended admin id therefore passed the trigger, unlike
-- assert_admin_user(), which already requires account_status = 'active'.
--
-- Change (this one function body only):
--   * the admin must exist, have role 'admin' AND account_status 'active';
--   * a NULL admin id is accepted ONLY for a PENDING verification_records row (a pending review has no reviewer);
--     everywhere else a NULL id is refused with check_violation (previously it passed the trigger and failed later on
--     NOT NULL (23502), which the API does not map);
--   * public.users is schema-qualified.
--
-- Unchanged: function name, signature, owner, SECURITY INVOKER, privileges, the three trigger definitions, every table
-- and constraint, and the SQLSTATE (check_violation, which the API maps to 422 and the integration tests expect).
-- CREATE OR REPLACE keeps the function's owner and ACL.
--
-- Known residual limitation (NOT closed here, by decision): the check reads users without a row lock, so an admin
-- suspended by a transaction that commits between this check and the moderation INSERT/UPDATE committing is not
-- prevented. The API layer already refuses suspended admins; this migration closes the database-level gap for ids that
-- are suspended when the statement runs.
--
-- Run as the owner of the function (postgres in the documented schema). Rollback:
--   database/rollbacks/001_admin_authorization_active_status_rollback.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

-- Refuse to run against the wrong schema.
DO $$
DECLARE v_callers integer;
BEGIN
  IF to_regprocedure('public.fn_require_admin()') IS NULL THEN
    RAISE EXCEPTION 'Migration 001: public.fn_require_admin() does not exist';
  END IF;
  SELECT count(*) INTO v_callers
    FROM pg_trigger t
   WHERE t.tgfoid = 'public.fn_require_admin()'::regprocedure AND NOT t.tgisinternal;
  IF v_callers <> 3 THEN
    RAISE EXCEPTION 'Migration 001: expected 3 triggers using fn_require_admin(), found %', v_callers;
  END IF;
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
    FROM public.users WHERE user_id = v_id;

  IF v_role IS DISTINCT FROM 'admin' OR v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'User % is not an active admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

COMMIT;
