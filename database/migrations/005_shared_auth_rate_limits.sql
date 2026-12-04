-- Migration 005: shared PostgreSQL rate-limit events for login, registration, and password reset.
-- Apply to a disposable restored database first. The final deployment dump must include this table.
-- Email/IP keys are stored only as HMAC-SHA256 digests; each row records one failed login or registration attempt.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $m005_pre$
BEGIN
  IF to_regclass('public.auth_rate_limit_events') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 005: public.auth_rate_limit_events already exists; inspect it before proceeding';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_backend') THEN
    RAISE EXCEPTION 'Migration 005: tutorlink_backend role does not exist';
  END IF;
END
$m005_pre$;

CREATE TABLE public.auth_rate_limit_events (
  attempt_id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('login_email', 'login_ip', 'register_ip', 'password_reset_email', 'password_reset_ip')),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32),
  attempted_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX ix_auth_rate_limit_events_key_time
  ON public.auth_rate_limit_events (scope, key_hash, attempted_at);
CREATE INDEX ix_auth_rate_limit_events_time
  ON public.auth_rate_limit_events (attempted_at);

REVOKE ALL ON TABLE public.auth_rate_limit_events FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE public.auth_rate_limit_events TO tutorlink_backend;

DO $m005_post$
BEGIN
  IF NOT (has_table_privilege('tutorlink_backend', 'public.auth_rate_limit_events', 'SELECT')
      AND has_table_privilege('tutorlink_backend', 'public.auth_rate_limit_events', 'INSERT')
      AND has_table_privilege('tutorlink_backend', 'public.auth_rate_limit_events', 'DELETE')) THEN
    RAISE EXCEPTION 'Migration 005 postcondition: tutorlink_backend is missing required event-table privileges';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
     WHERE c.oid = 'public.auth_rate_limit_events'::regclass AND a.grantee = 0
  ) THEN
    RAISE EXCEPTION 'Migration 005 postcondition: PUBLIC must not read rate-limit events';
  END IF;
END
$m005_post$;

COMMIT;
