-- Rollback for migration 011: removes the public location function. No data is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_owner') THEN
    SET LOCAL ROLE tutorlink_owner;
  END IF;
END $role$;

DROP FUNCTION public.get_public_tutor_locations(bigint[]);
COMMIT;
