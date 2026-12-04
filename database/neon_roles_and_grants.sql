-- Rebuild the database roles/ACLs after a pg_restore --no-owner --no-acl restore.
-- Run as tutorlink_owner against the NEON target database only, never against the local application database (tutorlink_db or
-- the restore-test database): the local owner is postgres, so the ownership precondition below stops it there. Role
-- creation/password setup is in NEON_MIGRATION.md.
-- This mirrors the reviewed per-table and per-function grants in tutorlink_db_schema_only.sql; it does not alter tables or
-- functions.
--
-- WHEN: after restoring the final deployment dump. That dump is taken from the local database AFTER migrations 001 and 002
-- were applied there, so it already contains them; neither migration is re-applied on Neon. The verifier checks their effects.
-- OUT OF SCOPE: the database-level TEMPORARY privilege. It is revoked from PUBLIC by the database owner as a separate
-- operation (NEON_MIGRATION.md, "Revoke TEMPORARY from PUBLIC"). tutorlink_owner does not own the database, so this script
-- cannot do it; the verifier checks the result.
-- REPEATABLE: every statement is a REVOKE/GRANT of a fixed state, so running the script again changes nothing.
-- ATOMIC: the whole script (preconditions, ownership check, REVOKE/GRANT statements and the default-privileges cleanup) runs in
-- ONE transaction. Any error aborts it and PostgreSQL rolls everything back, so a failure never leaves a partly applied ACL.
-- ON_ERROR_STOP (set at the top of this script) makes psql stop at the first error instead of continuing inside the aborted
-- transaction; the runbook also passes --set ON_ERROR_STOP=1. Do not run it with psql --single-transaction (it already
-- contains BEGIN/COMMIT).
--
-- DELIBERATE DIFFERENCE FROM THE LOCAL SCHEMA DUMP: tutorlink_db_schema_only.sql ends with an ALTER DEFAULT PRIVILEGES that
-- grants SELECT, INSERT, UPDATE and DELETE on every FUTURE table to tutorlink_backend. This script does NOT recreate it.
-- A blanket default would silently give the application full DML on any table or view a later migration adds, including
-- append-only history tables (enquiry_responses, review_moderation_records) and restricted tables (tutor_offerings), which
-- are intentionally granted fewer privileges below. On Neon every new table needs an explicit GRANT in the migration that
-- creates it (see "Future migrations: explicit grants" in NEON_MIGRATION.md).

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF current_user <> 'tutorlink_owner' THEN
    RAISE EXCEPTION 'Apply ACLs as tutorlink_owner';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_backend')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_public_reader')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_public_api')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_api') THEN
    RAISE EXCEPTION 'Create tutorlink_backend, tutorlink_public_reader, tutorlink_api, and tutorlink_public_api before applying grants';
  END IF;
  IF NOT pg_has_role('tutorlink_api', 'tutorlink_backend', 'MEMBER') THEN
    RAISE EXCEPTION 'Grant tutorlink_backend to tutorlink_api as the target database administrator first';
  END IF;
  IF NOT pg_has_role('tutorlink_public_api', 'tutorlink_public_reader', 'MEMBER')
     OR pg_has_role('tutorlink_public_api', 'tutorlink_backend', 'MEMBER')
     OR pg_has_role('tutorlink_public_api', 'tutorlink_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'tutorlink_public_api must inherit tutorlink_public_reader only, never backend or owner';
  END IF;
END $$;

-- Schema USAGE cannot be granted here: tutorlink_owner does not own schema public, so GRANT would only warn "no privileges
-- were granted". It is granted by the project owner in NEON_MIGRATION.md section 2 (PUBLIC also has USAGE by default).
-- Fail loudly instead of silently if it is missing.
DO $$
BEGIN
  IF NOT has_schema_privilege('tutorlink_backend', 'public', 'USAGE')
     OR NOT has_schema_privilege('tutorlink_public_reader', 'public', 'USAGE')
     OR NOT has_schema_privilege('tutorlink_public_api', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'tutorlink_backend and tutorlink_public_reader need USAGE on schema public (see NEON_MIGRATION.md section 2)';
  END IF;
END $$;

-- Ownership precondition for the objects THIS SCRIPT GRANTS ON, and nothing else. The grants below are issued by
-- tutorlink_owner, which may only change the ACL of objects it owns; for any other object a GRANT or REVOKE would fail or only
-- warn, leaving a mixed ACL. The restore (--no-owner --role=tutorlink_owner) should make tutorlink_owner the owner of every
-- application object; stop here if it did not, or if an expected object is missing.
-- CHECKED  : the 38 tables/views and the 19 restricted functions named in the grants below (exists, owned by tutorlink_owner).
-- NOT CHECKED HERE (this script never changes their ACL): the 35 trigger/helper functions, the 24 identity sequences, the
--   range types, indexes and constraints, extension-managed objects (btree_gist), and any platform-owned or other object in
--   public. The read-only verifier checks ownership of every relation, sequence and explicit function in public (extension
--   members and the five PostgreSQL-generated range constructors are handled separately) and of the two range types.
DO $$
DECLARE
  v_rels text[] := ARRAY[
    'auth_rate_limit_events', 'email_action_tokens', 'user_sessions', 'confirmed_tuition_interactions', 'education_boards', 'enquiries', 'enquiry_cancellation_requests',
    'enquiry_responses', 'enquiry_subjects', 'grades', 'languages', 'localities', 'parent_profiles',
    'profile_moderation_records', 'public_tutor_fee_options', 'public_tutor_offerings', 'public_tutor_reviews',
    'public_tutor_search', 'review_moderation_records', 'reviews', 'student_profiles', 'student_required_subjects',
    'subject_levels', 'subjects', 'tuition_interactions', 'tutor_availability', 'tutor_fee_options', 'tutor_offerings',
    'disputes', 'dispute_responses', 'dispute_evidence', 'dispute_appeals', 'dispute_decisions',
    'tutor_profiles', 'tutor_service_areas', 'tutor_teaching_languages', 'users', 'verification_records'];
  v_fns  text[] := ARRAY[
    'public.add_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.assert_admin_user(bigint)',
    'public.get_enquiry_thread(bigint,bigint)',
    'public.fn_enquiry_parties(bigint)',
    'public.get_public_tutor_profile(bigint)',
    'public.get_reference_data()',
    'public.get_tutor_dashboard(bigint)',
    'public.get_tutor_offering_rows(bigint)',
    'public.get_tutor_profile_for_edit(bigint)',
    'public.list_admin_pending_verifications(bigint,integer,integer)',
    'public.list_admin_reviews(bigint,text,integer,integer)',
    'public.list_admin_tutor_queue(bigint,text,integer,integer)',
    'public.list_my_enquiries(bigint,text,integer,integer)',
    'public.list_parent_students(bigint)',
    'public.list_subjects_for_level(text)',
    'public.parent_id_of_user(bigint)',
    'public.remove_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)',
    'public.tutor_id_of_user(bigint)',
    'public.fn_dispute_validate()',
    'public.fn_dispute_response_guard()',
    'public.fn_dispute_appeal_guard()',
    'public.fn_dispute_decision_guard()',
    'public.fn_dispute_immutable()',
    'public.fn_dispute_decision_apply()',
    'public.fn_dispute_sync_interaction()'];
  v_name text;
  v_oid  oid;
  v_own  name;
  v_bad  text[] := ARRAY[]::text[];
BEGIN
  FOREACH v_name IN ARRAY v_rels LOOP
    v_oid := to_regclass(format('public.%I', v_name))::oid;
    IF v_oid IS NULL THEN
      v_bad := v_bad || format('relation public.%s is missing', v_name);
    ELSE
      SELECT pg_get_userbyid(c.relowner) INTO v_own FROM pg_class c WHERE c.oid = v_oid;
      IF v_own <> 'tutorlink_owner' THEN
        v_bad := v_bad || format('relation public.%s is owned by %s', v_name, v_own);
      END IF;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY v_fns LOOP
    v_oid := to_regprocedure(v_name)::oid;
    IF v_oid IS NULL THEN
      v_bad := v_bad || format('function %s is missing', v_name);
    ELSE
      SELECT pg_get_userbyid(p.proowner) INTO v_own FROM pg_proc p WHERE p.oid = v_oid;
      IF v_own <> 'tutorlink_owner' THEN
        v_bad := v_bad || format('function %s is owned by %s', v_name, v_own);
      END IF;
    END IF;
  END LOOP;
  IF cardinality(v_bad) > 0 THEN
    RAISE EXCEPTION 'Ownership precondition failed (restore with --role=tutorlink_owner and --no-owner): %',
      array_to_string(v_bad, '; ');
  END IF;
END $$;

-- The 19 API-facing functions: PUBLIC EXECUTE revoked, explicit grants. The four that tutorlink_public_reader may also execute
-- are get_public_tutor_profile, get_reference_data, list_subjects_for_level and search_tutors.
REVOKE ALL ON FUNCTION public.add_tutor_offerings(bigint, bigint, bigint, bigint, bigint[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_tutor_offerings(bigint, bigint, bigint, bigint, bigint[]) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.assert_admin_user(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.assert_admin_user(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.get_enquiry_thread(bigint, bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_enquiry_thread(bigint, bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.fn_enquiry_parties(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_enquiry_parties(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.get_public_tutor_profile(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_public_tutor_profile(bigint) TO tutorlink_backend, tutorlink_public_reader;
REVOKE ALL ON FUNCTION public.get_reference_data() FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_reference_data() TO tutorlink_backend, tutorlink_public_reader;
REVOKE ALL ON FUNCTION public.get_tutor_dashboard(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_tutor_dashboard(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.get_tutor_offering_rows(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_tutor_offering_rows(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.get_tutor_profile_for_edit(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_tutor_profile_for_edit(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.list_admin_pending_verifications(bigint, integer, integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_admin_pending_verifications(bigint, integer, integer) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.list_admin_reviews(bigint, text, integer, integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_admin_reviews(bigint, text, integer, integer) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.list_admin_tutor_queue(bigint, text, integer, integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_admin_tutor_queue(bigint, text, integer, integer) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.list_my_enquiries(bigint, text, integer, integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_my_enquiries(bigint, text, integer, integer) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.list_parent_students(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_parent_students(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.list_subjects_for_level(text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_subjects_for_level(text) TO tutorlink_backend, tutorlink_public_reader;
REVOKE ALL ON FUNCTION public.parent_id_of_user(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.parent_id_of_user(bigint) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.remove_tutor_offerings(bigint, bigint, bigint, bigint, bigint[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_tutor_offerings(bigint, bigint, bigint, bigint, bigint[]) TO tutorlink_backend;
REVOKE ALL ON FUNCTION public.search_tutors(text, bigint, bigint, bigint, bigint, bigint, numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.search_tutors(text, bigint, bigint, bigint, bigint, bigint, numeric)
  TO tutorlink_backend, tutorlink_public_reader;
REVOKE ALL ON FUNCTION public.tutor_id_of_user(bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tutor_id_of_user(bigint) TO tutorlink_backend;

GRANT SELECT, INSERT, UPDATE ON TABLE public.tuition_interactions TO tutorlink_backend;
REVOKE DELETE ON TABLE public.tuition_interactions FROM tutorlink_backend, tutorlink_api;
REVOKE ALL ON TABLE public.disputes, public.dispute_responses, public.dispute_evidence, public.dispute_appeals, public.dispute_decisions FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.disputes TO tutorlink_backend;
GRANT SELECT, INSERT ON TABLE public.dispute_responses, public.dispute_evidence, public.dispute_appeals, public.dispute_decisions TO tutorlink_backend;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.dispute_responses, public.dispute_evidence, public.dispute_appeals, public.dispute_decisions FROM tutorlink_backend, tutorlink_api;
GRANT USAGE, SELECT ON SEQUENCE public.disputes_dispute_id_seq, public.dispute_responses_dispute_response_id_seq,
  public.dispute_evidence_dispute_evidence_id_seq, public.dispute_appeals_dispute_appeal_id_seq,
  public.dispute_decisions_dispute_decision_id_seq TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE ON TABLE public.auth_rate_limit_events TO tutorlink_backend;
REVOKE ALL ON TABLE public.email_action_tokens, public.user_sessions FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.email_action_tokens, public.user_sessions TO tutorlink_backend;
GRANT UPDATE (email_verified_at) ON TABLE public.users TO tutorlink_backend;
GRANT SELECT ON TABLE public.confirmed_tuition_interactions TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.education_boards TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.enquiries TO tutorlink_backend;
GRANT SELECT, INSERT, UPDATE ON TABLE public.enquiry_cancellation_requests TO tutorlink_backend;
GRANT SELECT, INSERT ON TABLE public.enquiry_responses TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.enquiry_subjects TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.grades TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.languages TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.localities TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.parent_profiles TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.profile_moderation_records TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.reviews TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.tutor_profiles TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.users TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_search TO tutorlink_backend, tutorlink_public_reader;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.subjects TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.tutor_fee_options TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_fee_options TO tutorlink_backend, tutorlink_public_reader;
GRANT SELECT ON TABLE public.tutor_offerings TO tutorlink_backend;
GRANT SELECT ON TABLE public.public_tutor_offerings TO tutorlink_backend, tutorlink_public_reader;
GRANT SELECT ON TABLE public.public_tutor_reviews TO tutorlink_backend, tutorlink_public_reader;
GRANT SELECT, INSERT ON TABLE public.review_moderation_records TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.student_profiles TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.student_required_subjects TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.subject_levels TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.tutor_availability TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.tutor_service_areas TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.tutor_teaching_languages TO tutorlink_backend;
GRANT SELECT, INSERT, DELETE, UPDATE ON TABLE public.verification_records TO tutorlink_backend;

-- No ALTER DEFAULT PRIVILEGES ... GRANT ... ON TABLES here (see the header). Explicit grants only.
-- Idempotent cleanup: if an earlier revision of this script, or a manual step, created the broad default for
-- tutorlink_owner, remove it. This changes only the DEFAULT for objects created in the future; it does not alter the ACL of
-- any existing table, view, sequence or function, so every grant above is preserved. It is a no-op when no default exists.
ALTER DEFAULT PRIVILEGES FOR ROLE tutorlink_owner IN SCHEMA public REVOKE ALL ON TABLES FROM tutorlink_backend;

COMMIT;

-- Template for a future migration that adds public.<new_table> (run as tutorlink_owner, in the same migration file):
--   GRANT SELECT, INSERT ON TABLE public.<new_table> TO tutorlink_backend;   -- grant only what the API needs; omit UPDATE/DELETE
--                                                                            -- for append-only tables
--   GRANT SELECT ON TABLE public.<new_public_view> TO tutorlink_backend, tutorlink_public_reader;   -- public views only
--   REVOKE ALL ON FUNCTION public.<new_function>(<arg types>) FROM PUBLIC;
--   GRANT EXECUTE ON FUNCTION public.<new_function>(<arg types>) TO tutorlink_backend;
-- and update database/tests/neon_post_restore_verification.sql so its expected objects and ACL matrix include the new object.
