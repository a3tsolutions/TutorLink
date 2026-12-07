-- Rollback for migration 012. WARNING: dropping the column deletes every tutor's saved gender. Export it first if needed:
--   SELECT tutor_id, gender FROM public.tutor_profiles WHERE gender IS NOT NULL;
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_owner') THEN
    SET LOCAL ROLE tutorlink_owner;
  END IF;
END $role$;

DROP FUNCTION public.get_public_tutor_genders(bigint[]);
DROP TRIGGER trg_tutor_profiles_z_gender_required ON public.tutor_profiles;
DROP FUNCTION public.fn_tutor_gender_required();
ALTER TABLE public.tutor_profiles DROP CONSTRAINT chk_tutor_gender_values;
ALTER TABLE public.tutor_profiles DROP COLUMN gender;
COMMIT;
