-- Migration 012: search tutors by Region (service area) with an optional Locality, or with no place at all.
-- Product decision (2026-12-06): no search filter is mandatory. A parent may pick only a Region (every tutor of that Region is
-- listed, whether or not the tutor chose a Locality), a Region plus a Locality, or no place at all. A Locality only makes sense
-- inside its Region.
-- search_tutors() is left untouched (the old signature keeps working); this adds search_tutors_by_area(), which the backend
-- calls instead. Filters, columns and ordering are the same as search_tutors() as defined after migration 010.
-- Requires migration 010. Apply this BEFORE deploying the backend change that calls it.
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
  IF to_regclass('public.tutor_location_areas') IS NULL OR to_regclass('public.service_areas') IS NULL THEN
    RAISE EXCEPTION 'Migration 012 precondition failed: apply migration 010 first';
  END IF;
  IF to_regprocedure('public.search_tutors_by_area(text,text,bigint,bigint,bigint,bigint,bigint,numeric)') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 012 precondition failed: function already exists';
  END IF;
END $preflight$;

CREATE FUNCTION public.search_tutors_by_area(
  p_mode text,
  p_service_area text DEFAULT NULL::text,
  p_locality_id bigint DEFAULT NULL::bigint,
  p_subject_id bigint DEFAULT NULL::bigint,
  p_board_id bigint DEFAULT NULL::bigint,
  p_grade_id bigint DEFAULT NULL::bigint,
  p_language_id bigint DEFAULT NULL::bigint,
  p_max_distance_km numeric DEFAULT 3)
RETURNS TABLE(tutor_id bigint, full_name character varying, bio text, qualifications_summary text, experience_years numeric,
              photo_url text, offers_home_tuition boolean, offers_online_tuition boolean, time_zone character varying,
              review_count integer, avg_rating numeric, offers_tutor_home_tuition boolean, home_locality_id bigint,
              home_locality_name character varying, distance_km numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_lat  NUMERIC;
  v_lon  NUMERIC;
  v_area VARCHAR;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('home','online','tutor_home') THEN
    RAISE EXCEPTION 'Search mode must be home, online or tutor_home' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_mode = 'tutor_home' AND (p_max_distance_km IS NULL OR p_max_distance_km < 0 OR p_max_distance_km > 10) THEN
    RAISE EXCEPTION 'Maximum distance must be between 0 and 10 km' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Online lessons have no place. For the in-person modes the place is optional: a Locality (which brings its own Region),
  -- a Region alone, or nothing (every tutor who offers that mode).
  IF p_mode <> 'online' THEN
    IF p_locality_id IS NOT NULL THEN
      SELECT l.latitude, l.longitude, l.city INTO v_lat, v_lon, v_area
        FROM localities l WHERE l.locality_id = p_locality_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Unknown locality %', p_locality_id USING ERRCODE = 'invalid_parameter_value';
      END IF;
      IF p_service_area IS NOT NULL AND p_service_area <> v_area THEN
        RAISE EXCEPTION 'That locality is not in the chosen region' USING ERRCODE = 'invalid_parameter_value';
      END IF;
    ELSIF nullif(btrim(p_service_area), '') IS NOT NULL THEN
      v_area := btrim(p_service_area);
      IF NOT EXISTS (SELECT 1 FROM service_areas s WHERE s.service_area = v_area) THEN
        RAISE EXCEPTION 'Unknown region %', v_area USING ERRCODE = 'invalid_parameter_value';
      END IF;
    END IF;
  END IF;

  RETURN QUERY
  SELECT v.tutor_id, v.full_name, v.bio, v.qualifications_summary, v.experience_years, v.photo_url,
         v.offers_home_tuition, v.offers_online_tuition, v.time_zone, v.review_count, v.avg_rating,
         v.offers_tutor_home_tuition, v.home_locality_id, v.home_locality_name, d.distance_km
    FROM public_tutor_search v
    LEFT JOIN localities hl ON hl.locality_id = v.home_locality_id
    CROSS JOIN LATERAL (
      -- A distance exists only for a tutor-home search from a chosen Locality.
      SELECT CASE
               WHEN p_mode <> 'tutor_home' OR p_locality_id IS NULL THEN NULL::numeric
               WHEN v.home_locality_id = p_locality_id THEN 0::numeric
               WHEN v_lat IS NOT NULL AND hl.latitude IS NOT NULL AND hl.city = v_area
                 THEN fn_distance_km(v_lat, v_lon, hl.latitude, hl.longitude)
             END AS distance_km
    ) d
   WHERE (
           (p_mode = 'home' AND v.offers_home_tuition AND EXISTS (
              SELECT 1 FROM tutor_location_areas sa
               WHERE sa.tutor_id = v.tutor_id AND sa.mode = 'home'
                 AND (v_area IS NULL OR sa.service_area = v_area)
                 AND (p_locality_id IS NULL OR sa.locality_id IS NULL OR sa.locality_id = p_locality_id)))
        OR (p_mode = 'online' AND v.offers_online_tuition)
        OR (p_mode = 'tutor_home' AND v.offers_tutor_home_tuition AND (
              CASE
                WHEN p_locality_id IS NOT NULL THEN
                  d.distance_km <= p_max_distance_km
                  OR (v.home_locality_id IS NULL AND EXISTS (
                        SELECT 1 FROM tutor_location_areas ta
                         WHERE ta.tutor_id = v.tutor_id AND ta.mode = 'tutor_home' AND ta.service_area = v_area))
                ELSE EXISTS (
                        SELECT 1 FROM tutor_location_areas ta
                         WHERE ta.tutor_id = v.tutor_id AND ta.mode = 'tutor_home'
                           AND (v_area IS NULL OR ta.service_area = v_area))
              END))
         )
     AND ( (p_subject_id IS NULL AND p_board_id IS NULL AND p_grade_id IS NULL)
           OR EXISTS (SELECT 1 FROM tutor_offerings o
                       WHERE o.tutor_id = v.tutor_id
                         AND (p_subject_id IS NULL OR o.subject_id = p_subject_id)
                         AND (p_board_id IS NULL OR o.board_id = p_board_id)
                         AND (p_grade_id IS NULL OR o.grade_id = p_grade_id)) )
     AND ( p_language_id IS NULL
           OR EXISTS (SELECT 1 FROM tutor_teaching_languages tl
                       WHERE tl.tutor_id = v.tutor_id AND tl.language_id = p_language_id) )
   ORDER BY d.distance_km NULLS LAST, v.avg_rating DESC NULLS LAST, v.review_count DESC, v.tutor_id;
END $function$;

REVOKE ALL ON FUNCTION public.search_tutors_by_area(text, text, bigint, bigint, bigint, bigint, bigint, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_tutors_by_area(text, text, bigint, bigint, bigint, bigint, bigint, numeric)
  TO tutorlink_backend, tutorlink_public_reader;
COMMIT;
