-- Minimal subset of the TutorLink schema (db_descibe.txt v4) for the REAL PostgreSQL integration tests.
-- Included: every table, constraint, trigger and function that the admin / moderation / verification workflows touch.
-- Function and trigger bodies are copied verbatim from the description, EXCEPT (1) the INSERT branch of fn_review_guard,
-- which is shortened (it needs the enquiry tables), and (2) fn_require_admin(), which mirrors migration 001
-- (active admin required). NOT included: enquiry tables and the
-- fee/offering/enquiry triggers (reviews and interactions are seeded with triggers disabled; see conftest.py).
-- Applied only to a throw-away database named tutorlink_test_*; never run this against a real database.

CREATE TABLE users (
  user_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name varchar(150) NOT NULL, email varchar(255) NOT NULL UNIQUE, phone varchar(20),
  password_hash text NOT NULL,
  role varchar(20) NOT NULL CHECK (role IN ('parent','tutor','admin')),
  account_status varchar(20) NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE localities (locality_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, locality_name varchar(120) NOT NULL,
  city varchar(100) NOT NULL DEFAULT 'Mumbai', is_active boolean NOT NULL DEFAULT true, UNIQUE (locality_name, city));
CREATE TABLE languages (language_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, language_name varchar(80) NOT NULL UNIQUE);
CREATE TABLE education_boards (board_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, board_name varchar(100) NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true);
CREATE TABLE grades (grade_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, grade_name varchar(50) NOT NULL UNIQUE,
  sort_order integer NOT NULL UNIQUE, education_level varchar(20) NOT NULL);
CREATE TABLE subjects (subject_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, subject_name varchar(100) NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true);
CREATE TABLE parent_profiles (parent_profile_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE RESTRICT, preferred_contact_method varchar(20));
CREATE TABLE tutor_profiles (
  tutor_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE RESTRICT,
  bio text, qualifications_summary text NOT NULL, experience_years numeric(4,1) NOT NULL CHECK (experience_years >= 0),
  photo_url text, offers_home_tuition boolean NOT NULL DEFAULT false, offers_online_tuition boolean NOT NULL DEFAULT false,
  profile_status varchar(30) NOT NULL DEFAULT 'draft'
    CHECK (profile_status IN ('draft','pending_review','published','rejected','changes_requested')),
  time_zone varchar(64) NOT NULL DEFAULT 'Asia/Kolkata', submitted_for_review_at timestamptz,
  offers_tutor_home_tuition boolean NOT NULL DEFAULT false,
  home_locality_id bigint REFERENCES localities(locality_id) ON DELETE RESTRICT,
  CONSTRAINT chk_tutor_has_teaching_mode CHECK (offers_home_tuition OR offers_online_tuition OR offers_tutor_home_tuition),
  CONSTRAINT chk_tutor_home_locality_required CHECK ((NOT offers_tutor_home_tuition) OR (home_locality_id IS NOT NULL)));
CREATE TABLE tutor_offerings (tutor_id bigint NOT NULL REFERENCES tutor_profiles ON DELETE CASCADE,
  board_id bigint NOT NULL REFERENCES education_boards, grade_id bigint NOT NULL REFERENCES grades,
  subject_id bigint NOT NULL REFERENCES subjects, PRIMARY KEY (tutor_id, board_id, grade_id, subject_id));
CREATE TABLE tutor_fee_options (fee_option_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tutor_id bigint NOT NULL REFERENCES tutor_profiles ON DELETE CASCADE, subject_id bigint NOT NULL REFERENCES subjects,
  teaching_mode varchar(10) NOT NULL, amount_inr numeric(10,2) NOT NULL CHECK (amount_inr > 0),
  fee_unit varchar(15) NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE tutor_service_areas (tutor_id bigint NOT NULL REFERENCES tutor_profiles ON DELETE CASCADE,
  locality_id bigint NOT NULL REFERENCES localities, PRIMARY KEY (tutor_id, locality_id));
CREATE TABLE tutor_teaching_languages (tutor_id bigint NOT NULL REFERENCES tutor_profiles ON DELETE CASCADE,
  language_id bigint NOT NULL REFERENCES languages, PRIMARY KEY (tutor_id, language_id));
CREATE TABLE verification_records (
  verification_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tutor_id bigint NOT NULL REFERENCES tutor_profiles(tutor_id) ON DELETE RESTRICT,
  verification_type varchar(20) NOT NULL CHECK (verification_type IN ('identity','qualification')),
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by_admin_id bigint REFERENCES users(user_id) ON DELETE RESTRICT, reviewed_at timestamptz, document_reference text,
  CONSTRAINT chk_verification_review_state CHECK (
    (status = 'pending' AND reviewed_by_admin_id IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved','rejected') AND reviewed_by_admin_id IS NOT NULL AND reviewed_at IS NOT NULL)));
CREATE INDEX idx_vr_tutor_type ON verification_records (tutor_id, verification_type, status);
CREATE TABLE profile_moderation_records (
  moderation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tutor_id bigint NOT NULL REFERENCES tutor_profiles(tutor_id) ON DELETE RESTRICT,
  admin_user_id bigint NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  decision varchar(20) NOT NULL CHECK (decision IN ('approved','rejected','changes_requested')),
  reason text, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_pmr_reason CHECK (decision = 'approved' OR (reason IS NOT NULL AND length(btrim(reason)) > 0)));
CREATE INDEX idx_pmr_tutor ON profile_moderation_records (tutor_id, created_at);
-- Simplification: no FK to enquiries / interactions here (those tables are outside this subset).
CREATE TABLE tuition_interactions (interaction_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, enquiry_id bigint NOT NULL,
  interaction_type varchar(20) NOT NULL, interaction_status varchar(20) NOT NULL, reported_by_user_id bigint NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, confirmed_by_user_id bigint, confirmed_at timestamptz,
  dispute_status varchar(10) NOT NULL DEFAULT 'None' CHECK (dispute_status IN ('None','Disputed','Resolved')));
CREATE TABLE reviews (
  review_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, interaction_id bigint NOT NULL UNIQUE,
  parent_profile_id bigint NOT NULL REFERENCES parent_profiles ON DELETE RESTRICT,
  tutor_id bigint NOT NULL REFERENCES tutor_profiles ON DELETE RESTRICT,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5), review_text text CHECK (review_text IS NULL OR char_length(review_text) <= 500),
  moderation_status varchar(10) NOT NULL DEFAULT 'visible' CHECK (moderation_status IN ('visible','hidden')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE review_moderation_records (
  review_moderation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id bigint NOT NULL REFERENCES reviews(review_id) ON DELETE RESTRICT,
  admin_user_id bigint NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  decision varchar(10) NOT NULL CHECK (decision IN ('hide','restore')), reason text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_rmr_reason CHECK (decision = 'restore' OR (reason IS NOT NULL AND length(btrim(reason)) > 0)));
CREATE INDEX idx_rmr_review ON review_moderation_records (review_id, created_at);

CREATE FUNCTION public.assert_admin_user(p_user_id bigint) RETURNS void LANGUAGE plpgsql STABLE AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users
                  WHERE user_id = p_user_id AND role = 'admin' AND account_status = 'active') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = 'TL403';
  END IF;
END $function$;

CREATE FUNCTION public.fn_protect_history() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  RAISE EXCEPTION '% is append-only: % not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END $function$;

-- NOT verbatim from db_descibe.txt: this mirrors database/migrations/001_admin_authorization_active_status.sql (active
-- admin required; NULL id allowed only for a pending verification_records row). Keep the two bodies identical.
CREATE FUNCTION public.fn_require_admin() RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_id     BIGINT;
  v_role   VARCHAR(20);
  v_status VARCHAR(20);
BEGIN
  v_id := (to_jsonb(NEW) ->> TG_ARGV[0])::bigint;

  IF v_id IS NULL THEN
    -- Only a PENDING verification record legitimately has no reviewer.
    IF TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'verification_records'
       AND (to_jsonb(NEW) ->> 'status') = 'pending' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An active admin is required for this operation'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT role, account_status INTO v_role, v_status
    FROM public.users WHERE user_id = v_id;

  IF v_role IS DISTINCT FROM 'admin' OR v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'User % is not an active admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $function$;

CREATE FUNCTION public.fn_profile_moderation_sync() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.decision IN ('rejected','changes_requested') THEN
    UPDATE tutor_profiles SET profile_status = NEW.decision
     WHERE tutor_id = NEW.tutor_id
       AND profile_status IN ('pending_review','published');
  END IF;
  RETURN NULL;
END $function$;

CREATE FUNCTION public.fn_profile_status_audit() RETURNS trigger LANGUAGE plpgsql AS $function$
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
END $function$;

CREATE FUNCTION public.fn_verification_guard() RETURNS trigger LANGUAGE plpgsql AS $function$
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
END $function$;

CREATE FUNCTION public.fn_review_moderation_sync() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  UPDATE reviews
     SET moderation_status = CASE NEW.decision WHEN 'hide' THEN 'hidden' ELSE 'visible' END
   WHERE review_id = NEW.review_id;
  RETURN NULL;
END $function$;

-- TEST-SCHEMA VARIANT:
-- The integration schema intentionally omits enquiries. Therefore this test-only
-- trigger validates the interaction facts available in this subset, but cannot
-- validate that the review's parent/tutor match the enquiry. The production
-- function must retain its full enquiry-based validation in the real schema.
CREATE FUNCTION public.fn_review_guard() RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_type VARCHAR;
  v_istatus VARCHAR;
  v_confirmed BIGINT;
  v_dispute VARCHAR;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT interaction_type, interaction_status, confirmed_by_user_id, dispute_status
      INTO v_type, v_istatus, v_confirmed, v_dispute
      FROM tuition_interactions
     WHERE interaction_id = NEW.interaction_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Interaction % not found', NEW.interaction_id
        USING ERRCODE = 'check_violation';
    END IF;

    IF NOT ((v_type = 'TRIAL_LESSON' AND v_istatus = 'Completed')
         OR (v_type = 'ONGOING_TUITION' AND v_istatus IN ('Active','Completed')))
       OR v_confirmed IS NULL
       OR v_dispute IS DISTINCT FROM 'None' THEN
      RAISE EXCEPTION 'Interaction % is not eligible for a review in the integration-test schema',
        NEW.interaction_id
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
END $function$;

CREATE FUNCTION public.fn_tutor_profile_guard() RETURNS trigger LANGUAGE plpgsql AS $function$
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
END $function$;

CREATE FUNCTION public.list_admin_pending_verifications(p_admin_user_id bigint, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(verification_id bigint, tutor_id bigint, tutor_name character varying, verification_type character varying, document_reference text)
 LANGUAGE plpgsql STABLE AS $function$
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
END $function$;

CREATE FUNCTION public.list_admin_reviews(p_admin_user_id bigint, p_moderation_status text DEFAULT NULL::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(review_id bigint, tutor_id bigint, tutor_name character varying, parent_name character varying, rating integer, review_text text, moderation_status character varying, created_at timestamp with time zone, dispute_status character varying, last_decision character varying, last_reason text)
 LANGUAGE plpgsql STABLE AS $function$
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
END $function$;

CREATE FUNCTION public.list_admin_tutor_queue(p_admin_user_id bigint, p_status text DEFAULT 'pending_review'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(tutor_id bigint, full_name character varying, profile_status character varying, submitted_for_review_at timestamp with time zone, identity_status character varying, identity_document_reference text, qualification_status character varying, qualification_document_reference text, latest_decision character varying, latest_decision_at timestamp with time zone)
 LANGUAGE plpgsql STABLE AS $function$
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
END $function$;

CREATE TRIGGER trg_profile_moderation_admin BEFORE INSERT ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_require_admin('admin_user_id');
CREATE TRIGGER trg_profile_moderation_history BEFORE DELETE OR UPDATE ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_protect_history();
CREATE TRIGGER trg_profile_moderation_sync AFTER INSERT ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_profile_moderation_sync();
CREATE TRIGGER trg_review_moderation_admin BEFORE INSERT ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_require_admin('admin_user_id');
CREATE TRIGGER trg_review_moderation_history BEFORE DELETE OR UPDATE ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_protect_history();
CREATE TRIGGER trg_review_moderation_sync AFTER INSERT ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_review_moderation_sync();
CREATE TRIGGER trg_review_guard BEFORE INSERT OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION fn_review_guard();
CREATE TRIGGER trg_profile_status_audit BEFORE UPDATE OF profile_status ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION fn_profile_status_audit();
CREATE TRIGGER trg_tutor_profile_guard BEFORE INSERT OR UPDATE ON public.tutor_profiles FOR EACH ROW EXECUTE FUNCTION fn_tutor_profile_guard();
CREATE TRIGGER trg_verification_admin BEFORE INSERT OR UPDATE OF reviewed_by_admin_id ON public.verification_records FOR EACH ROW EXECUTE FUNCTION fn_require_admin('reviewed_by_admin_id');
CREATE TRIGGER trg_verification_history BEFORE DELETE OR UPDATE ON public.verification_records FOR EACH ROW EXECUTE FUNCTION fn_verification_guard();

-- Grants for the application role: the same as tutorlink_backend in the description (section 10) for these tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON users, parent_profiles, tutor_profiles, tutor_fee_options, tutor_service_areas,
  tutor_teaching_languages, verification_records, profile_moderation_records, reviews, tuition_interactions,
  localities, languages, education_boards, grades, subjects TO tutorlink_backend_test;
GRANT SELECT ON tutor_offerings TO tutorlink_backend_test;                       -- SELECT only, as in production
GRANT SELECT, INSERT ON review_moderation_records TO tutorlink_backend_test;     -- append-only, as in production
GRANT EXECUTE ON FUNCTION assert_admin_user(bigint), list_admin_pending_verifications(bigint, integer, integer),
  list_admin_reviews(bigint, text, integer, integer), list_admin_tutor_queue(bigint, text, integer, integer)
  TO tutorlink_backend_test;
