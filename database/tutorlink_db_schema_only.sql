--
-- PostgreSQL database dump
--

\restrict 8QL2bkXVXgdz2yDlOB4tJb1EtmOWMp1L7JwpcK4VsqCv6QUHexnEdVpxBE85Dkm

-- Dumped from database version 18.6
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: EXTENSION btree_gist; Type: COMMENT; Schema: -; Owner:
--

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';


--
-- Name: timerange; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE public.timerange AS RANGE (
    subtype = time without time zone,
    multirange_type_name = public.timemultirange
);


ALTER TYPE public.timerange OWNER TO postgres;

--
-- Name: add_tutor_offerings(bigint, bigint, bigint, bigint, bigint[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.add_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE v_from NUMERIC; v_to NUMERIC; v_rows INTEGER;
BEGIN
  IF p_subject_ids IS NULL OR cardinality(p_subject_ids) = 0 THEN
    RAISE EXCEPTION 'Select at least one subject' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tutor_profiles WHERE tutor_id = p_tutor_id) THEN
    RAISE EXCEPTION 'Unknown tutor %', p_tutor_id USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM education_boards WHERE board_id = p_board_id) THEN
    RAISE EXCEPTION 'Unknown board %', p_board_id USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT sort_order INTO v_from FROM grades WHERE grade_id = p_from_grade_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown from-class %', p_from_grade_id USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT sort_order INTO v_to FROM grades WHERE grade_id = p_to_grade_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown to-class %', p_to_grade_id USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_from > v_to THEN
    RAISE EXCEPTION 'From class must not be higher than To class'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (SELECT count(DISTINCT education_level) FROM grades
       WHERE sort_order BETWEEN v_from AND v_to) > 1 THEN
    RAISE EXCEPTION 'Choose classes from one education level at a time (Schooling or Junior College)'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO tutor_offerings(tutor_id, board_id, grade_id, subject_id)
  SELECT p_tutor_id, p_board_id, g.grade_id, x.subject_id
  FROM grades g
  CROSS JOIN (SELECT DISTINCT unnest(p_subject_ids) AS subject_id) x
  WHERE g.sort_order BETWEEN v_from AND v_to
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;


ALTER FUNCTION public.add_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) OWNER TO postgres;

--
-- Name: assert_admin_user(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.assert_admin_user(p_user_id bigint) RETURNS void
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users
                  WHERE user_id = p_user_id AND role = 'admin' AND account_status = 'active') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = 'TL403';
  END IF;
END $$;


ALTER FUNCTION public.assert_admin_user(p_user_id bigint) OWNER TO postgres;

