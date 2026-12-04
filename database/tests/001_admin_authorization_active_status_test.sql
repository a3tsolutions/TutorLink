-- SQL tests for migration 001_admin_authorization_active_status.sql
--
-- WHAT THIS IS: a plain psql script. Every case prints "PASS: <label>" or aborts with "FAIL [<label>]: ...".
-- HOW IT MUST BE RUN (Phase 5, after approval; NOT run yet):
--   * Only in a disposable database named tutorlink_scratch_<hex> or tutorlink_test_<hex> (the guard below refuses
--     every other name, including tutorlink_db and tutorlink_test), on a throw-away PostgreSQL cluster.
--   * The database holds the v4 schema (database/tutorlink_db_schema_only.sql) with migration 001 already applied.
--   * Connected as a SUPERUSER of that throw-away cluster (needed for SET session_replication_role during seeding only).
--   * psql -v ON_ERROR_STOP=1 -f database/tests/001_admin_authorization_active_status_test.sql <scratch database>
-- The whole script runs in ONE transaction and ends with ROLLBACK, so it leaves no data behind. It creates no roles and
-- changes no persistent object. The guard below refuses to run unless migration 001 is applied, so this script checks the
-- migrated behaviour only; it cannot demonstrate the original gap (the original body is in the rollback file).
--
-- Trigger-raised errors and CHECK-constraint errors share SQLSTATE 23514 (check_violation). They are told apart by the
-- constraint name: a trigger error has none; a CHECK error carries chk_verification_review_state. The two NULL-reviewer
-- verification cases are deliberately separate tests for that reason.

\set ON_ERROR_STOP on

BEGIN;

