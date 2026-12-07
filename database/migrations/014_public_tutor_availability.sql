-- Migration 014: public read of tutors' active weekly availability slots, for the "time of day" search filter.
-- Read-only: adds one function, changes no table. Published tutors only (same rule as get_public_tutor_genders).
-- Public read goes through a SECURITY DEFINER function because the public role cannot read tables.
-- Times are returned as "HH:MM:SS" text so the API sends them exactly as get_public_tutor_profile does.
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
  IF to_regclass('public.public_tutor_search') IS NULL THEN
    RAISE EXCEPTION 'Migration 014 precondition failed: public_tutor_search is missing';
  END IF;
  IF to_regclass('public.tutor_availability') IS NULL THEN
    RAISE EXCEPTION 'Migration 014 precondition failed: tutor_availability is missing';
  END IF;
END $preflight$;

CREATE FUNCTION public.get_public_tutor_availability(p_tutor_ids bigint[])
RETURNS TABLE (tutor_id bigint, day_of_week integer, start_time text, end_time text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  IF p_tutor_ids IS NULL OR cardinality(p_tutor_ids) > 100 THEN
    RAISE EXCEPTION 'Provide between 0 and 100 tutor ids' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
  SELECT a.tutor_id, a.day_of_week::integer, a.start_time::text, a.end_time::text
    FROM public.tutor_availability a
    JOIN public.public_tutor_search v ON v.tutor_id = a.tutor_id
   WHERE a.tutor_id = ANY (p_tutor_ids)
     AND a.is_active
   ORDER BY a.tutor_id, a.day_of_week, a.start_time;
END $$;

REVOKE ALL ON FUNCTION public.get_public_tutor_availability(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_tutor_availability(bigint[]) TO tutorlink_backend;
GRANT EXECUTE ON FUNCTION public.get_public_tutor_availability(bigint[]) TO tutorlink_public_reader;
COMMIT;
