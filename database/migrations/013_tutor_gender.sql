-- Migration 013: tutor Gender (Male / Female / Other). Mandatory before a profile is submitted, shown publicly.
-- Existing tutors keep NULL (no gender is guessed); the database refuses to move a profile into pending_review or
-- published without one, so every tutor must choose it at their next submission.
-- Public read goes through a SECURITY DEFINER function because the public role cannot read tables.
-- Independent of migrations 010/011 except for using the same role conventions.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_owner') THEN
    SET LOCAL ROLE tutorlink_owner;
  END IF;
END $role$;

DO $preflight$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'tutor_profiles' AND column_name = 'gender') THEN
    RAISE EXCEPTION 'Migration 012 precondition failed: tutor_profiles.gender already exists';
  END IF;
  IF to_regclass('public.public_tutor_search') IS NULL THEN
    RAISE EXCEPTION 'Migration 012 precondition failed: public_tutor_search is missing';
  END IF;
END $preflight$;

ALTER TABLE public.tutor_profiles ADD COLUMN gender character varying(10);
ALTER TABLE public.tutor_profiles
  ADD CONSTRAINT chk_tutor_gender_values CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Other'));

-- A profile cannot enter pending_review or published without a gender. Named so it fires AFTER trg_tutor_profile_guard,
-- which is the trigger that may move an edited published profile back to pending_review.
CREATE FUNCTION public.fn_tutor_gender_required() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.gender IS NULL
     AND NEW.profile_status IN ('pending_review', 'published')
     AND (TG_OP = 'INSERT' OR OLD.profile_status IS DISTINCT FROM NEW.profile_status) THEN
    RAISE EXCEPTION 'Gender is required before a profile can be submitted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'chk_tutor_gender_required';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_tutor_profiles_z_gender_required
  BEFORE INSERT OR UPDATE ON public.tutor_profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_tutor_gender_required();

-- Published tutors only (the view already limits to published profiles with an active account).
CREATE FUNCTION public.get_public_tutor_genders(p_tutor_ids bigint[])
RETURNS TABLE (tutor_id bigint, gender text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  IF p_tutor_ids IS NULL OR cardinality(p_tutor_ids) > 100 THEN
    RAISE EXCEPTION 'Provide between 0 and 100 tutor ids' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
  SELECT p.tutor_id, p.gender::text
    FROM public.tutor_profiles p
    JOIN public.public_tutor_search v ON v.tutor_id = p.tutor_id
   WHERE p.tutor_id = ANY (p_tutor_ids);
END $$;

REVOKE ALL ON FUNCTION public.fn_tutor_gender_required() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_tutor_genders(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_tutor_genders(bigint[]) TO tutorlink_backend;
GRANT EXECUTE ON FUNCTION public.get_public_tutor_genders(bigint[]) TO tutorlink_public_reader;
COMMIT;