-- ---------------------------------------------------------------------------------------------- safety guard
DO $$
BEGIN
  IF current_database() !~ '^tutorlink_(scratch|test)_[0-9a-f]{4,}$' THEN
    RAISE EXCEPTION 'Refusing to run in database "%": use a disposable tutorlink_scratch_<hex> database', current_database();
  END IF;
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Run as a superuser of the throw-away cluster (seeding disables triggers).';
  END IF;
  IF to_regprocedure('public.fn_require_admin()') IS NULL
     OR pg_get_functiondef('public.fn_require_admin()'::regprocedure) NOT LIKE '%account_status%' THEN
    RAISE EXCEPTION 'Apply migration 001_admin_authorization_active_status.sql before running these tests.';
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------- helpers
CREATE FUNCTION pg_temp.expect_ok(p_label text, p_stmt text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_state text; v_msg text;
BEGIN
  BEGIN
    EXECUTE p_stmt;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RAISE EXCEPTION 'FAIL [%]: expected success, got SQLSTATE % (%)', p_label, v_state, v_msg;
  END;
  RAISE NOTICE 'PASS: %', p_label;
END $f$;

-- p_constraint NULL  => the error must come from a TRIGGER (no constraint name).
-- p_constraint given => the error must come from THAT constraint.
CREATE FUNCTION pg_temp.expect_error(p_label text, p_stmt text, p_sqlstate text,
                                     p_constraint text DEFAULT NULL, p_message_like text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_state text; v_con text; v_msg text;
BEGIN
  BEGIN
    EXECUTE p_stmt;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_con = CONSTRAINT_NAME, v_msg = MESSAGE_TEXT;
    v_con := NULLIF(v_con, '');
    IF v_state IS DISTINCT FROM p_sqlstate THEN
      RAISE EXCEPTION 'FAIL [%]: expected SQLSTATE %, got % (%)', p_label, p_sqlstate, v_state, v_msg;
    END IF;
    IF v_con IS DISTINCT FROM p_constraint THEN
      RAISE EXCEPTION 'FAIL [%]: expected constraint %, got % (%)', p_label, coalesce(p_constraint, '<none: trigger>'),
        coalesce(v_con, '<none: trigger>'), v_msg;
    END IF;
    IF p_message_like IS NOT NULL AND v_msg NOT LIKE p_message_like THEN
      RAISE EXCEPTION 'FAIL [%]: message "%" does not match "%"', p_label, v_msg, p_message_like;
    END IF;
    RAISE NOTICE 'PASS: %', p_label;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL [%]: statement succeeded but SQLSTATE % was expected', p_label, p_sqlstate;
END $f$;

-- ---------------------------------------------------------------------------------------------- seed (triggers OFF)
SET LOCAL session_replication_role = replica;

INSERT INTO users (user_id, full_name, email, phone, password_hash, role, account_status) OVERRIDING SYSTEM VALUE VALUES
  (910001, 'Active Admin',    'active.admin@scratch.test',    '9000000001', 'x', 'admin',  'active'),
  (910002, 'Suspended Admin', 'suspended.admin@scratch.test', '9000000002', 'x', 'admin',  'suspended'),
  (910003, 'A Parent',        'parent@scratch.test',          '9000000003', 'x', 'parent', 'active'),
  (910004, 'A Tutor',         'tutor@scratch.test',           '9000000004', 'x', 'tutor',  'active');

INSERT INTO tutor_profiles (tutor_id, user_id, bio, qualifications_summary, experience_years, offers_online_tuition, profile_status)
  OVERRIDING SYSTEM VALUE VALUES (910001, 910004, 'Bio', 'MSc', 3, true, 'pending_review');

INSERT INTO parent_profiles (parent_profile_id, user_id) OVERRIDING SYSTEM VALUE VALUES (910001, 910003);

INSERT INTO tuition_interactions (interaction_id, enquiry_id, interaction_type, interaction_status, reported_by_user_id,
                                  confirmed_by_user_id, confirmed_at)
  OVERRIDING SYSTEM VALUE VALUES (910001, 910001, 'TRIAL_LESSON', 'Completed', 910003, 910004, now());

INSERT INTO reviews (review_id, interaction_id, parent_profile_id, tutor_id, rating, review_text, moderation_status)
  OVERRIDING SYSTEM VALUE VALUES (910001, 910001, 910001, 910001, 4, 'Good lessons', 'visible');

-- ---------------------------------------------------------------------------------------------- triggers ON again
SET LOCAL session_replication_role = origin;

-- ================================================================ 0. wiring is unchanged
SELECT pg_temp.expect_ok('M1 exactly the three expected triggers use fn_require_admin()', $$
  DO $d$ BEGIN
    IF (SELECT array_agg(c.relname || '.' || t.tgname ORDER BY t.tgname)
          FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE t.tgfoid = 'public.fn_require_admin()'::regprocedure AND NOT t.tgisinternal)
       IS DISTINCT FROM ARRAY['profile_moderation_records.trg_profile_moderation_admin',
                              'review_moderation_records.trg_review_moderation_admin',
                              'verification_records.trg_verification_admin'] THEN
      RAISE EXCEPTION 'unexpected trigger set';
    END IF;
  END $d$;
$$);

SELECT pg_temp.expect_ok('M2 fn_require_admin() is still SECURITY INVOKER', $$
  DO $d$ BEGIN
    IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_require_admin()'::regprocedure) THEN
      RAISE EXCEPTION 'function became SECURITY DEFINER';
    END IF;
  END $d$;
$$);

-- ================================================================ 1. profile moderation
-- Expected: only the active admin (910001) succeeds; every other id, and NULL, is a TRIGGER check_violation.
SELECT pg_temp.expect_ok('P1 active admin may record a profile moderation',
  $$INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (910001, 910001, 'approved')$$);
SELECT pg_temp.expect_error('P2 suspended admin is rejected (trigger, 23514)',
  $$INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (910001, 910002, 'approved')$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('P3 non-admin (parent) is rejected (trigger, 23514)',
  $$INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (910001, 910003, 'approved')$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('P4 nonexistent admin id is rejected (trigger, 23514)',
  $$INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (910001, 999999999, 'approved')$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('P5 NULL admin id is rejected by the trigger, not by NOT NULL (23514, not 23502)',
  $$INSERT INTO profile_moderation_records (tutor_id, admin_user_id, decision) VALUES (910001, NULL, 'approved')$$,
  '23514', NULL, 'An active admin is required%');

-- ================================================================ 2. review moderation
SELECT pg_temp.expect_ok('R1 active admin may hide a review',
  $$INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (910001, 910001, 'hide', 'Abusive')$$);
SELECT pg_temp.expect_error('R2 suspended admin is rejected (trigger, 23514)',
  $$INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (910001, 910002, 'hide', 'Abusive')$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('R3 non-admin (parent) is rejected (trigger, 23514)',
  $$INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (910001, 910003, 'hide', 'Abusive')$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('R4 nonexistent admin id is rejected (trigger, 23514)',
  $$INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (910001, 999999999, 'hide', 'Abusive')$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('R5 NULL admin id is rejected by the trigger, not by NOT NULL (23514, not 23502)',
  $$INSERT INTO review_moderation_records (review_id, admin_user_id, decision, reason) VALUES (910001, NULL, 'hide', 'Abusive')$$,
  '23514', NULL, 'An active admin is required%');

-- ================================================================ 3. verification: pending records
SELECT pg_temp.expect_ok('V1 pending verification records need no reviewer (10 rows, trigger allows NULL)', $$
  INSERT INTO verification_records (verification_id, tutor_id, verification_type, document_reference)
  OVERRIDING SYSTEM VALUE
  SELECT 910000 + n, 910001, 'identity', 'ref-' || n FROM generate_series(1, 10) AS n
$$);
SELECT pg_temp.expect_ok('V2 a pending row may be updated with reviewed_by_admin_id left NULL (trigger fires, NULL allowed)',
  $$UPDATE verification_records SET reviewed_by_admin_id = NULL WHERE verification_id = 910010$$);

-- ================================================================ 4. verification: NULL reviewer, kept SEPARATE
-- 4a. INSERT of a decided row with NULL reviewer: stopped by the TRIGGER (no constraint name).
SELECT pg_temp.expect_error('N1 INSERT approved with NULL reviewer: rejected by the TRIGGER',
  $$INSERT INTO verification_records (tutor_id, verification_type, status, reviewed_at, document_reference)
    VALUES (910001, 'qualification', 'approved', now(), 'x')$$,
  '23514', NULL, 'An active admin is required%');
SELECT pg_temp.expect_error('N2 INSERT rejected with NULL reviewer: rejected by the TRIGGER',
  $$INSERT INTO verification_records (tutor_id, verification_type, status, reviewed_at, document_reference)
    VALUES (910001, 'qualification', 'rejected', now(), 'x')$$,
  '23514', NULL, 'An active admin is required%');

-- 4b. status-only UPDATE pending -> decided: reviewed_by_admin_id is NOT in the SET list, so trg_verification_admin does
--     not fire; the existing CHECK constraint stops it (constraint name present).
SELECT pg_temp.expect_error('N3 status-only UPDATE pending->approved (NULL reviewer): rejected by the CHECK constraint',
  $$UPDATE verification_records SET status = 'approved' WHERE verification_id = 910008$$,
  '23514', 'chk_verification_review_state');
SELECT pg_temp.expect_error('N4 status-only UPDATE pending->rejected (NULL reviewer): rejected by the CHECK constraint',
  $$UPDATE verification_records SET status = 'rejected' WHERE verification_id = 910009$$,
  '23514', 'chk_verification_review_state');

-- ================================================================ 5. verification: decisions
SELECT pg_temp.expect_ok('D1 active admin may approve a pending verification',
  $$UPDATE verification_records SET status = 'approved', reviewed_by_admin_id = 910001, reviewed_at = now() WHERE verification_id = 910001$$);
SELECT pg_temp.expect_ok('D2 active admin may reject a pending verification',
  $$UPDATE verification_records SET status = 'rejected', reviewed_by_admin_id = 910001, reviewed_at = now() WHERE verification_id = 910002$$);

SELECT pg_temp.expect_error('D3 suspended admin cannot approve (trigger, 23514)',
  $$UPDATE verification_records SET status = 'approved', reviewed_by_admin_id = 910002, reviewed_at = now() WHERE verification_id = 910003$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('D4 suspended admin cannot reject (trigger, 23514)',
  $$UPDATE verification_records SET status = 'rejected', reviewed_by_admin_id = 910002, reviewed_at = now() WHERE verification_id = 910004$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('D5 non-admin cannot approve (trigger, 23514)',
  $$UPDATE verification_records SET status = 'approved', reviewed_by_admin_id = 910003, reviewed_at = now() WHERE verification_id = 910005$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('D6 non-admin cannot reject (trigger, 23514)',
  $$UPDATE verification_records SET status = 'rejected', reviewed_by_admin_id = 910003, reviewed_at = now() WHERE verification_id = 910006$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('D7 nonexistent admin id cannot decide (trigger, 23514)',
  $$UPDATE verification_records SET status = 'approved', reviewed_by_admin_id = 999999999, reviewed_at = now() WHERE verification_id = 910007$$,
  '23514', NULL, '%is not an active admin%');
SELECT pg_temp.expect_error('D8 INSERT of a decided row by a suspended admin is rejected (trigger, 23514)',
  $$INSERT INTO verification_records (tutor_id, verification_type, status, reviewed_by_admin_id, reviewed_at, document_reference)
    VALUES (910001, 'qualification', 'approved', 910002, now(), 'x')$$,
  '23514', NULL, '%is not an active admin%');

-- ================================================================ 6. existing history protections still work
SELECT pg_temp.expect_error('H1 a decided verification cannot be edited (23001 restrict_violation)',
  $$UPDATE verification_records SET document_reference = 'changed' WHERE verification_id = 910001$$, '23001');
SELECT pg_temp.expect_error('H2 a decided verification cannot be reset to pending (23001)',
  $$UPDATE verification_records SET status = 'pending', reviewed_by_admin_id = NULL, reviewed_at = NULL WHERE verification_id = 910002$$, '23001');
SELECT pg_temp.expect_error('H3 verification history cannot be deleted (23001)',
  $$DELETE FROM verification_records WHERE verification_id = 910001$$, '23001');
SELECT pg_temp.expect_error('H4 profile moderation history cannot be updated (23001)',
  $$UPDATE profile_moderation_records SET reason = 'x' WHERE tutor_id = 910001$$, '23001');
SELECT pg_temp.expect_error('H5 review moderation history cannot be deleted (23001)',
  $$DELETE FROM review_moderation_records WHERE review_id = 910001$$, '23001');

-- The still-pending rows of the failed cases were not changed by any failed statement.
SELECT pg_temp.expect_ok('S1 rows from failed decisions are still pending with no reviewer', $$
  DO $d$ BEGIN
    IF (SELECT count(*) FROM verification_records
         WHERE verification_id IN (910003, 910004, 910005, 910006, 910007, 910008, 910009)
           AND status = 'pending' AND reviewed_by_admin_id IS NULL AND reviewed_at IS NULL) <> 7 THEN
      RAISE EXCEPTION 'a failed decision changed a row';
    END IF;
  END $d$;
$$);

\echo 'ALL CASES PASSED (rolling back; nothing was kept)'

ROLLBACK;