--
-- Name: fn_block_role_change(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_block_role_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role AND (
       EXISTS (SELECT 1 FROM parent_profiles WHERE user_id = OLD.user_id)
    OR EXISTS (SELECT 1 FROM tutor_profiles  WHERE user_id = OLD.user_id)) THEN
    RAISE EXCEPTION 'Role of user % cannot change: a profile exists', OLD.user_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_block_role_change() OWNER TO postgres;

--
-- Name: fn_cancel_request_apply(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_cancel_request_apply() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'Confirmed' AND OLD.status = 'Pending' THEN
    UPDATE enquiries SET status = 'Cancelled'
     WHERE enquiry_id = NEW.enquiry_id AND status = 'Accepted';
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_cancel_request_apply() OWNER TO postgres;

--
-- Name: fn_cancel_request_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_cancel_request_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v_status VARCHAR; v_parent BIGINT; v_tutor BIGINT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Cancellation requests are append-only: DELETE not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;

  SELECT o_status, o_parent_user, o_tutor_user INTO v_status, v_parent, v_tutor
    FROM fn_enquiry_parties(NEW.enquiry_id);

  IF TG_OP = 'INSERT' THEN
    IF v_status IS DISTINCT FROM 'Accepted' THEN
      RAISE EXCEPTION 'Only an Accepted enquiry can have a cancellation request'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.requested_by_user_id NOT IN (v_parent, v_tutor) THEN
      RAISE EXCEPTION 'Requester must be the parent or tutor of the enquiry'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'Pending' THEN
      RAISE EXCEPTION 'New cancellation requests must start as Pending'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD.status <> 'Pending' THEN
      RAISE EXCEPTION 'Decided cancellation request % is immutable', OLD.cancellation_request_id
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.enquiry_id <> OLD.enquiry_id
       OR NEW.requested_by_user_id <> OLD.requested_by_user_id
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.requested_at <> OLD.requested_at THEN
      RAISE EXCEPTION 'Only the response can be recorded on a cancellation request'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('Confirmed','Rejected') THEN
      IF v_status IS DISTINCT FROM 'Accepted' THEN
        RAISE EXCEPTION 'Enquiry is no longer Accepted'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.responded_by_user_id NOT IN (v_parent, v_tutor)
         OR NEW.responded_by_user_id = OLD.requested_by_user_id THEN
        RAISE EXCEPTION 'Response must come from the other party of the enquiry'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_cancel_request_guard() OWNER TO postgres;

--
-- Name: fn_check_profile_role(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_check_profile_role() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v_role VARCHAR(20);
BEGIN
  SELECT role INTO v_role FROM users WHERE user_id = NEW.user_id;
  IF v_role IS DISTINCT FROM TG_ARGV[0] THEN
    RAISE EXCEPTION 'User % must have role %', NEW.user_id, TG_ARGV[0]
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_check_profile_role() OWNER TO postgres;

--
-- Name: fn_check_time_zone(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_check_time_zone() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.time_zone) THEN
    RAISE EXCEPTION 'Unknown time zone: %', NEW.time_zone
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_check_time_zone() OWNER TO postgres;

--
-- Name: fn_distance_km(numeric, numeric, numeric, numeric); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_distance_km(p_lat1 numeric, p_lon1 numeric, p_lat2 numeric, p_lon2 numeric) RETURNS numeric
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    AS $$
  SELECT round((2 * 6371.0088::double precision
         * asin(sqrt(LEAST(1.0::double precision,
             power(sin(radians((p_lat2 - p_lat1)::double precision) / 2), 2)
             + cos(radians(p_lat1::double precision)) * cos(radians(p_lat2::double precision))
               * power(sin(radians((p_lon2 - p_lon1)::double precision) / 2), 2)))))::numeric, 2)
$$;


ALTER FUNCTION public.fn_distance_km(p_lat1 numeric, p_lon1 numeric, p_lat2 numeric, p_lon2 numeric) OWNER TO postgres;

--
-- Name: fn_enquiry_cancel_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_enquiry_cancel_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status = 'Accepted' AND NEW.status = 'Cancelled'
     AND NOT EXISTS (SELECT 1 FROM enquiry_cancellation_requests
                      WHERE enquiry_id = NEW.enquiry_id AND status = 'Confirmed') THEN
    RAISE EXCEPTION 'An Accepted enquiry can be Cancelled only after a confirmed cancellation request'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_enquiry_cancel_guard() OWNER TO postgres;

--
-- Name: fn_enquiry_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_enquiry_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_parent_status VARCHAR(20);
  v_profile       VARCHAR(30);
  v_tutor_status  VARCHAR(20);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'Pending' THEN
      RAISE EXCEPTION 'New enquiries must start as Pending'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT u.account_status INTO v_parent_status
      FROM parent_profiles pp JOIN users u ON u.user_id = pp.user_id
     WHERE pp.parent_profile_id = NEW.parent_profile_id;
    IF v_parent_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Parent account is not active; enquiry not allowed'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT tp.profile_status, u.account_status INTO v_profile, v_tutor_status
      FROM tutor_profiles tp JOIN users u ON u.user_id = tp.user_id
     WHERE tp.tutor_id = NEW.tutor_id;
    IF v_profile IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'Tutor % is not published', NEW.tutor_id
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_tutor_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'Tutor % account is not active', NEW.tutor_id
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.parent_profile_id <> OLD.parent_profile_id
       OR NEW.student_id <> OLD.student_id
       OR NEW.tutor_id <> OLD.tutor_id THEN
      RAISE EXCEPTION 'Parent, student and tutor of an enquiry cannot change'
        USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.status <> OLD.status AND NOT (
         (OLD.status = 'Pending'  AND NEW.status IN ('Accepted','Declined','Cancelled'))
      OR (OLD.status = 'Accepted' AND NEW.status IN ('Closed','Cancelled'))
    ) THEN
      RAISE EXCEPTION 'Enquiry status cannot change from % to %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_enquiry_guard() OWNER TO postgres;

--
-- Name: fn_enquiry_parties(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_enquiry_parties(p_enquiry_id bigint, OUT o_status character varying, OUT o_parent_user bigint, OUT o_tutor_user bigint) RETURNS record
    LANGUAGE sql STABLE
    AS $$
  SELECT e.status, pp.user_id, tp.user_id
    FROM enquiries e
    JOIN parent_profiles pp ON pp.parent_profile_id = e.parent_profile_id
    JOIN tutor_profiles  tp ON tp.tutor_id = e.tutor_id
   WHERE e.enquiry_id = p_enquiry_id
$$;


ALTER FUNCTION public.fn_enquiry_parties(p_enquiry_id bigint, OUT o_status character varying, OUT o_parent_user bigint, OUT o_tutor_user bigint) OWNER TO postgres;

--
-- Name: fn_enquiry_response_check(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_enquiry_response_check() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_status      VARCHAR(20);
  v_parent_user BIGINT;
  v_tutor_user  BIGINT;
BEGIN
  SELECT e.status, pp.user_id, tp.user_id
    INTO v_status, v_parent_user, v_tutor_user
    FROM enquiries e
    JOIN parent_profiles pp ON pp.parent_profile_id = e.parent_profile_id
    JOIN tutor_profiles  tp ON tp.tutor_id = e.tutor_id
   WHERE e.enquiry_id = NEW.enquiry_id;

  IF v_status IS NULL
     OR NEW.responder_user_id NOT IN (v_parent_user, v_tutor_user) THEN
    RAISE EXCEPTION 'Responder must be the parent or tutor of enquiry %', NEW.enquiry_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.response_type IN ('Accepted','Declined') THEN
    IF NEW.responder_user_id <> v_tutor_user THEN
      RAISE EXCEPTION 'Only the tutor can accept or decline an enquiry'
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_status <> 'Pending' THEN
      RAISE EXCEPTION 'Only a Pending enquiry can be accepted or declined'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF v_status NOT IN ('Pending','Accepted') THEN
    RAISE EXCEPTION 'Messages are allowed only on active enquiries'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_enquiry_response_check() OWNER TO postgres;

--
-- Name: fn_enquiry_subject_check(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_enquiry_subject_check() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM enquiries e
    JOIN tutor_offerings o ON o.tutor_id = e.tutor_id
    WHERE e.enquiry_id = NEW.enquiry_id AND o.subject_id = NEW.subject_id
  ) THEN
    RAISE EXCEPTION 'Subject % is not taught by the tutor of enquiry %',
      NEW.subject_id, NEW.enquiry_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_enquiry_subject_check() OWNER TO postgres;

--
-- Name: fn_fee_option_check(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_fee_option_check() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_home BOOLEAN; v_online BOOLEAN; v_tutor_home BOOLEAN; v_offered BOOLEAN;
BEGIN
  IF NEW.is_active THEN
    SELECT offers_home_tuition, offers_online_tuition, offers_tutor_home_tuition
      INTO v_home, v_online, v_tutor_home
      FROM tutor_profiles WHERE tutor_id = NEW.tutor_id;

    IF NOT EXISTS (SELECT 1 FROM tutor_offerings
                    WHERE tutor_id = NEW.tutor_id AND subject_id = NEW.subject_id) THEN
      RAISE EXCEPTION 'Tutor % does not teach subject %', NEW.tutor_id, NEW.subject_id
        USING ERRCODE = 'check_violation';
    END IF;

    v_offered := CASE NEW.teaching_mode
                   WHEN 'home'       THEN v_home
                   WHEN 'online'     THEN v_online
                   WHEN 'tutor_home' THEN v_tutor_home
                   ELSE NULL
                 END;
    IF v_offered IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Tutor % does not offer % tuition', NEW.tutor_id, NEW.teaching_mode
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_fee_option_check() OWNER TO postgres;

--
-- Name: fn_interaction_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_interaction_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v_status VARCHAR; v_parent BIGINT; v_tutor BIGINT;
BEGIN
  SELECT o_status, o_parent_user, o_tutor_user INTO v_status, v_parent, v_tutor
    FROM fn_enquiry_parties(NEW.enquiry_id);

  IF TG_OP = 'INSERT' THEN
    IF v_status IS NULL OR v_status NOT IN ('Accepted','Closed') THEN
      RAISE EXCEPTION 'Interactions can be reported only on Accepted or Closed enquiries'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.reported_by_user_id NOT IN (v_parent, v_tutor) THEN
      RAISE EXCEPTION 'Reporter must be the parent or tutor of the enquiry'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.confirmed_by_user_id IS NOT NULL OR NEW.dispute_status <> 'None' THEN
      RAISE EXCEPTION 'New interactions must start unconfirmed and undisputed'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.enquiry_id <> OLD.enquiry_id
       OR NEW.interaction_type <> OLD.interaction_type
       OR NEW.reported_by_user_id <> OLD.reported_by_user_id
       OR NEW.reported_at <> OLD.reported_at THEN
      RAISE EXCEPTION 'Enquiry, type and reporter of an interaction cannot change'
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.confirmed_by_user_id IS NOT NULL THEN
      IF NEW.interaction_status <> OLD.interaction_status
         OR NEW.confirmed_by_user_id IS DISTINCT FROM OLD.confirmed_by_user_id
         OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at THEN
        RAISE EXCEPTION 'A confirmed interaction can only change its dispute status'
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.confirmed_by_user_id IS NOT NULL THEN
      IF NEW.confirmed_by_user_id NOT IN (v_parent, v_tutor)
         OR NEW.confirmed_by_user_id = OLD.reported_by_user_id THEN
        RAISE EXCEPTION 'Interaction must be confirmed by the other party'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;

    IF NEW.dispute_status <> OLD.dispute_status AND NOT (
         (OLD.dispute_status = 'None'     AND NEW.dispute_status = 'Disputed')
      OR (OLD.dispute_status = 'Disputed' AND NEW.dispute_status = 'Resolved')) THEN
      RAISE EXCEPTION 'Dispute status cannot change from % to %', OLD.dispute_status, NEW.dispute_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_interaction_guard() OWNER TO postgres;

--
-- Name: fn_keep_published_language(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_keep_published_language() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tutor_profiles
              WHERE tutor_id = OLD.tutor_id AND profile_status = 'published')
     AND NOT EXISTS (SELECT 1 FROM tutor_teaching_languages
                      WHERE tutor_id = OLD.tutor_id AND language_id <> OLD.language_id) THEN
    RAISE EXCEPTION 'A published tutor must keep at least one teaching language'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;


ALTER FUNCTION public.fn_keep_published_language() OWNER TO postgres;

--
-- Name: fn_offering_delete_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_offering_delete_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM old_rows o
    JOIN tutor_fee_options f ON f.tutor_id = o.tutor_id
                            AND f.subject_id = o.subject_id AND f.is_active
    WHERE NOT EXISTS (SELECT 1 FROM tutor_offerings x
                       WHERE x.tutor_id = o.tutor_id AND x.subject_id = o.subject_id)
  ) THEN
    RAISE EXCEPTION 'Deactivate active fee options for this subject before removing its last offering'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_offering_delete_guard() OWNER TO postgres;

--
-- Name: fn_offering_level_check(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_offering_level_check() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v_level VARCHAR(20);
BEGIN
  SELECT education_level INTO v_level FROM grades WHERE grade_id = NEW.grade_id;
  IF NOT EXISTS (SELECT 1 FROM subject_levels
                  WHERE subject_id = NEW.subject_id AND education_level = v_level) THEN
    RAISE EXCEPTION 'Subject % is not available at the % level', NEW.subject_id, v_level
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_offering_level_check() OWNER TO postgres;

--
-- Name: fn_offering_review_delete(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_offering_review_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE tutor_profiles SET profile_status = 'pending_review'
   WHERE profile_status = 'published'
     AND tutor_id IN (SELECT DISTINCT tutor_id FROM old_rows);
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_offering_review_delete() OWNER TO postgres;

--
-- Name: fn_offering_review_insert(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_offering_review_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE tutor_profiles SET profile_status = 'pending_review'
   WHERE profile_status = 'published'
     AND tutor_id IN (SELECT DISTINCT tutor_id FROM new_rows);
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_offering_review_insert() OWNER TO postgres;

--
-- Name: fn_profile_moderation_sync(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_profile_moderation_sync() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.decision IN ('rejected','changes_requested') THEN
    UPDATE tutor_profiles SET profile_status = NEW.decision
     WHERE tutor_id = NEW.tutor_id
       AND profile_status IN ('pending_review','published');
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_profile_moderation_sync() OWNER TO postgres;

--
-- Name: fn_profile_status_audit(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_profile_status_audit() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.profile_status IN ('rejected','changes_requested')
     AND NEW.profile_status IS DISTINCT FROM OLD.profile_status
     AND (SELECT decision FROM profile_moderation_records
           WHERE tutor_id = NEW.tutor_id
           ORDER BY moderation_id DESC LIMIT 1)
         IS DISTINCT FROM NEW.profile_status THEN
    RAISE EXCEPTION 'Status "%" requires a matching admin moderation record', NEW.profile_status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_profile_status_audit() OWNER TO postgres;

--
-- Name: fn_protect_history(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_protect_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END $$;


ALTER FUNCTION public.fn_protect_history() OWNER TO postgres;

--
-- Name: fn_require_admin(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_require_admin() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v_id BIGINT; v_role VARCHAR(20);
BEGIN
  v_id := (to_jsonb(NEW) ->> TG_ARGV[0])::bigint;
  IF v_id IS NULL THEN RETURN NEW; END IF;
  SELECT role INTO v_role FROM users WHERE user_id = v_id;
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'User % is not an admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_require_admin() OWNER TO postgres;

--
-- Name: fn_review_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_review_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_type VARCHAR; v_istatus VARCHAR; v_confirmed BIGINT; v_dispute VARCHAR;
  v_parent BIGINT; v_tutor BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT ti.interaction_type, ti.interaction_status, ti.confirmed_by_user_id,
           ti.dispute_status, en.parent_profile_id, en.tutor_id
      INTO v_type, v_istatus, v_confirmed, v_dispute, v_parent, v_tutor
      FROM tuition_interactions ti
      JOIN enquiries en ON en.enquiry_id = ti.enquiry_id
     WHERE ti.interaction_id = NEW.interaction_id;

    IF v_parent IS NULL THEN
      RAISE EXCEPTION 'Interaction % not found', NEW.interaction_id
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.parent_profile_id <> v_parent OR NEW.tutor_id <> v_tutor THEN
      RAISE EXCEPTION 'Review parent and tutor must match the enquiry of the interaction'
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_confirmed IS NULL OR v_dispute = 'Disputed' THEN
      RAISE EXCEPTION 'Only confirmed, undisputed interactions can be reviewed'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT ((v_type = 'TRIAL_LESSON' AND v_istatus = 'Completed')
         OR (v_type = 'ONGOING_TUITION' AND v_istatus IN ('Active','Completed'))) THEN
      RAISE EXCEPTION 'Interaction status "%" does not qualify for a review', v_istatus
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.moderation_status <> 'visible' THEN
      RAISE EXCEPTION 'New reviews must start visible'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.interaction_id <> OLD.interaction_id
       OR NEW.parent_profile_id <> OLD.parent_profile_id
       OR NEW.tutor_id <> OLD.tutor_id THEN
      RAISE EXCEPTION 'Interaction, parent and tutor of a review cannot change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.moderation_status <> OLD.moderation_status
       AND (SELECT decision FROM review_moderation_records
             WHERE review_id = NEW.review_id
             ORDER BY review_moderation_id DESC LIMIT 1)
           IS DISTINCT FROM (CASE NEW.moderation_status WHEN 'hidden' THEN 'hide' ELSE 'restore' END) THEN
      RAISE EXCEPTION 'Review visibility changes only through a matching admin moderation record'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_review_guard() OWNER TO postgres;

--
-- Name: fn_review_moderation_sync(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_review_moderation_sync() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE reviews
     SET moderation_status = CASE NEW.decision WHEN 'hide' THEN 'hidden' ELSE 'visible' END
   WHERE review_id = NEW.review_id;
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_review_moderation_sync() OWNER TO postgres;

--
-- Name: fn_set_updated_at(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_set_updated_at() OWNER TO postgres;

--
-- Name: fn_sync_enquiry_status(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_sync_enquiry_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.response_type IN ('Accepted','Declined') THEN
    UPDATE enquiries SET status = NEW.response_type
     WHERE enquiry_id = NEW.enquiry_id AND status = 'Pending';
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.fn_sync_enquiry_status() OWNER TO postgres;

--
-- Name: fn_tutor_mode_fee_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_tutor_mode_fee_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (OLD.offers_home_tuition AND NOT NEW.offers_home_tuition
        AND EXISTS (SELECT 1 FROM tutor_fee_options
                     WHERE tutor_id = NEW.tutor_id AND teaching_mode = 'home' AND is_active))
     OR (OLD.offers_online_tuition AND NOT NEW.offers_online_tuition
        AND EXISTS (SELECT 1 FROM tutor_fee_options
                     WHERE tutor_id = NEW.tutor_id AND teaching_mode = 'online' AND is_active))
     OR (OLD.offers_tutor_home_tuition AND NOT NEW.offers_tutor_home_tuition
        AND EXISTS (SELECT 1 FROM tutor_fee_options
                     WHERE tutor_id = NEW.tutor_id AND teaching_mode = 'tutor_home' AND is_active))
  THEN
    RAISE EXCEPTION 'Deactivate active fee options before turning off a teaching mode'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_tutor_mode_fee_guard() OWNER TO postgres;

--
-- Name: fn_tutor_profile_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_tutor_profile_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_missing    TEXT[] := '{}';
  v_status     VARCHAR(10);
  v_decision   VARCHAR(20);
  v_decided_at TIMESTAMPTZ;
  v_type       TEXT;
  v_loc_active BOOLEAN;
BEGIN
  IF NEW.profile_status = 'pending_review'
     AND (TG_OP = 'INSERT' OR OLD.profile_status IS DISTINCT FROM 'pending_review') THEN
    NEW.submitted_for_review_at := CURRENT_TIMESTAMP;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.profile_status = 'published' AND NEW.profile_status = 'published'
     AND (   NEW.bio                       IS DISTINCT FROM OLD.bio
          OR NEW.qualifications_summary    IS DISTINCT FROM OLD.qualifications_summary
          OR NEW.experience_years          IS DISTINCT FROM OLD.experience_years
          OR NEW.photo_url                 IS DISTINCT FROM OLD.photo_url
          OR NEW.offers_home_tuition       IS DISTINCT FROM OLD.offers_home_tuition
          OR NEW.offers_online_tuition     IS DISTINCT FROM OLD.offers_online_tuition
          OR NEW.offers_tutor_home_tuition IS DISTINCT FROM OLD.offers_tutor_home_tuition
          OR (NEW.offers_tutor_home_tuition
              AND NEW.home_locality_id IS DISTINCT FROM OLD.home_locality_id)) THEN
    NEW.profile_status := 'pending_review';
    NEW.submitted_for_review_at := CURRENT_TIMESTAMP;
  END IF;

  IF NEW.profile_status = 'published'
     AND (TG_OP = 'INSERT' OR OLD.profile_status IS DISTINCT FROM 'published') THEN

    IF TG_OP = 'INSERT' OR OLD.profile_status IS DISTINCT FROM 'pending_review' THEN
      RAISE EXCEPTION 'Tutor % can be published only from pending_review', NEW.tutor_id
        USING ERRCODE = 'check_violation';
    END IF;

    FOREACH v_type IN ARRAY ARRAY['identity','qualification'] LOOP
      SELECT status INTO v_status FROM verification_records
       WHERE tutor_id = NEW.tutor_id AND verification_type = v_type
       ORDER BY verification_id DESC LIMIT 1;
      IF v_status IS DISTINCT FROM 'approved' THEN
        v_missing := array_append(v_missing, v_type || ' verification');
      END IF;
    END LOOP;

    SELECT decision, created_at INTO v_decision, v_decided_at
      FROM profile_moderation_records
     WHERE tutor_id = NEW.tutor_id
     ORDER BY moderation_id DESC LIMIT 1;
    IF v_decision IS DISTINCT FROM 'approved'
       OR v_decided_at < COALESCE(NEW.submitted_for_review_at, '-infinity') THEN
      v_missing := array_append(v_missing, 'admin approval after latest submission');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM tutor_teaching_languages WHERE tutor_id = NEW.tutor_id) THEN
      v_missing := array_append(v_missing, 'teaching language');
    END IF;
    IF NEW.bio IS NULL OR length(btrim(NEW.bio)) = 0 THEN
      v_missing := array_append(v_missing, 'bio');
    END IF;
    IF length(btrim(NEW.qualifications_summary)) = 0 THEN
      v_missing := array_append(v_missing, 'qualifications summary');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tutor_offerings WHERE tutor_id = NEW.tutor_id) THEN
      v_missing := array_append(v_missing, 'teaching offering (board, class, subject)');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tutor_fee_options
                    WHERE tutor_id = NEW.tutor_id AND is_active) THEN
      v_missing := array_append(v_missing, 'active fee option');
    END IF;
    IF NEW.offers_home_tuition
       AND NOT EXISTS (SELECT 1 FROM tutor_service_areas WHERE tutor_id = NEW.tutor_id) THEN
      v_missing := array_append(v_missing, 'service area (home tuition)');
    END IF;
    IF NEW.offers_tutor_home_tuition THEN
      SELECT is_active INTO v_loc_active FROM localities WHERE locality_id = NEW.home_locality_id;
      IF v_loc_active IS DISTINCT FROM TRUE THEN
        v_missing := array_append(v_missing, 'active home locality (tutor home tuition)');
      END IF;
    END IF;

    IF cardinality(v_missing) > 0 THEN
      RAISE EXCEPTION 'Cannot publish tutor %: missing %',
        NEW.tutor_id, array_to_string(v_missing, ', ')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_tutor_profile_guard() OWNER TO postgres;

--
-- Name: fn_verification_guard(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.fn_verification_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'verification_records is append-only: DELETE not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Decided verification record % is immutable', OLD.verification_id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fn_verification_guard() OWNER TO postgres;

--
-- Name: get_enquiry_thread(bigint, bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.get_enquiry_thread(p_user_id bigint, p_enquiry_id bigint) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE v_status VARCHAR; v_parent_user BIGINT; v_tutor_user BIGINT;
BEGIN
  SELECT o_status, o_parent_user, o_tutor_user INTO v_status, v_parent_user, v_tutor_user
    FROM fn_enquiry_parties(p_enquiry_id);
  IF v_status IS NULL OR p_user_id NOT IN (v_parent_user, v_tutor_user) THEN
    RAISE EXCEPTION 'Enquiry not found' USING ERRCODE = 'TL404';
  END IF;

  RETURN jsonb_build_object(
    'enquiry', (SELECT to_jsonb(x) FROM (
        SELECT e.enquiry_id, e.status, e.message, e.created_at, e.updated_at,
               e.student_id, sp.student_name, b.board_name, g.grade_name,
               e.tutor_id, tu.full_name AS tutor_name, pu.full_name AS parent_name,
               CASE WHEN p_user_id = v_parent_user THEN 'parent' ELSE 'tutor' END AS my_role
          FROM enquiries e
          JOIN student_profiles sp ON sp.student_id = e.student_id
          JOIN education_boards b  ON b.board_id = sp.board_id
          JOIN grades g            ON g.grade_id = sp.grade_id
          JOIN tutor_profiles tp   ON tp.tutor_id = e.tutor_id
          JOIN users tu            ON tu.user_id = tp.user_id
          JOIN parent_profiles pp  ON pp.parent_profile_id = e.parent_profile_id
          JOIN users pu            ON pu.user_id = pp.user_id
         WHERE e.enquiry_id = p_enquiry_id) x),
    'subjects', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'subject_id', s.subject_id, 'subject_name', s.subject_name) ORDER BY s.subject_name), '[]'::jsonb)
          FROM enquiry_subjects es JOIN subjects s ON s.subject_id = es.subject_id
         WHERE es.enquiry_id = p_enquiry_id),
    'responses', (SELECT coalesce(jsonb_agg(to_jsonb(rr) ORDER BY rr.response_id), '[]'::jsonb) FROM (
        SELECT r.response_id, r.responder_user_id, ru.full_name AS responder_name,
               r.response_type, r.response_text, r.created_at
          FROM enquiry_responses r JOIN users ru ON ru.user_id = r.responder_user_id
         WHERE r.enquiry_id = p_enquiry_id) rr),
    'cancellation_requests', (SELECT coalesce(jsonb_agg(to_jsonb(cc) ORDER BY cc.cancellation_request_id), '[]'::jsonb) FROM (
        SELECT c.cancellation_request_id, c.requested_by_user_id, c.status, c.reason,
               c.requested_at, c.responded_by_user_id, c.responded_at
          FROM enquiry_cancellation_requests c WHERE c.enquiry_id = p_enquiry_id) cc),
    'interactions', (SELECT coalesce(jsonb_agg(to_jsonb(ii) ORDER BY ii.interaction_id), '[]'::jsonb) FROM (
        SELECT i.interaction_id, i.interaction_type, i.interaction_status, i.reported_by_user_id,
               i.reported_at, i.confirmed_by_user_id, i.confirmed_at, i.dispute_status
          FROM tuition_interactions i WHERE i.enquiry_id = p_enquiry_id) ii),
    'reviews', (SELECT coalesce(jsonb_agg(to_jsonb(vv) ORDER BY vv.review_id), '[]'::jsonb) FROM (
        SELECT rv.review_id, rv.interaction_id, rv.rating, rv.review_text,
               rv.moderation_status, rv.created_at
          FROM reviews rv JOIN tuition_interactions i ON i.interaction_id = rv.interaction_id
         WHERE i.enquiry_id = p_enquiry_id
           AND (rv.moderation_status = 'visible' OR p_user_id = v_parent_user)) vv)
  );
END $$;


ALTER FUNCTION public.get_enquiry_thread(p_user_id bigint, p_enquiry_id bigint) OWNER TO postgres;

--
-- Name: get_public_tutor_profile(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.get_public_tutor_profile(p_tutor_id bigint) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE v jsonb;
BEGIN
  SELECT to_jsonb(s) INTO v FROM public_tutor_search s WHERE s.tutor_id = p_tutor_id;
  IF v IS NULL THEN
    RAISE EXCEPTION 'Tutor not found' USING ERRCODE = 'TL404';
  END IF;
  RETURN v || jsonb_build_object(
    'languages', (SELECT coalesce(jsonb_agg(l.language_name ORDER BY l.language_name), '[]'::jsonb)
                    FROM tutor_teaching_languages tl JOIN languages l ON l.language_id = tl.language_id
                   WHERE tl.tutor_id = p_tutor_id),
    'offerings', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'board_id', o.board_id, 'board_name', o.board_name,
          'from_class', o.from_class, 'to_class', o.to_class,
          'subjects', to_jsonb(o.subjects))), '[]'::jsonb)
        FROM get_tutor_offering_rows(p_tutor_id) o),
    'fee_options', (SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.subject_name, f.teaching_mode, f.amount_inr), '[]'::jsonb)
                      FROM public_tutor_fee_options f WHERE f.tutor_id = p_tutor_id),
    'service_areas', CASE WHEN (v->>'offers_home_tuition')::boolean THEN
        (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'locality_id', l.locality_id, 'locality_name', l.locality_name, 'city', l.city)
            ORDER BY l.city, l.locality_name), '[]'::jsonb)
           FROM tutor_service_areas sa JOIN localities l ON l.locality_id = sa.locality_id
          WHERE sa.tutor_id = p_tutor_id)
      ELSE '[]'::jsonb END,
    'availability', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'day_of_week', a.day_of_week, 'start_time', a.start_time, 'end_time', a.end_time)
            ORDER BY a.day_of_week, a.start_time), '[]'::jsonb)
          FROM tutor_availability a WHERE a.tutor_id = p_tutor_id AND a.is_active),
    'recent_reviews', (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb) FROM (
        SELECT review_id, rating, review_text, created_at FROM public_tutor_reviews
         WHERE tutor_id = p_tutor_id ORDER BY created_at DESC LIMIT 10) r)
  );
