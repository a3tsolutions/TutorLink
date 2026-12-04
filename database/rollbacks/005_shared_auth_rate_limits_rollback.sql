-- Rollback for Migration 005. This removes only the ephemeral rate-limit counters and their index.
-- Do not run unless the application has first been rolled back to code that no longer uses the table.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $m005_rollback$
BEGIN
  IF to_regclass('public.auth_rate_limit_events') IS NULL THEN
    RAISE EXCEPTION 'Rollback 005: public.auth_rate_limit_events is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
     WHERE c.oid = 'public.auth_rate_limit_events'::regclass
       AND pg_get_userbyid(c.relowner) = current_user
  ) THEN
    RAISE EXCEPTION 'Rollback 005: current user does not own public.auth_rate_limit_events';
  END IF;
END
$m005_rollback$;

DROP TABLE public.auth_rate_limit_events;
COMMIT;
