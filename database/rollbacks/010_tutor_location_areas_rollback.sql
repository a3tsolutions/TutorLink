-- Rollback for migration 010. Data saved only in tutor_location_areas is lost.
-- Fails (and changes nothing) if a localities row added by 010 is referenced by legacy tables,
-- or if a tutor-home profile created after 010 has no home_locality_id.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_owner') THEN
    SET LOCAL ROLE tutorlink_owner;
  END IF;
END $role$;

DO $restore$
DECLARE r record;
BEGIN
  FOR r IN SELECT definition FROM public.migration_010_backup WHERE name <> 'max_locality_id' LOOP
    EXECUTE r.definition;
  END LOOP;
END $restore$;

DROP TABLE public.tutor_location_areas;
DROP FUNCTION public.fn_tutor_home_area_review();
DROP TABLE public.service_areas;
DELETE FROM public.localities
 WHERE is_listed AND locality_id > (SELECT definition::bigint FROM public.migration_010_backup WHERE name = 'max_locality_id');
ALTER TABLE public.localities DROP CONSTRAINT uq_localities_id_city;
ALTER TABLE public.localities DROP COLUMN is_listed;
ALTER TABLE public.tutor_profiles ADD CONSTRAINT chk_tutor_home_locality_required
  CHECK ((NOT offers_tutor_home_tuition) OR (home_locality_id IS NOT NULL));
DROP TABLE public.migration_010_backup;
COMMIT;