END $$;


ALTER FUNCTION public.get_public_tutor_profile(p_tutor_id bigint) OWNER TO postgres;

--
-- Name: get_reference_data(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.get_reference_data() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT jsonb_build_object(
    'boards', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'board_id', board_id, 'board_name', board_name) ORDER BY board_id), '[]'::jsonb)
        FROM education_boards WHERE is_active),
    'grades', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'grade_id', grade_id, 'grade_name', grade_name,
          'education_level', education_level, 'sort_order', sort_order) ORDER BY sort_order), '[]'::jsonb)
        FROM grades),
    'subjects', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'subject_id', s.subject_id, 'subject_name', s.subject_name,
          'levels', coalesce((SELECT jsonb_agg(sl.education_level ORDER BY sl.education_level)
                                FROM subject_levels sl WHERE sl.subject_id = s.subject_id), '[]'::jsonb))
          ORDER BY s.subject_name), '[]'::jsonb)
        FROM subjects s WHERE s.is_active),
    'languages', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'language_id', language_id, 'language_name', language_name) ORDER BY language_id), '[]'::jsonb)
        FROM languages),
    'localities', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'locality_id', locality_id, 'locality_name', locality_name, 'city', city)
          ORDER BY city, locality_name), '[]'::jsonb)
        FROM localities WHERE is_active)
  );
$$;


ALTER FUNCTION public.get_reference_data() OWNER TO postgres;

--
-- Name: get_tutor_dashboard(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.get_tutor_dashboard(p_user_id bigint) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE
  v_t BIGINT; tp tutor_profiles%ROWTYPE;
  v_missing TEXT[] := '{}'; v_status VARCHAR; v_type TEXT; v_loc_active BOOLEAN;
BEGIN
  v_t := tutor_id_of_user(p_user_id);
  SELECT * INTO tp FROM tutor_profiles WHERE tutor_id = v_t;

  IF tp.bio IS NULL OR length(btrim(tp.bio)) = 0 THEN
    v_missing := array_append(v_missing, 'bio'); END IF;
  IF length(btrim(tp.qualifications_summary)) = 0 THEN
    v_missing := array_append(v_missing, 'qualifications summary'); END IF;
  IF NOT EXISTS (SELECT 1 FROM tutor_teaching_languages WHERE tutor_id = v_t) THEN
    v_missing := array_append(v_missing, 'teaching language'); END IF;
  IF NOT EXISTS (SELECT 1 FROM tutor_offerings WHERE tutor_id = v_t) THEN
    v_missing := array_append(v_missing, 'teaching offering (board, class, subject)'); END IF;
  IF NOT EXISTS (SELECT 1 FROM tutor_fee_options WHERE tutor_id = v_t AND is_active) THEN
    v_missing := array_append(v_missing, 'active fee option'); END IF;
  IF tp.offers_home_tuition
     AND NOT EXISTS (SELECT 1 FROM tutor_service_areas WHERE tutor_id = v_t) THEN
    v_missing := array_append(v_missing, 'service area (home tuition)'); END IF;
  IF tp.offers_tutor_home_tuition THEN
    SELECT is_active INTO v_loc_active FROM localities WHERE locality_id = tp.home_locality_id;
    IF v_loc_active IS DISTINCT FROM TRUE THEN
      v_missing := array_append(v_missing, 'active home locality (tutor home tuition)'); END IF;
  END IF;
  FOREACH v_type IN ARRAY ARRAY['identity','qualification'] LOOP
    SELECT status INTO v_status FROM verification_records
     WHERE tutor_id = v_t AND verification_type = v_type
     ORDER BY verification_id DESC LIMIT 1;
    IF v_status IS DISTINCT FROM 'approved' THEN
      v_missing := array_append(v_missing, v_type || ' verification'); END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'tutor_id', v_t,
    'profile_status', tp.profile_status,
    'submitted_for_review_at', tp.submitted_for_review_at,
    'missing_for_publication', to_jsonb(v_missing),
    'latest_moderation', (SELECT to_jsonb(m) FROM (
        SELECT decision, reason, created_at FROM profile_moderation_records
         WHERE tutor_id = v_t ORDER BY moderation_id DESC LIMIT 1) m),
    'verifications', (SELECT coalesce(jsonb_agg(to_jsonb(v)), '[]'::jsonb) FROM (
        SELECT DISTINCT ON (verification_type) verification_type, status, reviewed_at
          FROM verification_records WHERE tutor_id = v_t
         ORDER BY verification_type, verification_id DESC) v),
    'enquiry_counts', jsonb_build_object(
        'pending',  (SELECT count(*) FROM enquiries WHERE tutor_id = v_t AND status = 'Pending'),
        'accepted', (SELECT count(*) FROM enquiries WHERE tutor_id = v_t AND status = 'Accepted')),
    'offering_rows', (SELECT count(*) FROM get_tutor_offering_rows(v_t)),
    'active_fee_options', (SELECT count(*) FROM tutor_fee_options WHERE tutor_id = v_t AND is_active)
  );
END $$;


ALTER FUNCTION public.get_tutor_dashboard(p_user_id bigint) OWNER TO postgres;

--
-- Name: get_tutor_offering_rows(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.get_tutor_offering_rows(p_tutor_id bigint) RETURNS TABLE(board_id bigint, board_name character varying, from_class character varying, to_class character varying, subjects text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH gpos AS (
    SELECT g.grade_id, g.grade_name, g.sort_order,
           row_number() OVER (ORDER BY g.sort_order) AS pos
    FROM grades g
  ),
  per_grade AS (
    SELECT o.board_id, gp.grade_id, gp.grade_name, gp.sort_order, gp.pos,
           array_agg(s.subject_name::text ORDER BY s.subject_name) AS subjects
    FROM tutor_offerings o
    JOIN gpos gp     ON gp.grade_id = o.grade_id
    JOIN subjects s  ON s.subject_id = o.subject_id
    WHERE o.tutor_id = p_tutor_id
    GROUP BY o.board_id, gp.grade_id, gp.grade_name, gp.sort_order, gp.pos
  ),
  islands AS (
    SELECT *, pos - row_number() OVER (PARTITION BY board_id, subjects ORDER BY pos) AS island
    FROM per_grade
  )
  SELECT i.board_id, b.board_name,
         (array_agg(i.grade_name ORDER BY i.pos))[1]::varchar,
         (array_agg(i.grade_name ORDER BY i.pos DESC))[1]::varchar,
         i.subjects
  FROM islands i
  JOIN education_boards b ON b.board_id = i.board_id
  GROUP BY i.board_id, b.board_name, i.subjects, i.island
  ORDER BY b.board_name, min(i.pos);
$$;


ALTER FUNCTION public.get_tutor_offering_rows(p_tutor_id bigint) OWNER TO postgres;

--
-- Name: get_tutor_profile_for_edit(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.get_tutor_profile_for_edit(p_user_id bigint) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE v_t BIGINT;
BEGIN
  v_t := tutor_id_of_user(p_user_id);
  RETURN (
    SELECT to_jsonb(p) || jsonb_build_object(
      'language_ids', (SELECT coalesce(jsonb_agg(language_id ORDER BY language_id), '[]'::jsonb)
                         FROM tutor_teaching_languages WHERE tutor_id = v_t),
      'service_area_locality_ids', (SELECT coalesce(jsonb_agg(locality_id ORDER BY locality_id), '[]'::jsonb)
                         FROM tutor_service_areas WHERE tutor_id = v_t),
      'fee_options', (SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.fee_option_id), '[]'::jsonb) FROM (
          SELECT fo.fee_option_id, fo.subject_id, s.subject_name, fo.teaching_mode,
                 fo.amount_inr, fo.fee_unit, fo.is_active
            FROM tutor_fee_options fo JOIN subjects s ON s.subject_id = fo.subject_id
           WHERE fo.tutor_id = v_t) f),
      'availability', (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.day_of_week, a.start_time), '[]'::jsonb) FROM (
          SELECT availability_id, day_of_week, start_time, end_time, is_active
            FROM tutor_availability WHERE tutor_id = v_t) a),
      'offering_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'board_id', o.board_id, 'board_name', o.board_name,
            'from_class', o.from_class, 'to_class', o.to_class,
            'subjects', to_jsonb(o.subjects))), '[]'::jsonb)
          FROM get_tutor_offering_rows(v_t) o)
    )
    FROM (SELECT tutor_id, bio, qualifications_summary, experience_years, photo_url,
                 offers_home_tuition, offers_online_tuition, offers_tutor_home_tuition,
                 home_locality_id, time_zone, profile_status
            FROM tutor_profiles WHERE tutor_id = v_t) p
  );
