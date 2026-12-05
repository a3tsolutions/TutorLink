-- Migration 011: public read of a tutor's location areas, including the optional Specific Area / Landmark.
-- Product decision (2026-12-05): the Service Area, Locality and Specific Area are all shown on public profiles and cards.
-- The public role cannot read tables, so this is a SECURITY DEFINER function. Requires migration 010.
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
  IF to_regclass('public.tutor_location_areas') IS NULL THEN
    RAISE EXCEPTION 'Migration 011 precondition failed: apply migration 010 first';
  END IF;
  IF to_regprocedure('public.get_public_tutor_locations(bigint[])') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 011 precondition failed: function already exists';
  END IF;
END $preflight$;

-- Only published tutors with an active account, and only for the teaching modes the tutor currently offers.
CREATE FUNCTION public.get_public_tutor_locations(p_tutor_ids bigint[])
RETURNS TABLE (tutor_id bigint, mode text, service_area text, locality_id bigint, locality_name text, specific_area text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  IF p_tutor_ids IS NULL OR cardinality(p_tutor_ids) > 100 THEN
    RAISE EXCEPTION 'Provide between 0 and 100 tutor ids' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
  SELECT a.tutor_id, a.mode::text, a.service_area::text, a.locality_id, l.locality_name::text, a.specific_area::text
    FROM public.tutor_location_areas a
    JOIN public.public_tutor_search v ON v.tutor_id = a.tutor_id
    LEFT JOIN public.localities l ON l.locality_id = a.locality_id
   WHERE a.tutor_id = ANY (p_tutor_ids)
     AND ((a.mode = 'home' AND v.offers_home_tuition) OR (a.mode = 'tutor_home' AND v.offers_tutor_home_tuition))
   ORDER BY a.tutor_id, a.mode, a.service_area;
END $$;

REVOKE ALL ON FUNCTION public.get_public_tutor_locations(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_tutor_locations(bigint[]) TO tutorlink_backend;
GRANT EXECUTE ON FUNCTION public.get_public_tutor_locations(bigint[]) TO tutorlink_public_reader;
COMMIT;
