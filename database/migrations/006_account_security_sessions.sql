-- Account security state: revocable browser sessions, single-use email actions and verified email timestamps.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$ BEGIN
  IF to_regclass('public.users') IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_backend'
  ) THEN RAISE EXCEPTION 'Migration 006: expected public.users and tutorlink_backend'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='email_verified_at')
     OR to_regclass('public.user_sessions') IS NOT NULL OR to_regclass('public.email_action_tokens') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 006: one or more target objects already exist';
  END IF;
END $$;

ALTER TABLE public.users ADD COLUMN email_verified_at timestamptz;

CREATE TABLE public.user_sessions (
  session_id uuid PRIMARY KEY,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX ix_user_sessions_user_live ON public.user_sessions(user_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX ix_user_sessions_expiry ON public.user_sessions(expires_at);

CREATE TABLE public.email_action_tokens (
  token_id uuid PRIMARY KEY,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('verify_email', 'password_reset')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX ix_email_action_tokens_live ON public.email_action_tokens(user_id, action, expires_at) WHERE used_at IS NULL;
CREATE INDEX ix_email_action_tokens_expiry ON public.email_action_tokens(expires_at);

REVOKE ALL ON TABLE public.user_sessions, public.email_action_tokens FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_sessions, public.email_action_tokens TO tutorlink_backend;
GRANT UPDATE (email_verified_at) ON TABLE public.users TO tutorlink_backend;

DO $$ BEGIN
  IF NOT has_table_privilege('tutorlink_backend','public.user_sessions','SELECT,INSERT,UPDATE,DELETE')
     OR NOT has_table_privilege('tutorlink_backend','public.email_action_tokens','SELECT,INSERT,UPDATE,DELETE')
     OR EXISTS (SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
                 WHERE c.oid IN ('public.user_sessions'::regclass,'public.email_action_tokens'::regclass) AND a.grantee=0) THEN
    RAISE EXCEPTION 'Migration 006 postcondition: required ACLs not established';
  END IF;
END $$;
COMMIT;