END $$;


ALTER FUNCTION public.get_tutor_profile_for_edit(p_user_id bigint) OWNER TO postgres;

--
-- Name: list_admin_pending_verifications(bigint, integer, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.list_admin_pending_verifications(p_admin_user_id bigint, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS TABLE(verification_id bigint, tutor_id bigint, tutor_name character varying, verification_type character varying, document_reference text)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
DECLARE v_limit INTEGER; v_offset INTEGER;
BEGIN
  PERFORM assert_admin_user(p_admin_user_id);
  v_limit  := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);
  RETURN QUERY
  SELECT vr.verification_id, vr.tutor_id, u.full_name, vr.verification_type, vr.document_reference
    FROM verification_records vr
    JOIN tutor_profiles tp ON tp.tutor_id = vr.tutor_id
    JOIN users u ON u.user_id = tp.user_id
   WHERE vr.status = 'pending'
   ORDER BY vr.verification_id
   LIMIT v_limit OFFSET v_offset;
END $$;


ALTER FUNCTION public.list_admin_pending_verifications(p_admin_user_id bigint, p_limit integer, p_offset integer) OWNER TO postgres;

--
-- Name: list_admin_reviews(bigint, text, integer, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.list_admin_reviews(p_admin_user_id bigint, p_moderation_status text DEFAULT NULL::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS TABLE(review_id bigint, tutor_id bigint, tutor_name character varying, parent_name character varying, rating integer, review_text text, moderation_status character varying, created_at timestamp with time zone, dispute_status character varying, last_decision character varying, last_reason text)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
DECLARE v_limit INTEGER; v_offset INTEGER;
BEGIN
  PERFORM assert_admin_user(p_admin_user_id);
  IF p_moderation_status IS NOT NULL AND p_moderation_status NOT IN ('visible','hidden') THEN
    RAISE EXCEPTION 'Unknown moderation status %', p_moderation_status
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_limit  := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);
  RETURN QUERY
  SELECT rv.review_id, rv.tutor_id, tu.full_name, pu.full_name, rv.rating, rv.review_text,
         rv.moderation_status, rv.created_at, i.dispute_status, lm.decision, lm.reason
    FROM reviews rv
    JOIN tuition_interactions i ON i.interaction_id = rv.interaction_id
    JOIN tutor_profiles tp  ON tp.tutor_id = rv.tutor_id
    JOIN users tu           ON tu.user_id = tp.user_id
    JOIN parent_profiles pp ON pp.parent_profile_id = rv.parent_profile_id
    JOIN users pu           ON pu.user_id = pp.user_id
    LEFT JOIN LATERAL (SELECT m.decision, m.reason FROM review_moderation_records m
                        WHERE m.review_id = rv.review_id
                        ORDER BY m.review_moderation_id DESC LIMIT 1) lm ON TRUE
   WHERE p_moderation_status IS NULL OR rv.moderation_status = p_moderation_status
   ORDER BY rv.created_at DESC, rv.review_id DESC
   LIMIT v_limit OFFSET v_offset;
END $$;


ALTER FUNCTION public.list_admin_reviews(p_admin_user_id bigint, p_moderation_status text, p_limit integer, p_offset integer) OWNER TO postgres;

--
-- Name: list_admin_tutor_queue(bigint, text, integer, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.list_admin_tutor_queue(p_admin_user_id bigint, p_status text DEFAULT 'pending_review'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS TABLE(tutor_id bigint, full_name character varying, profile_status character varying, submitted_for_review_at timestamp with time zone, identity_status character varying, identity_document_reference text, qualification_status character varying, qualification_document_reference text, latest_decision character varying, latest_decision_at timestamp with time zone)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
DECLARE v_limit INTEGER; v_offset INTEGER;
BEGIN
  PERFORM assert_admin_user(p_admin_user_id);
  IF p_status IS NULL OR p_status NOT IN ('draft','pending_review','published','rejected','changes_requested') THEN
    RAISE EXCEPTION 'Unknown profile status %', p_status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_limit  := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  RETURN QUERY
  SELECT tp.tutor_id, u.full_name, tp.profile_status, tp.submitted_for_review_at,
         iv.status, iv.document_reference, qv.status, qv.document_reference,
         lm.decision, lm.created_at
    FROM tutor_profiles tp
    JOIN users u ON u.user_id = tp.user_id
    LEFT JOIN LATERAL (SELECT vr.status, vr.document_reference FROM verification_records vr
                        WHERE vr.tutor_id = tp.tutor_id AND vr.verification_type = 'identity'
                        ORDER BY vr.verification_id DESC LIMIT 1) iv ON TRUE
    LEFT JOIN LATERAL (SELECT vr.status, vr.document_reference FROM verification_records vr
                        WHERE vr.tutor_id = tp.tutor_id AND vr.verification_type = 'qualification'
                        ORDER BY vr.verification_id DESC LIMIT 1) qv ON TRUE
    LEFT JOIN LATERAL (SELECT m.decision, m.created_at FROM profile_moderation_records m
                        WHERE m.tutor_id = tp.tutor_id
                        ORDER BY m.moderation_id DESC LIMIT 1) lm ON TRUE
   WHERE tp.profile_status = p_status
   ORDER BY tp.submitted_for_review_at NULLS LAST, tp.tutor_id
   LIMIT v_limit OFFSET v_offset;
END $$;


ALTER FUNCTION public.list_admin_tutor_queue(p_admin_user_id bigint, p_status text, p_limit integer, p_offset integer) OWNER TO postgres;

--
-- Name: list_my_enquiries(bigint, text, integer, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.list_my_enquiries(p_user_id bigint, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS TABLE(enquiry_id bigint, my_role text, status character varying, message text, created_at timestamp with time zone, updated_at timestamp with time zone, student_id bigint, student_name character varying, board_name character varying, grade_name character varying, tutor_id bigint, tutor_name character varying, parent_name character varying, other_party_name character varying, subjects text[], last_response_type character varying, last_response_text text, last_response_at timestamp with time zone, pending_cancellation boolean)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
DECLARE v_role VARCHAR; v_limit INTEGER; v_offset INTEGER;
BEGIN
  SELECT u.role INTO v_role FROM users u WHERE u.user_id = p_user_id;
  IF v_role IS NULL OR v_role NOT IN ('parent','tutor') THEN
    RAISE EXCEPTION 'Only parents and tutors have an enquiry inbox' USING ERRCODE = 'TL403';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('Pending','Accepted','Declined','Cancelled','Closed') THEN
    RAISE EXCEPTION 'Unknown enquiry status %', p_status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  v_limit  := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  RETURN QUERY
  SELECT e.enquiry_id, v_role::text, e.status, e.message, e.created_at, e.updated_at,
         e.student_id, sp.student_name, b.board_name, g.grade_name,
         e.tutor_id, tu.full_name, pu.full_name,
         CASE WHEN v_role = 'parent' THEN tu.full_name ELSE pu.full_name END,
         coalesce((SELECT array_agg(s.subject_name::text ORDER BY s.subject_name)
                     FROM enquiry_subjects es JOIN subjects s ON s.subject_id = es.subject_id
                    WHERE es.enquiry_id = e.enquiry_id), '{}'::text[]),
         lr.response_type, lr.response_text, lr.created_at,
         EXISTS (SELECT 1 FROM enquiry_cancellation_requests c
                  WHERE c.enquiry_id = e.enquiry_id AND c.status = 'Pending')
    FROM enquiries e
    JOIN student_profiles sp ON sp.student_id = e.student_id
    JOIN education_boards b  ON b.board_id = sp.board_id
    JOIN grades g            ON g.grade_id = sp.grade_id
    JOIN tutor_profiles tp   ON tp.tutor_id = e.tutor_id
    JOIN users tu            ON tu.user_id = tp.user_id
    JOIN parent_profiles pp  ON pp.parent_profile_id = e.parent_profile_id
    JOIN users pu            ON pu.user_id = pp.user_id
    LEFT JOIN LATERAL (
      SELECT r.response_type, r.response_text, r.created_at
        FROM enquiry_responses r WHERE r.enquiry_id = e.enquiry_id
       ORDER BY r.response_id DESC LIMIT 1) lr ON TRUE
   WHERE ((v_role = 'parent' AND pp.user_id = p_user_id)
       OR (v_role = 'tutor'  AND tp.user_id = p_user_id))
     AND (p_status IS NULL OR e.status = p_status)
   ORDER BY GREATEST(e.updated_at, lr.created_at) DESC, e.enquiry_id DESC
   LIMIT v_limit OFFSET v_offset;
END $$;


ALTER FUNCTION public.list_my_enquiries(p_user_id bigint, p_status text, p_limit integer, p_offset integer) OWNER TO postgres;

--
-- Name: list_parent_students(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.list_parent_students(p_user_id bigint) RETURNS TABLE(student_id bigint, student_name character varying, board_id bigint, board_name character varying, grade_id bigint, grade_name character varying, education_level character varying, required_subject_ids bigint[], required_subjects text[])
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
DECLARE v_parent BIGINT;
BEGIN
  v_parent := parent_id_of_user(p_user_id);
  RETURN QUERY
  SELECT sp.student_id, sp.student_name, sp.board_id, b.board_name,
         sp.grade_id, g.grade_name, g.education_level,
         coalesce((SELECT array_agg(rs.subject_id ORDER BY s.subject_name)
                     FROM student_required_subjects rs JOIN subjects s ON s.subject_id = rs.subject_id
                    WHERE rs.student_id = sp.student_id), '{}'::bigint[]),
         coalesce((SELECT array_agg(s.subject_name::text ORDER BY s.subject_name)
                     FROM student_required_subjects rs JOIN subjects s ON s.subject_id = rs.subject_id
                    WHERE rs.student_id = sp.student_id), '{}'::text[])
    FROM student_profiles sp
    JOIN education_boards b ON b.board_id = sp.board_id
    JOIN grades g ON g.grade_id = sp.grade_id
   WHERE sp.parent_profile_id = v_parent
   ORDER BY sp.student_id;
END $$;


ALTER FUNCTION public.list_parent_students(p_user_id bigint) OWNER TO postgres;

--
-- Name: list_subjects_for_level(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.list_subjects_for_level(p_education_level text) RETURNS TABLE(subject_id bigint, subject_name character varying)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT s.subject_id, s.subject_name::varchar
    FROM subjects s
    JOIN subject_levels sl ON sl.subject_id = s.subject_id
   WHERE sl.education_level = p_education_level
   ORDER BY s.subject_name;
$$;


ALTER FUNCTION public.list_subjects_for_level(p_education_level text) OWNER TO postgres;

--
-- Name: parent_id_of_user(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.parent_id_of_user(p_user_id bigint) RETURNS bigint
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE v_id BIGINT;
BEGIN
  SELECT pp.parent_profile_id INTO v_id
    FROM parent_profiles pp JOIN users u ON u.user_id = pp.user_id
   WHERE pp.user_id = p_user_id AND u.role = 'parent';
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Parent profile not found' USING ERRCODE = 'TL404';
  END IF;
  RETURN v_id;
END $$;


ALTER FUNCTION public.parent_id_of_user(p_user_id bigint) OWNER TO postgres;

--
-- Name: remove_tutor_offerings(bigint, bigint, bigint, bigint, bigint[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.remove_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE v_from NUMERIC; v_to NUMERIC; v_rows INTEGER;
BEGIN
  SELECT sort_order INTO v_from FROM grades WHERE grade_id = p_from_grade_id;
  SELECT sort_order INTO v_to   FROM grades WHERE grade_id = p_to_grade_id;
  IF v_from IS NULL OR v_to IS NULL OR v_from > v_to THEN
    RAISE EXCEPTION 'Invalid class range' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  DELETE FROM tutor_offerings o
   USING grades g
   WHERE o.grade_id = g.grade_id
     AND o.tutor_id = p_tutor_id AND o.board_id = p_board_id
     AND o.subject_id = ANY(p_subject_ids)
     AND g.sort_order BETWEEN v_from AND v_to;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;


ALTER FUNCTION public.remove_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) OWNER TO postgres;

--
-- Name: search_tutors(text, bigint, bigint, bigint, bigint, bigint, numeric); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.search_tutors(p_mode text, p_locality_id bigint DEFAULT NULL::bigint, p_subject_id bigint DEFAULT NULL::bigint, p_board_id bigint DEFAULT NULL::bigint, p_grade_id bigint DEFAULT NULL::bigint, p_language_id bigint DEFAULT NULL::bigint, p_max_distance_km numeric DEFAULT 3) RETURNS TABLE(tutor_id bigint, full_name character varying, bio text, qualifications_summary text, experience_years numeric, photo_url text, offers_home_tuition boolean, offers_online_tuition boolean, time_zone character varying, review_count integer, avg_rating numeric, offers_tutor_home_tuition boolean, home_locality_id bigint, home_locality_name character varying, distance_km numeric)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
#variable_conflict use_column
DECLARE
  v_lat NUMERIC; v_lon NUMERIC; v_city VARCHAR;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('home','online','tutor_home') THEN
    RAISE EXCEPTION 'Search mode must be home, online or tutor_home'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_mode = 'home' AND p_locality_id IS NULL THEN
    RAISE EXCEPTION 'Home search requires a locality'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_mode = 'tutor_home' THEN
    IF p_locality_id IS NULL THEN
      RAISE EXCEPTION 'Tutor home search requires a locality'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF p_max_distance_km IS NULL OR p_max_distance_km < 0 OR p_max_distance_km > 10 THEN
      RAISE EXCEPTION 'Maximum distance must be between 0 and 10 km'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    SELECT l.latitude, l.longitude, l.city INTO v_lat, v_lon, v_city
      FROM localities l WHERE l.locality_id = p_locality_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unknown locality %', p_locality_id
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;

  RETURN QUERY
  SELECT v.tutor_id, v.full_name, v.bio, v.qualifications_summary,
         v.experience_years, v.photo_url,
         v.offers_home_tuition, v.offers_online_tuition, v.time_zone,
         v.review_count, v.avg_rating,
         v.offers_tutor_home_tuition, v.home_locality_id, v.home_locality_name,
         d.distance_km
  FROM public_tutor_search v
  LEFT JOIN localities hl ON hl.locality_id = v.home_locality_id
  CROSS JOIN LATERAL (
    SELECT CASE
             WHEN p_mode <> 'tutor_home' THEN NULL::numeric
             WHEN v.home_locality_id = p_locality_id THEN 0::numeric
             WHEN v_lat IS NOT NULL AND hl.latitude IS NOT NULL AND hl.city = v_city
               THEN fn_distance_km(v_lat, v_lon, hl.latitude, hl.longitude)
           END AS distance_km
  ) d
  WHERE (
          (p_mode = 'home' AND v.offers_home_tuition
             AND EXISTS (SELECT 1 FROM tutor_service_areas sa
                          WHERE sa.tutor_id = v.tutor_id AND sa.locality_id = p_locality_id))
       OR (p_mode = 'online' AND v.offers_online_tuition)
       OR (p_mode = 'tutor_home' AND v.offers_tutor_home_tuition
             AND d.distance_km IS NOT NULL AND d.distance_km <= p_max_distance_km)
        )
    AND (
          (p_subject_id IS NULL AND p_board_id IS NULL AND p_grade_id IS NULL)
       OR EXISTS (SELECT 1 FROM tutor_offerings o
                   WHERE o.tutor_id = v.tutor_id
                     AND (p_subject_id IS NULL OR o.subject_id = p_subject_id)
                     AND (p_board_id   IS NULL OR o.board_id   = p_board_id)
                     AND (p_grade_id   IS NULL OR o.grade_id   = p_grade_id))
        )
    AND (p_language_id IS NULL OR EXISTS (SELECT 1 FROM tutor_teaching_languages tl
          WHERE tl.tutor_id = v.tutor_id AND tl.language_id = p_language_id))
  ORDER BY d.distance_km NULLS LAST, v.avg_rating DESC NULLS LAST,
           v.review_count DESC, v.tutor_id;
END $$;


ALTER FUNCTION public.search_tutors(p_mode text, p_locality_id bigint, p_subject_id bigint, p_board_id bigint, p_grade_id bigint, p_language_id bigint, p_max_distance_km numeric) OWNER TO postgres;

--
-- Name: tutor_id_of_user(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.tutor_id_of_user(p_user_id bigint) RETURNS bigint
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE v_id BIGINT;
BEGIN
  SELECT tp.tutor_id INTO v_id
    FROM tutor_profiles tp JOIN users u ON u.user_id = tp.user_id
   WHERE tp.user_id = p_user_id AND u.role = 'tutor';
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Tutor profile not found' USING ERRCODE = 'TL404';
  END IF;
  RETURN v_id;
END $$;


ALTER FUNCTION public.tutor_id_of_user(p_user_id bigint) OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: tuition_interactions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tuition_interactions (
    interaction_id bigint NOT NULL,
    enquiry_id bigint NOT NULL,
    interaction_type character varying(20) NOT NULL,
    interaction_status character varying(20) NOT NULL,
    reported_by_user_id bigint NOT NULL,
    reported_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    confirmed_by_user_id bigint,
    confirmed_at timestamp with time zone,
    dispute_status character varying(10) DEFAULT 'None'::character varying NOT NULL,
    CONSTRAINT chk_interaction_confirm_pair CHECK (((confirmed_by_user_id IS NULL) = (confirmed_at IS NULL))),
    CONSTRAINT chk_interaction_no_self_confirm CHECK (((confirmed_by_user_id IS NULL) OR (confirmed_by_user_id <> reported_by_user_id))),
    CONSTRAINT chk_interaction_type_status CHECK (((((interaction_type)::text = 'TRIAL_LESSON'::text) AND ((interaction_status)::text = ANY ((ARRAY['Not Scheduled'::character varying, 'Scheduled'::character varying, 'Completed'::character varying, 'Cancelled'::character varying, 'Not Held'::character varying])::text[]))) OR (((interaction_type)::text = 'ONGOING_TUITION'::text) AND ((interaction_status)::text = ANY ((ARRAY['Not Started'::character varying, 'Active'::character varying, 'Completed'::character varying, 'Stopped'::character varying])::text[]))))),
    CONSTRAINT tuition_interactions_dispute_status_check CHECK (((dispute_status)::text = ANY ((ARRAY['None'::character varying, 'Disputed'::character varying, 'Resolved'::character varying])::text[]))),
    CONSTRAINT tuition_interactions_interaction_type_check CHECK (((interaction_type)::text = ANY ((ARRAY['TRIAL_LESSON'::character varying, 'ONGOING_TUITION'::character varying])::text[])))
);


ALTER TABLE public.tuition_interactions OWNER TO postgres;

--
-- Name: confirmed_tuition_interactions; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.confirmed_tuition_interactions AS
 SELECT interaction_id,
    enquiry_id,
    interaction_type,
    interaction_status,
    reported_by_user_id,
    reported_at,
    confirmed_by_user_id,
    confirmed_at,
    dispute_status
   FROM public.tuition_interactions
  WHERE ((confirmed_by_user_id IS NOT NULL) AND ((dispute_status)::text <> 'Disputed'::text));


ALTER VIEW public.confirmed_tuition_interactions OWNER TO postgres;

--
-- Name: education_boards; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.education_boards (
    board_id bigint NOT NULL,
    board_name character varying(100) NOT NULL,
    is_active boolean DEFAULT true NOT NULL
);


ALTER TABLE public.education_boards OWNER TO postgres;

--
-- Name: education_boards_board_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.education_boards ALTER COLUMN board_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.education_boards_board_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: enquiries; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.enquiries (
    enquiry_id bigint NOT NULL,
    parent_profile_id bigint NOT NULL,
    student_id bigint NOT NULL,
    tutor_id bigint NOT NULL,
    message text NOT NULL,
    status character varying(20) DEFAULT 'Pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT enquiries_message_check CHECK ((length(btrim(message)) > 0)),
    CONSTRAINT enquiries_status_check CHECK (((status)::text = ANY ((ARRAY['Pending'::character varying, 'Accepted'::character varying, 'Declined'::character varying, 'Cancelled'::character varying, 'Closed'::character varying])::text[])))
);


ALTER TABLE public.enquiries OWNER TO postgres;

--
-- Name: enquiries_enquiry_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.enquiries ALTER COLUMN enquiry_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.enquiries_enquiry_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: enquiry_cancellation_requests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.enquiry_cancellation_requests (
    cancellation_request_id bigint NOT NULL,
    enquiry_id bigint NOT NULL,
    requested_by_user_id bigint NOT NULL,
    responded_by_user_id bigint,
    reason text,
    status character varying(10) DEFAULT 'Pending'::character varying NOT NULL,
    requested_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    responded_at timestamp with time zone,
    CONSTRAINT chk_cancel_no_self_response CHECK (((responded_by_user_id IS NULL) OR (responded_by_user_id <> requested_by_user_id))),
    CONSTRAINT chk_cancel_state_consistent CHECK (((((status)::text = 'Pending'::text) AND (responded_by_user_id IS NULL) AND (responded_at IS NULL)) OR (((status)::text = ANY ((ARRAY['Confirmed'::character varying, 'Rejected'::character varying])::text[])) AND (responded_by_user_id IS NOT NULL) AND (responded_at IS NOT NULL)))),
    CONSTRAINT enquiry_cancellation_requests_reason_check CHECK (((reason IS NULL) OR (length(btrim(reason)) > 0))),
    CONSTRAINT enquiry_cancellation_requests_status_check CHECK (((status)::text = ANY ((ARRAY['Pending'::character varying, 'Confirmed'::character varying, 'Rejected'::character varying])::text[])))
);


ALTER TABLE public.enquiry_cancellation_requests OWNER TO postgres;

--
-- Name: enquiry_cancellation_requests_cancellation_request_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.enquiry_cancellation_requests ALTER COLUMN cancellation_request_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.enquiry_cancellation_requests_cancellation_request_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: enquiry_responses; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.enquiry_responses (
    response_id bigint NOT NULL,
    enquiry_id bigint NOT NULL,
    responder_user_id bigint NOT NULL,
    response_type character varying(20) NOT NULL,
    response_text text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT enquiry_responses_response_type_check CHECK (((response_type)::text = ANY ((ARRAY['Accepted'::character varying, 'Declined'::character varying, 'Message'::character varying])::text[])))
);


ALTER TABLE public.enquiry_responses OWNER TO postgres;

--
-- Name: enquiry_responses_response_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.enquiry_responses ALTER COLUMN response_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.enquiry_responses_response_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: enquiry_subjects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.enquiry_subjects (
    enquiry_id bigint NOT NULL,
    subject_id bigint NOT NULL
);


ALTER TABLE public.enquiry_subjects OWNER TO postgres;

--
-- Name: grades; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.grades (
    grade_id bigint NOT NULL,
    grade_name character varying(50) NOT NULL,
    sort_order integer NOT NULL,
    education_level character varying(20) NOT NULL,
    CONSTRAINT chk_grades_education_level CHECK (((education_level)::text = ANY ((ARRAY['Schooling'::character varying, 'Junior College'::character varying])::text[])))
);


ALTER TABLE public.grades OWNER TO postgres;

--
-- Name: grades_grade_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.grades ALTER COLUMN grade_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.grades_grade_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: languages; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.languages (
    language_id bigint NOT NULL,
    language_name character varying(80) NOT NULL
);


ALTER TABLE public.languages OWNER TO postgres;

--
-- Name: languages_language_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.languages ALTER COLUMN language_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.languages_language_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: localities; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.localities (
    locality_id bigint NOT NULL,
    locality_name character varying(120) NOT NULL,
    city character varying(100) DEFAULT 'Mumbai'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    latitude numeric(9,6),
    longitude numeric(9,6),
    CONSTRAINT chk_locality_coords_pair CHECK (((latitude IS NULL) = (longitude IS NULL))),
    CONSTRAINT chk_locality_lat_range CHECK (((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric))),
    CONSTRAINT chk_locality_lon_range CHECK (((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric)))
);


ALTER TABLE public.localities OWNER TO postgres;

--
-- Name: localities_locality_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.localities ALTER COLUMN locality_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.localities_locality_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: parent_profiles; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.parent_profiles (
    parent_profile_id bigint NOT NULL,
    user_id bigint NOT NULL,
    preferred_contact_method character varying(20),
    CONSTRAINT parent_profiles_preferred_contact_method_check CHECK ((((preferred_contact_method)::text = ANY ((ARRAY['email'::character varying, 'phone'::character varying])::text[])) OR (preferred_contact_method IS NULL)))
);


ALTER TABLE public.parent_profiles OWNER TO postgres;

--
-- Name: parent_profiles_parent_profile_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.parent_profiles ALTER COLUMN parent_profile_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.parent_profiles_parent_profile_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: profile_moderation_records; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.profile_moderation_records (
    moderation_id bigint NOT NULL,
    tutor_id bigint NOT NULL,
    admin_user_id bigint NOT NULL,
    decision character varying(20) NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT chk_pmr_reason CHECK ((((decision)::text = 'approved'::text) OR ((reason IS NOT NULL) AND (length(btrim(reason)) > 0)))),
    CONSTRAINT profile_moderation_records_decision_check CHECK (((decision)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying, 'changes_requested'::character varying])::text[])))
);


ALTER TABLE public.profile_moderation_records OWNER TO postgres;

--
-- Name: profile_moderation_records_moderation_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.profile_moderation_records ALTER COLUMN moderation_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.profile_moderation_records_moderation_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: reviews; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.reviews (
    review_id bigint NOT NULL,
    interaction_id bigint NOT NULL,
    parent_profile_id bigint NOT NULL,
    tutor_id bigint NOT NULL,
    rating integer NOT NULL,
    review_text text,
    moderation_status character varying(10) DEFAULT 'visible'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT reviews_moderation_status_check CHECK (((moderation_status)::text = ANY ((ARRAY['visible'::character varying, 'hidden'::character varying])::text[]))),
    CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT reviews_review_text_check CHECK (((review_text IS NULL) OR (char_length(review_text) <= 500)))
);


ALTER TABLE public.reviews OWNER TO postgres;

--
-- Name: tutor_profiles; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tutor_profiles (
    tutor_id bigint NOT NULL,
    user_id bigint NOT NULL,
    bio text,
    qualifications_summary text NOT NULL,
    experience_years numeric(4,1) NOT NULL,
    photo_url text,
    offers_home_tuition boolean DEFAULT false NOT NULL,
    offers_online_tuition boolean DEFAULT false NOT NULL,
    profile_status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    time_zone character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
    submitted_for_review_at timestamp with time zone,
    offers_tutor_home_tuition boolean DEFAULT false NOT NULL,
    home_locality_id bigint,
    CONSTRAINT chk_tutor_has_teaching_mode CHECK ((offers_home_tuition OR offers_online_tuition OR offers_tutor_home_tuition)),
    CONSTRAINT chk_tutor_home_locality_required CHECK (((NOT offers_tutor_home_tuition) OR (home_locality_id IS NOT NULL))),
    CONSTRAINT tutor_profiles_experience_years_check CHECK ((experience_years >= (0)::numeric)),
    CONSTRAINT tutor_profiles_profile_status_check CHECK (((profile_status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'published'::character varying, 'rejected'::character varying, 'changes_requested'::character varying])::text[])))
);


ALTER TABLE public.tutor_profiles OWNER TO postgres;

--
-- Name: users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.users (
    user_id bigint NOT NULL,
    full_name character varying(150) NOT NULL,
    email character varying(255) NOT NULL,
    phone character varying(20),
    password_hash text NOT NULL,
    role character varying(20) NOT NULL,
    account_status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT users_account_status_check CHECK (((account_status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying])::text[]))),
    CONSTRAINT users_role_check CHECK (((role)::text = ANY ((ARRAY['parent'::character varying, 'tutor'::character varying, 'admin'::character varying])::text[])))
);


ALTER TABLE public.users OWNER TO postgres;

--
-- Name: public_tutor_search; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.public_tutor_search AS
 SELECT tp.tutor_id,
    u.full_name,
    tp.bio,
    tp.qualifications_summary,
    tp.experience_years,
    tp.photo_url,
    tp.offers_home_tuition,
    tp.offers_online_tuition,
    tp.time_zone,
    (r.review_count)::integer AS review_count,
    r.avg_rating,
    tp.offers_tutor_home_tuition,
        CASE
            WHEN tp.offers_tutor_home_tuition THEN tp.home_locality_id
            ELSE NULL::bigint
        END AS home_locality_id,
        CASE
            WHEN tp.offers_tutor_home_tuition THEN hl.locality_name
            ELSE NULL::character varying
        END AS home_locality_name
   FROM (((public.tutor_profiles tp
     JOIN public.users u ON ((u.user_id = tp.user_id)))
     LEFT JOIN public.localities hl ON ((hl.locality_id = tp.home_locality_id)))
     LEFT JOIN LATERAL ( SELECT count(*) AS review_count,
            round(avg(rv.rating), 2) AS avg_rating
           FROM (public.reviews rv
             JOIN public.confirmed_tuition_interactions ci ON ((ci.interaction_id = rv.interaction_id)))
          WHERE ((rv.tutor_id = tp.tutor_id) AND ((rv.moderation_status)::text = 'visible'::text))) r ON (true))
  WHERE (((tp.profile_status)::text = 'published'::text) AND ((u.account_status)::text = 'active'::text));


ALTER VIEW public.public_tutor_search OWNER TO postgres;

--
-- Name: subjects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.subjects (
    subject_id bigint NOT NULL,
    subject_name character varying(100) NOT NULL,
    is_active boolean DEFAULT true NOT NULL
);


ALTER TABLE public.subjects OWNER TO postgres;

--
-- Name: tutor_fee_options; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tutor_fee_options (
    fee_option_id bigint NOT NULL,
    tutor_id bigint NOT NULL,
    subject_id bigint NOT NULL,
    teaching_mode character varying(10) NOT NULL,
    amount_inr numeric(10,2) NOT NULL,
    fee_unit character varying(15) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    CONSTRAINT tutor_fee_options_amount_inr_check CHECK ((amount_inr > (0)::numeric)),
    CONSTRAINT tutor_fee_options_fee_unit_check CHECK (((fee_unit)::text = ANY ((ARRAY['hourly'::character varying, 'per_session'::character varying, 'monthly'::character varying])::text[]))),
    CONSTRAINT tutor_fee_options_teaching_mode_check CHECK (((teaching_mode)::text = ANY ((ARRAY['home'::character varying, 'online'::character varying, 'tutor_home'::character varying])::text[])))
);


ALTER TABLE public.tutor_fee_options OWNER TO postgres;

--
-- Name: public_tutor_fee_options; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.public_tutor_fee_options AS
 SELECT fo.fee_option_id,
    fo.tutor_id,
    fo.subject_id,
    s.subject_name,
    fo.teaching_mode,
    fo.amount_inr,
    fo.fee_unit
   FROM ((public.tutor_fee_options fo
     JOIN public.subjects s ON ((s.subject_id = fo.subject_id)))
     JOIN public.public_tutor_search p ON ((p.tutor_id = fo.tutor_id)))
  WHERE (fo.is_active AND s.is_active);


ALTER VIEW public.public_tutor_fee_options OWNER TO postgres;

--
-- Name: tutor_offerings; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tutor_offerings (
    tutor_id bigint NOT NULL,
    board_id bigint NOT NULL,
    grade_id bigint NOT NULL,
    subject_id bigint NOT NULL
);


ALTER TABLE public.tutor_offerings OWNER TO postgres;

--
-- Name: public_tutor_offerings; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.public_tutor_offerings AS
 SELECT o.tutor_id,
    o.board_id,
    b.board_name,
    o.grade_id,
    g.grade_name,
    o.subject_id,
    s.subject_name
   FROM ((((public.tutor_offerings o
     JOIN public.public_tutor_search pts ON ((pts.tutor_id = o.tutor_id)))
     JOIN public.education_boards b ON ((b.board_id = o.board_id)))
     JOIN public.grades g ON ((g.grade_id = o.grade_id)))
     JOIN public.subjects s ON ((s.subject_id = o.subject_id)));


ALTER VIEW public.public_tutor_offerings OWNER TO postgres;

--
-- Name: public_tutor_reviews; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.public_tutor_reviews AS
 SELECT rv.review_id,
    rv.tutor_id,
    rv.rating,
    rv.review_text,
    rv.created_at
   FROM ((public.reviews rv
     JOIN public.confirmed_tuition_interactions ci ON ((ci.interaction_id = rv.interaction_id)))
     JOIN public.public_tutor_search p ON ((p.tutor_id = rv.tutor_id)))
  WHERE ((rv.moderation_status)::text = 'visible'::text);


ALTER VIEW public.public_tutor_reviews OWNER TO postgres;

--
-- Name: review_moderation_records; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.review_moderation_records (
    review_moderation_id bigint NOT NULL,
    review_id bigint NOT NULL,
    admin_user_id bigint NOT NULL,
    decision character varying(10) NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT chk_rmr_reason CHECK ((((decision)::text = 'restore'::text) OR ((reason IS NOT NULL) AND (length(btrim(reason)) > 0)))),
    CONSTRAINT review_moderation_records_decision_check CHECK (((decision)::text = ANY ((ARRAY['hide'::character varying, 'restore'::character varying])::text[])))
);


ALTER TABLE public.review_moderation_records OWNER TO postgres;

--
-- Name: review_moderation_records_review_moderation_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.review_moderation_records ALTER COLUMN review_moderation_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.review_moderation_records_review_moderation_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: reviews_review_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.reviews ALTER COLUMN review_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.reviews_review_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: student_profiles; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.student_profiles (
    student_id bigint NOT NULL,
    parent_profile_id bigint NOT NULL,
    student_name character varying(150),
    board_id bigint NOT NULL,
    grade_id bigint NOT NULL
);


ALTER TABLE public.student_profiles OWNER TO postgres;

--
-- Name: student_profiles_student_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.student_profiles ALTER COLUMN student_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.student_profiles_student_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: student_required_subjects; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.student_required_subjects (
    student_id bigint NOT NULL,
    subject_id bigint NOT NULL
);


ALTER TABLE public.student_required_subjects OWNER TO postgres;

--
-- Name: subject_levels; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.subject_levels (
    subject_id bigint NOT NULL,
    education_level character varying(20) NOT NULL,
    CONSTRAINT subject_levels_education_level_check CHECK (((education_level)::text = ANY ((ARRAY['Schooling'::character varying, 'Junior College'::character varying])::text[])))
);


ALTER TABLE public.subject_levels OWNER TO postgres;

--
-- Name: subjects_subject_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.subjects ALTER COLUMN subject_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.subjects_subject_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: tuition_interactions_interaction_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.tuition_interactions ALTER COLUMN interaction_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.tuition_interactions_interaction_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: tutor_availability; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tutor_availability (
    availability_id bigint NOT NULL,
    tutor_id bigint NOT NULL,
    day_of_week smallint NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    CONSTRAINT chk_availability_range CHECK ((end_time > start_time)),
    CONSTRAINT tutor_availability_day_of_week_check CHECK (((day_of_week >= 1) AND (day_of_week <= 7)))
);


ALTER TABLE public.tutor_availability OWNER TO postgres;

--
-- Name: tutor_availability_availability_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.tutor_availability ALTER COLUMN availability_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.tutor_availability_availability_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: tutor_fee_options_fee_option_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.tutor_fee_options ALTER COLUMN fee_option_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.tutor_fee_options_fee_option_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: tutor_profiles_tutor_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.tutor_profiles ALTER COLUMN tutor_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.tutor_profiles_tutor_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: tutor_service_areas; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tutor_service_areas (
    tutor_id bigint NOT NULL,
    locality_id bigint NOT NULL
);


ALTER TABLE public.tutor_service_areas OWNER TO postgres;

--
-- Name: tutor_teaching_languages; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.tutor_teaching_languages (
    tutor_id bigint NOT NULL,
    language_id bigint NOT NULL
);


ALTER TABLE public.tutor_teaching_languages OWNER TO postgres;

--
-- Name: users_user_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.users ALTER COLUMN user_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.users_user_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: verification_records; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.verification_records (
    verification_id bigint NOT NULL,
    tutor_id bigint NOT NULL,
    verification_type character varying(20) NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    reviewed_by_admin_id bigint,
    reviewed_at timestamp with time zone,
    document_reference text,
    CONSTRAINT chk_verification_review_state CHECK (((((status)::text = 'pending'::text) AND (reviewed_by_admin_id IS NULL) AND (reviewed_at IS NULL)) OR (((status)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying])::text[])) AND (reviewed_by_admin_id IS NOT NULL) AND (reviewed_at IS NOT NULL)))),
    CONSTRAINT verification_records_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[]))),
    CONSTRAINT verification_records_verification_type_check CHECK (((verification_type)::text = ANY ((ARRAY['identity'::character varying, 'qualification'::character varying])::text[])))
);


