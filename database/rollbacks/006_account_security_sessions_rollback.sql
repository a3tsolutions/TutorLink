-- Rollback 006. Revoke migration-added grants and remove only migration 006 objects.
BEGIN;
SET LOCAL lock_timeout = '5s';
REVOKE UPDATE (email_verified_at) ON TABLE public.users FROM tutorlink_backend;
DROP TABLE public.email_action_tokens;
DROP TABLE public.user_sessions;
ALTER TABLE public.users DROP COLUMN email_verified_at;
COMMIT;
