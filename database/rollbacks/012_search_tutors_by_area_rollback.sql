-- Rollback for migration 012. Deploy the previous backend first, or searches will fail while the function is missing.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_owner') THEN
    SET LOCAL ROLE tutorlink_owner;
  END IF;
END $role$;

DROP FUNCTION public.search_tutors_by_area(text, text, bigint, bigint, bigint, bigint, bigint, numeric);
COMMIT;