ALTER TABLE public.verification_records OWNER TO postgres;

--
-- Name: verification_records_verification_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.verification_records ALTER COLUMN verification_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.verification_records_verification_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: education_boards education_boards_board_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.education_boards
    ADD CONSTRAINT education_boards_board_name_key UNIQUE (board_name);


--
-- Name: education_boards education_boards_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.education_boards
    ADD CONSTRAINT education_boards_pkey PRIMARY KEY (board_id);


--
-- Name: enquiries enquiries_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiries
    ADD CONSTRAINT enquiries_pkey PRIMARY KEY (enquiry_id);


--
-- Name: enquiry_cancellation_requests enquiry_cancellation_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_cancellation_requests
    ADD CONSTRAINT enquiry_cancellation_requests_pkey PRIMARY KEY (cancellation_request_id);


--
-- Name: enquiry_responses enquiry_responses_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_responses
    ADD CONSTRAINT enquiry_responses_pkey PRIMARY KEY (response_id);


--
-- Name: enquiry_subjects enquiry_subjects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_subjects
    ADD CONSTRAINT enquiry_subjects_pkey PRIMARY KEY (enquiry_id, subject_id);


--
-- Name: tutor_availability ex_availability_no_overlap; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_availability
    ADD CONSTRAINT ex_availability_no_overlap EXCLUDE USING gist (tutor_id WITH =, day_of_week WITH =, public.timerange(start_time, end_time, '[)'::text) WITH &&) WHERE (is_active);


--
-- Name: grades grades_grade_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.grades
    ADD CONSTRAINT grades_grade_name_key UNIQUE (grade_name);


--
-- Name: grades grades_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.grades
    ADD CONSTRAINT grades_pkey PRIMARY KEY (grade_id);


--
-- Name: grades grades_sort_order_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.grades
    ADD CONSTRAINT grades_sort_order_key UNIQUE (sort_order);


--
-- Name: languages languages_language_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.languages
    ADD CONSTRAINT languages_language_name_key UNIQUE (language_name);


--
-- Name: languages languages_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.languages
    ADD CONSTRAINT languages_pkey PRIMARY KEY (language_id);


--
-- Name: localities localities_locality_name_city_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.localities
    ADD CONSTRAINT localities_locality_name_city_key UNIQUE (locality_name, city);


--
-- Name: localities localities_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.localities
    ADD CONSTRAINT localities_pkey PRIMARY KEY (locality_id);


--
-- Name: parent_profiles parent_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.parent_profiles
    ADD CONSTRAINT parent_profiles_pkey PRIMARY KEY (parent_profile_id);


--
-- Name: parent_profiles parent_profiles_user_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.parent_profiles
    ADD CONSTRAINT parent_profiles_user_id_key UNIQUE (user_id);


--
-- Name: profile_moderation_records profile_moderation_records_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.profile_moderation_records
    ADD CONSTRAINT profile_moderation_records_pkey PRIMARY KEY (moderation_id);


--
-- Name: review_moderation_records review_moderation_records_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.review_moderation_records
    ADD CONSTRAINT review_moderation_records_pkey PRIMARY KEY (review_moderation_id);


--
-- Name: reviews reviews_interaction_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_interaction_id_key UNIQUE (interaction_id);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (review_id);


--
-- Name: student_profiles student_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_profiles
    ADD CONSTRAINT student_profiles_pkey PRIMARY KEY (student_id);


--
-- Name: student_required_subjects student_required_subjects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_required_subjects
    ADD CONSTRAINT student_required_subjects_pkey PRIMARY KEY (student_id, subject_id);


--
-- Name: subject_levels subject_levels_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subject_levels
    ADD CONSTRAINT subject_levels_pkey PRIMARY KEY (subject_id, education_level);


--
-- Name: subjects subjects_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_pkey PRIMARY KEY (subject_id);


--
-- Name: subjects subjects_subject_name_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_subject_name_key UNIQUE (subject_name);


--
-- Name: tuition_interactions tuition_interactions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tuition_interactions
    ADD CONSTRAINT tuition_interactions_pkey PRIMARY KEY (interaction_id);


--
-- Name: tutor_availability tutor_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_availability
    ADD CONSTRAINT tutor_availability_pkey PRIMARY KEY (availability_id);


--
-- Name: tutor_fee_options tutor_fee_options_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_fee_options
    ADD CONSTRAINT tutor_fee_options_pkey PRIMARY KEY (fee_option_id);


--
-- Name: tutor_offerings tutor_offerings_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_offerings
    ADD CONSTRAINT tutor_offerings_pkey PRIMARY KEY (tutor_id, board_id, grade_id, subject_id);


--
-- Name: tutor_profiles tutor_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_profiles
    ADD CONSTRAINT tutor_profiles_pkey PRIMARY KEY (tutor_id);


--
-- Name: tutor_profiles tutor_profiles_user_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_profiles
    ADD CONSTRAINT tutor_profiles_user_id_key UNIQUE (user_id);


--
-- Name: tutor_service_areas tutor_service_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_service_areas
    ADD CONSTRAINT tutor_service_areas_pkey PRIMARY KEY (tutor_id, locality_id);


--
-- Name: tutor_teaching_languages tutor_teaching_languages_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_teaching_languages
    ADD CONSTRAINT tutor_teaching_languages_pkey PRIMARY KEY (tutor_id, language_id);


--
-- Name: student_profiles uq_student_parent; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_profiles
    ADD CONSTRAINT uq_student_parent UNIQUE (student_id, parent_profile_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (user_id);


--
-- Name: verification_records verification_records_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.verification_records
    ADD CONSTRAINT verification_records_pkey PRIMARY KEY (verification_id);


--
-- Name: idx_ecr_enquiry; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_ecr_enquiry ON public.enquiry_cancellation_requests USING btree (enquiry_id, requested_at);


--
-- Name: idx_ecr_requester; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_ecr_requester ON public.enquiry_cancellation_requests USING btree (requested_by_user_id);


--
-- Name: idx_enq_parent; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_enq_parent ON public.enquiries USING btree (parent_profile_id);


--
-- Name: idx_enq_student; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_enq_student ON public.enquiries USING btree (student_id);


--
-- Name: idx_enq_tutor_status; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_enq_tutor_status ON public.enquiries USING btree (tutor_id, status);


--
-- Name: idx_er_enquiry; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_er_enquiry ON public.enquiry_responses USING btree (enquiry_id, created_at);


--
-- Name: idx_es_subject; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_es_subject ON public.enquiry_subjects USING btree (subject_id);


--
-- Name: idx_pmr_tutor; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_pmr_tutor ON public.profile_moderation_records USING btree (tutor_id, created_at);


--
-- Name: idx_reviews_parent; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_reviews_parent ON public.reviews USING btree (parent_profile_id);


--
-- Name: idx_reviews_tutor_visible; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_reviews_tutor_visible ON public.reviews USING btree (tutor_id) WHERE ((moderation_status)::text = 'visible'::text);


--
-- Name: idx_rmr_review; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rmr_review ON public.review_moderation_records USING btree (review_id, created_at);


--
-- Name: idx_sl_level; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_sl_level ON public.subject_levels USING btree (education_level);


--
-- Name: idx_srs_subject; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_srs_subject ON public.student_required_subjects USING btree (subject_id);


--
-- Name: idx_tfo_subject; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_tfo_subject ON public.tutor_fee_options USING btree (subject_id, teaching_mode) WHERE is_active;


--
-- Name: idx_tfo_tutor; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_tfo_tutor ON public.tutor_fee_options USING btree (tutor_id);


--
-- Name: idx_ti_enquiry; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_ti_enquiry ON public.tuition_interactions USING btree (enquiry_id);


--
-- Name: idx_ti_reporter; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_ti_reporter ON public.tuition_interactions USING btree (reported_by_user_id);


--
-- Name: idx_to_search; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_to_search ON public.tutor_offerings USING btree (board_id, grade_id, subject_id);


--
-- Name: idx_to_subject; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_to_subject ON public.tutor_offerings USING btree (subject_id);


--
-- Name: idx_tp_tutor_home_locality; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_tp_tutor_home_locality ON public.tutor_profiles USING btree (home_locality_id) WHERE (offers_tutor_home_tuition AND ((profile_status)::text = 'published'::text));


--
-- Name: idx_tsa_locality; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_tsa_locality ON public.tutor_service_areas USING btree (locality_id);


--
-- Name: idx_ttl_language; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_ttl_language ON public.tutor_teaching_languages USING btree (language_id);


--
-- Name: idx_vr_tutor_type; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_vr_tutor_type ON public.verification_records USING btree (tutor_id, verification_type, status);


--
-- Name: uq_cancel_one_pending; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX uq_cancel_one_pending ON public.enquiry_cancellation_requests USING btree (enquiry_id) WHERE ((status)::text = 'Pending'::text);


--
-- Name: uq_enquiry_active_pair; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX uq_enquiry_active_pair ON public.enquiries USING btree (parent_profile_id, tutor_id) WHERE ((status)::text = ANY ((ARRAY['Pending'::character varying, 'Accepted'::character varying])::text[]));


--
-- Name: enquiry_cancellation_requests trg_cancel_request_apply; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_cancel_request_apply AFTER UPDATE OF status ON public.enquiry_cancellation_requests FOR EACH ROW EXECUTE FUNCTION public.fn_cancel_request_apply();


--
-- Name: enquiry_cancellation_requests trg_cancel_request_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_cancel_request_guard BEFORE INSERT OR DELETE OR UPDATE ON public.enquiry_cancellation_requests FOR EACH ROW EXECUTE FUNCTION public.fn_cancel_request_guard();


--
-- Name: enquiries trg_enquiries_cancel_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiries_cancel_guard BEFORE UPDATE OF status ON public.enquiries FOR EACH ROW EXECUTE FUNCTION public.fn_enquiry_cancel_guard();


--
-- Name: enquiries trg_enquiries_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiries_guard BEFORE INSERT OR UPDATE ON public.enquiries FOR EACH ROW EXECUTE FUNCTION public.fn_enquiry_guard();


--
-- Name: enquiries trg_enquiries_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiries_updated_at BEFORE UPDATE ON public.enquiries FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();


--
-- Name: enquiry_responses trg_enquiry_responses_check; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiry_responses_check BEFORE INSERT ON public.enquiry_responses FOR EACH ROW EXECUTE FUNCTION public.fn_enquiry_response_check();


--
-- Name: enquiry_responses trg_enquiry_responses_history; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiry_responses_history BEFORE DELETE OR UPDATE ON public.enquiry_responses FOR EACH ROW EXECUTE FUNCTION public.fn_protect_history();


--
-- Name: enquiry_responses trg_enquiry_responses_sync; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiry_responses_sync AFTER INSERT ON public.enquiry_responses FOR EACH ROW EXECUTE FUNCTION public.fn_sync_enquiry_status();


--
-- Name: enquiry_subjects trg_enquiry_subjects_check; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_enquiry_subjects_check BEFORE INSERT OR UPDATE ON public.enquiry_subjects FOR EACH ROW EXECUTE FUNCTION public.fn_enquiry_subject_check();


--
-- Name: tutor_fee_options trg_fee_option_check; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_fee_option_check BEFORE INSERT OR UPDATE ON public.tutor_fee_options FOR EACH ROW EXECUTE FUNCTION public.fn_fee_option_check();


--
-- Name: tuition_interactions trg_interaction_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_interaction_guard BEFORE INSERT OR UPDATE ON public.tuition_interactions FOR EACH ROW EXECUTE FUNCTION public.fn_interaction_guard();


--
-- Name: tutor_teaching_languages trg_keep_published_language; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_keep_published_language BEFORE DELETE ON public.tutor_teaching_languages FOR EACH ROW EXECUTE FUNCTION public.fn_keep_published_language();


--
-- Name: tutor_offerings trg_offering_delete_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_offering_delete_guard AFTER DELETE ON public.tutor_offerings REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.fn_offering_delete_guard();


--
-- Name: tutor_offerings trg_offering_level_check; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_offering_level_check AFTER INSERT ON public.tutor_offerings FOR EACH ROW EXECUTE FUNCTION public.fn_offering_level_check();


--
-- Name: tutor_offerings trg_offering_review_delete; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_offering_review_delete AFTER DELETE ON public.tutor_offerings REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.fn_offering_review_delete();


--
-- Name: tutor_offerings trg_offering_review_insert; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_offering_review_insert AFTER INSERT ON public.tutor_offerings REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.fn_offering_review_insert();


--
-- Name: parent_profiles trg_parent_profile_role; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_parent_profile_role BEFORE INSERT OR UPDATE OF user_id ON public.parent_profiles FOR EACH ROW EXECUTE FUNCTION public.fn_check_profile_role('parent');


--
-- Name: profile_moderation_records trg_profile_moderation_admin; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_profile_moderation_admin BEFORE INSERT ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION public.fn_require_admin('admin_user_id');


--
-- Name: profile_moderation_records trg_profile_moderation_history; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_profile_moderation_history BEFORE DELETE OR UPDATE ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION public.fn_protect_history();


--
-- Name: profile_moderation_records trg_profile_moderation_sync; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_profile_moderation_sync AFTER INSERT ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION public.fn_profile_moderation_sync();


--
-- Name: tutor_profiles trg_profile_status_audit; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_profile_status_audit BEFORE UPDATE OF profile_status ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION public.fn_profile_status_audit();


--
-- Name: reviews trg_review_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_review_guard BEFORE INSERT OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.fn_review_guard();


--
-- Name: review_moderation_records trg_review_moderation_admin; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_review_moderation_admin BEFORE INSERT ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION public.fn_require_admin('admin_user_id');


--
-- Name: review_moderation_records trg_review_moderation_history; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_review_moderation_history BEFORE DELETE OR UPDATE ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION public.fn_protect_history();


--
-- Name: review_moderation_records trg_review_moderation_sync; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_review_moderation_sync AFTER INSERT ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION public.fn_review_moderation_sync();


--
-- Name: tutor_profiles trg_tutor_mode_fee_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_tutor_mode_fee_guard BEFORE UPDATE OF offers_home_tuition, offers_online_tuition, offers_tutor_home_tuition ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION public.fn_tutor_mode_fee_guard();


--
-- Name: tutor_profiles trg_tutor_profile_guard; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_tutor_profile_guard BEFORE INSERT OR UPDATE ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION public.fn_tutor_profile_guard();


--
-- Name: tutor_profiles trg_tutor_profile_role; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_tutor_profile_role BEFORE INSERT OR UPDATE OF user_id ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION public.fn_check_profile_role('tutor');


--
-- Name: tutor_profiles trg_tutor_time_zone; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_tutor_time_zone BEFORE INSERT OR UPDATE OF time_zone ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION public.fn_check_time_zone();


--
-- Name: users trg_users_role_change; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_users_role_change BEFORE UPDATE OF role ON public.users FOR EACH ROW EXECUTE FUNCTION public.fn_block_role_change();


--
-- Name: verification_records trg_verification_admin; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_verification_admin BEFORE INSERT OR UPDATE OF reviewed_by_admin_id ON public.verification_records FOR EACH ROW EXECUTE FUNCTION public.fn_require_admin('reviewed_by_admin_id');


--
-- Name: verification_records trg_verification_history; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER trg_verification_history BEFORE DELETE OR UPDATE ON public.verification_records FOR EACH ROW EXECUTE FUNCTION public.fn_verification_guard();


--
-- Name: enquiries enquiries_parent_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiries
    ADD CONSTRAINT enquiries_parent_profile_id_fkey FOREIGN KEY (parent_profile_id) REFERENCES public.parent_profiles(parent_profile_id) ON DELETE RESTRICT;


--
-- Name: enquiries enquiries_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiries
    ADD CONSTRAINT enquiries_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE RESTRICT;


--
-- Name: enquiry_cancellation_requests enquiry_cancellation_requests_enquiry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_cancellation_requests
    ADD CONSTRAINT enquiry_cancellation_requests_enquiry_id_fkey FOREIGN KEY (enquiry_id) REFERENCES public.enquiries(enquiry_id) ON DELETE RESTRICT;


--
-- Name: enquiry_cancellation_requests enquiry_cancellation_requests_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_cancellation_requests
    ADD CONSTRAINT enquiry_cancellation_requests_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: enquiry_cancellation_requests enquiry_cancellation_requests_responded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_cancellation_requests
    ADD CONSTRAINT enquiry_cancellation_requests_responded_by_user_id_fkey FOREIGN KEY (responded_by_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: enquiry_responses enquiry_responses_enquiry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_responses
    ADD CONSTRAINT enquiry_responses_enquiry_id_fkey FOREIGN KEY (enquiry_id) REFERENCES public.enquiries(enquiry_id) ON DELETE RESTRICT;


--
-- Name: enquiry_responses enquiry_responses_responder_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_responses
    ADD CONSTRAINT enquiry_responses_responder_user_id_fkey FOREIGN KEY (responder_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: enquiry_subjects enquiry_subjects_enquiry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_subjects
    ADD CONSTRAINT enquiry_subjects_enquiry_id_fkey FOREIGN KEY (enquiry_id) REFERENCES public.enquiries(enquiry_id) ON DELETE CASCADE;


--
-- Name: enquiry_subjects enquiry_subjects_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiry_subjects
    ADD CONSTRAINT enquiry_subjects_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(subject_id) ON DELETE RESTRICT;


--
-- Name: enquiries fk_enquiry_student_owner; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.enquiries
    ADD CONSTRAINT fk_enquiry_student_owner FOREIGN KEY (student_id, parent_profile_id) REFERENCES public.student_profiles(student_id, parent_profile_id) ON DELETE RESTRICT;


--
-- Name: parent_profiles parent_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.parent_profiles
    ADD CONSTRAINT parent_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: profile_moderation_records profile_moderation_records_admin_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.profile_moderation_records
    ADD CONSTRAINT profile_moderation_records_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: profile_moderation_records profile_moderation_records_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.profile_moderation_records
    ADD CONSTRAINT profile_moderation_records_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE RESTRICT;


--
-- Name: review_moderation_records review_moderation_records_admin_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.review_moderation_records
    ADD CONSTRAINT review_moderation_records_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: review_moderation_records review_moderation_records_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.review_moderation_records
    ADD CONSTRAINT review_moderation_records_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.reviews(review_id) ON DELETE RESTRICT;


--
-- Name: reviews reviews_interaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_interaction_id_fkey FOREIGN KEY (interaction_id) REFERENCES public.tuition_interactions(interaction_id) ON DELETE RESTRICT;


--
-- Name: reviews reviews_parent_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_parent_profile_id_fkey FOREIGN KEY (parent_profile_id) REFERENCES public.parent_profiles(parent_profile_id) ON DELETE RESTRICT;


--
-- Name: reviews reviews_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE RESTRICT;


--
-- Name: student_profiles student_profiles_board_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_profiles
    ADD CONSTRAINT student_profiles_board_id_fkey FOREIGN KEY (board_id) REFERENCES public.education_boards(board_id) ON DELETE RESTRICT;


--
-- Name: student_profiles student_profiles_grade_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_profiles
    ADD CONSTRAINT student_profiles_grade_id_fkey FOREIGN KEY (grade_id) REFERENCES public.grades(grade_id) ON DELETE RESTRICT;


--
-- Name: student_profiles student_profiles_parent_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_profiles
    ADD CONSTRAINT student_profiles_parent_profile_id_fkey FOREIGN KEY (parent_profile_id) REFERENCES public.parent_profiles(parent_profile_id) ON DELETE RESTRICT;


--
-- Name: student_required_subjects student_required_subjects_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_required_subjects
    ADD CONSTRAINT student_required_subjects_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.student_profiles(student_id) ON DELETE CASCADE;


--
-- Name: student_required_subjects student_required_subjects_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.student_required_subjects
    ADD CONSTRAINT student_required_subjects_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(subject_id) ON DELETE RESTRICT;


--
-- Name: subject_levels subject_levels_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.subject_levels
    ADD CONSTRAINT subject_levels_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(subject_id) ON DELETE CASCADE;


--
-- Name: tuition_interactions tuition_interactions_confirmed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tuition_interactions
    ADD CONSTRAINT tuition_interactions_confirmed_by_user_id_fkey FOREIGN KEY (confirmed_by_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: tuition_interactions tuition_interactions_enquiry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tuition_interactions
    ADD CONSTRAINT tuition_interactions_enquiry_id_fkey FOREIGN KEY (enquiry_id) REFERENCES public.enquiries(enquiry_id) ON DELETE RESTRICT;


--
-- Name: tuition_interactions tuition_interactions_reported_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tuition_interactions
    ADD CONSTRAINT tuition_interactions_reported_by_user_id_fkey FOREIGN KEY (reported_by_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: tutor_availability tutor_availability_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_availability
    ADD CONSTRAINT tutor_availability_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE CASCADE;


--
-- Name: tutor_fee_options tutor_fee_options_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_fee_options
    ADD CONSTRAINT tutor_fee_options_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(subject_id) ON DELETE RESTRICT;


--
-- Name: tutor_fee_options tutor_fee_options_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_fee_options
    ADD CONSTRAINT tutor_fee_options_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE CASCADE;


--
-- Name: tutor_offerings tutor_offerings_board_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_offerings
    ADD CONSTRAINT tutor_offerings_board_id_fkey FOREIGN KEY (board_id) REFERENCES public.education_boards(board_id) ON DELETE RESTRICT;


--
-- Name: tutor_offerings tutor_offerings_grade_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_offerings
    ADD CONSTRAINT tutor_offerings_grade_id_fkey FOREIGN KEY (grade_id) REFERENCES public.grades(grade_id) ON DELETE RESTRICT;


--
-- Name: tutor_offerings tutor_offerings_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_offerings
    ADD CONSTRAINT tutor_offerings_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(subject_id) ON DELETE RESTRICT;


--
-- Name: tutor_offerings tutor_offerings_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_offerings
    ADD CONSTRAINT tutor_offerings_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE CASCADE;


--
-- Name: tutor_profiles tutor_profiles_home_locality_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_profiles
    ADD CONSTRAINT tutor_profiles_home_locality_id_fkey FOREIGN KEY (home_locality_id) REFERENCES public.localities(locality_id) ON DELETE RESTRICT;


--
-- Name: tutor_profiles tutor_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_profiles
    ADD CONSTRAINT tutor_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: tutor_service_areas tutor_service_areas_locality_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_service_areas
    ADD CONSTRAINT tutor_service_areas_locality_id_fkey FOREIGN KEY (locality_id) REFERENCES public.localities(locality_id) ON DELETE RESTRICT;


--
-- Name: tutor_service_areas tutor_service_areas_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_service_areas
    ADD CONSTRAINT tutor_service_areas_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE CASCADE;


--
-- Name: tutor_teaching_languages tutor_teaching_languages_language_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_teaching_languages
    ADD CONSTRAINT tutor_teaching_languages_language_id_fkey FOREIGN KEY (language_id) REFERENCES public.languages(language_id) ON DELETE RESTRICT;


--
-- Name: tutor_teaching_languages tutor_teaching_languages_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.tutor_teaching_languages
    ADD CONSTRAINT tutor_teaching_languages_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE CASCADE;


--
-- Name: verification_records verification_records_reviewed_by_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.verification_records
    ADD CONSTRAINT verification_records_reviewed_by_admin_id_fkey FOREIGN KEY (reviewed_by_admin_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;


--
-- Name: verification_records verification_records_tutor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.verification_records
    ADD CONSTRAINT verification_records_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES public.tutor_profiles(tutor_id) ON DELETE RESTRICT;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: pg_database_owner
--

GRANT USAGE ON SCHEMA public TO tutorlink_backend;
GRANT USAGE ON SCHEMA public TO tutorlink_public_reader;


--
-- Name: FUNCTION add_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.add_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) TO tutorlink_backend;


--
-- Name: FUNCTION assert_admin_user(p_user_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.assert_admin_user(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.assert_admin_user(p_user_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION get_enquiry_thread(p_user_id bigint, p_enquiry_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.get_enquiry_thread(p_user_id bigint, p_enquiry_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_enquiry_thread(p_user_id bigint, p_enquiry_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION get_public_tutor_profile(p_tutor_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.get_public_tutor_profile(p_tutor_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_public_tutor_profile(p_tutor_id bigint) TO tutorlink_backend;
GRANT ALL ON FUNCTION public.get_public_tutor_profile(p_tutor_id bigint) TO tutorlink_public_reader;


--
-- Name: FUNCTION get_reference_data(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.get_reference_data() FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_reference_data() TO tutorlink_backend;
GRANT ALL ON FUNCTION public.get_reference_data() TO tutorlink_public_reader;


--
-- Name: FUNCTION get_tutor_dashboard(p_user_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.get_tutor_dashboard(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_tutor_dashboard(p_user_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION get_tutor_offering_rows(p_tutor_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.get_tutor_offering_rows(p_tutor_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_tutor_offering_rows(p_tutor_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION get_tutor_profile_for_edit(p_user_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.get_tutor_profile_for_edit(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_tutor_profile_for_edit(p_user_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION list_admin_pending_verifications(p_admin_user_id bigint, p_limit integer, p_offset integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.list_admin_pending_verifications(p_admin_user_id bigint, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_admin_pending_verifications(p_admin_user_id bigint, p_limit integer, p_offset integer) TO tutorlink_backend;


--
-- Name: FUNCTION list_admin_reviews(p_admin_user_id bigint, p_moderation_status text, p_limit integer, p_offset integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.list_admin_reviews(p_admin_user_id bigint, p_moderation_status text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_admin_reviews(p_admin_user_id bigint, p_moderation_status text, p_limit integer, p_offset integer) TO tutorlink_backend;


--
-- Name: FUNCTION list_admin_tutor_queue(p_admin_user_id bigint, p_status text, p_limit integer, p_offset integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.list_admin_tutor_queue(p_admin_user_id bigint, p_status text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_admin_tutor_queue(p_admin_user_id bigint, p_status text, p_limit integer, p_offset integer) TO tutorlink_backend;


--
-- Name: FUNCTION list_my_enquiries(p_user_id bigint, p_status text, p_limit integer, p_offset integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.list_my_enquiries(p_user_id bigint, p_status text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_my_enquiries(p_user_id bigint, p_status text, p_limit integer, p_offset integer) TO tutorlink_backend;


--
-- Name: FUNCTION list_parent_students(p_user_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.list_parent_students(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_parent_students(p_user_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION list_subjects_for_level(p_education_level text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.list_subjects_for_level(p_education_level text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_subjects_for_level(p_education_level text) TO tutorlink_backend;
GRANT ALL ON FUNCTION public.list_subjects_for_level(p_education_level text) TO tutorlink_public_reader;


--
-- Name: FUNCTION parent_id_of_user(p_user_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.parent_id_of_user(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.parent_id_of_user(p_user_id bigint) TO tutorlink_backend;


--
-- Name: FUNCTION remove_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.remove_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_tutor_offerings(p_tutor_id bigint, p_board_id bigint, p_from_grade_id bigint, p_to_grade_id bigint, p_subject_ids bigint[]) TO tutorlink_backend;


--
-- Name: FUNCTION search_tutors(p_mode text, p_locality_id bigint, p_subject_id bigint, p_board_id bigint, p_grade_id bigint, p_language_id bigint, p_max_distance_km numeric); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.search_tutors(p_mode text, p_locality_id bigint, p_subject_id bigint, p_board_id bigint, p_grade_id bigint, p_language_id bigint, p_max_distance_km numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.search_tutors(p_mode text, p_locality_id bigint, p_subject_id bigint, p_board_id bigint, p_grade_id bigint, p_language_id bigint, p_max_distance_km numeric) TO tutorlink_backend;
GRANT ALL ON FUNCTION public.search_tutors(p_mode text, p_locality_id bigint, p_subject_id bigint, p_board_id bigint, p_grade_id bigint, p_language_id bigint, p_max_distance_km numeric) TO tutorlink_public_reader;


--
-- Name: FUNCTION tutor_id_of_user(p_user_id bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.tutor_id_of_user(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tutor_id_of_user(p_user_id bigint) TO tutorlink_backend;


--
-- Name: TABLE tuition_interactions; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tuition_interactions TO tutorlink_backend;


--
-- Name: TABLE confirmed_tuition_interactions; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON TABLE public.confirmed_tuition_interactions TO tutorlink_backend;


--
-- Name: TABLE education_boards; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.education_boards TO tutorlink_backend;


--
-- Name: TABLE enquiries; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.enquiries TO tutorlink_backend;


--
-- Name: TABLE enquiry_cancellation_requests; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.enquiry_cancellation_requests TO tutorlink_backend;


--
-- Name: TABLE enquiry_responses; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE public.enquiry_responses TO tutorlink_backend;


--
-- Name: TABLE enquiry_subjects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.enquiry_subjects TO tutorlink_backend;


--
-- Name: TABLE grades; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.grades TO tutorlink_backend;


--
-- Name: TABLE languages; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.languages TO tutorlink_backend;


--
-- Name: TABLE localities; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.localities TO tutorlink_backend;


--
-- Name: TABLE parent_profiles; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.parent_profiles TO tutorlink_backend;


--
-- Name: TABLE profile_moderation_records; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.profile_moderation_records TO tutorlink_backend;


--
-- Name: TABLE reviews; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.reviews TO tutorlink_backend;


--
-- Name: TABLE tutor_profiles; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tutor_profiles TO tutorlink_backend;


--
-- Name: TABLE users; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.users TO tutorlink_backend;


--
-- Name: TABLE public_tutor_search; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON TABLE public.public_tutor_search TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_search TO tutorlink_public_reader;


--
-- Name: TABLE subjects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.subjects TO tutorlink_backend;


--
-- Name: TABLE tutor_fee_options; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tutor_fee_options TO tutorlink_backend;


--
-- Name: TABLE public_tutor_fee_options; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON TABLE public.public_tutor_fee_options TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_fee_options TO tutorlink_public_reader;


--
-- Name: TABLE tutor_offerings; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON TABLE public.tutor_offerings TO tutorlink_backend;


--
-- Name: TABLE public_tutor_offerings; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON TABLE public.public_tutor_offerings TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_offerings TO tutorlink_public_reader;


--
-- Name: TABLE public_tutor_reviews; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON TABLE public.public_tutor_reviews TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_reviews TO tutorlink_public_reader;


--
-- Name: TABLE review_moderation_records; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE public.review_moderation_records TO tutorlink_backend;


--
-- Name: TABLE student_profiles; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.student_profiles TO tutorlink_backend;


--
-- Name: TABLE student_required_subjects; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.student_required_subjects TO tutorlink_backend;


--
-- Name: TABLE subject_levels; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.subject_levels TO tutorlink_backend;


--
-- Name: TABLE tutor_availability; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tutor_availability TO tutorlink_backend;


--
-- Name: TABLE tutor_service_areas; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tutor_service_areas TO tutorlink_backend;


--
-- Name: TABLE tutor_teaching_languages; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.tutor_teaching_languages TO tutorlink_backend;


--
-- Name: TABLE verification_records; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.verification_records TO tutorlink_backend;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO tutorlink_backend;


--
-- PostgreSQL database dump complete
--

\unrestrict 8QL2bkXVXgdz2yDlOB4tJb1EtmOWMp1L7JwpcK4VsqCv6QUHexnEdVpxBE85Dkm
