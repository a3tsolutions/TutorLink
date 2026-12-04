-- Read-only post-restore verification for the TutorLink Neon target database.
--
-- WHAT THIS IS: a plain psql script. Every section prints "PASS: <label>" or aborts with "FAIL [<section>]: ..." followed by
-- every problem found in that section. It checks structure, ownership and privileges only; it does not exercise the API.
-- WHEN IT RUNS (NEON_MIGRATION.md section 4): after the final deployment dump has been restored (that dump is taken from the
-- local database after migrations 001, 002 and 004 were applied there, so they are already in it and are NOT re-applied on Neon),
-- after database/neon_roles_and_grants.sql has been applied, and after the database owner has revoked TEMPORARY from PUBLIC
-- (section 10 checks it). It runs BEFORE the backend is pointed at the pooled URL and before any application smoke test.
-- HOW IT MUST BE RUN (NOT run yet):
--   * Against the Neon rehearsal branch (or, later, the approved production database) through the DIRECT endpoint.
--   * As tutorlink_owner, so that sequence state and every table are readable:
--       psql --set ON_ERROR_STOP=1 --dbname=$env:NEON_DIRECT_URL --command="SET ROLE tutorlink_owner" `
--            --file=database/tests/neon_post_restore_verification.sql
--   * Never from a pooled connection and never with a URL or password typed into this file or the terminal transcript.
--
-- READ-ONLY GUARANTEE: the script runs inside BEGIN READ ONLY, uses only SELECT and catalog functions, creates no temporary
-- objects, and ends with ROLLBACK. PostgreSQL itself rejects any write attempted inside the transaction.
--
-- CONTRACT: the expected objects, triggers, identity columns and ACL matrix below mirror tutorlink_db_schema_only.sql (which
-- predates migrations 001, 002 and 004; where it differs, the migrations win), migrations 001, 002 and 004 as applied to the local
-- database, and neon_roles_and_grants.sql. The expected fn_require_admin() body (section 4) must stay identical to the
-- function body in migration 001, and the three admin-authorization trigger definitions (section 5) to the schema.
-- A future migration that adds or removes a table, view, function, trigger,
-- identity column or privilege MUST update this file in the same change, otherwise this script reports the difference.
-- Extension-owned objects (btree_gist) are ignored when looking for unexpected objects.
--
-- NOT COVERED (manual steps in NEON_MIGRATION.md): source versus target row counts, the tutorlink_api password and Neon
-- compute/pooler settings. A password cannot be read by a non-superuser and must never be printed. The BEHAVIOUR of
-- fn_require_admin() is not executed here (that needs writes): the read-only check is that its body equals migration 001's;
-- behaviour is covered by database/tests/001_admin_authorization_active_status_test.sql on a disposable database only.
-- SEPARATION OF DUTIES: this script only READS the TEMPORARY privilege (section 10). Applying the REVOKE needs the database
-- owner (or a member of the owner role); tutorlink_owner is not assumed to be one. See NEON_MIGRATION.md.
--
-- ACL legend used below: S = SELECT, I = INSERT, U = UPDATE, D = DELETE, T = TRUNCATE, R = REFERENCES, G = TRIGGER.

\set ON_ERROR_STOP on

BEGIN READ ONLY;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = pg_catalog, public;

-- ---------------------------------------------------------------------------------------------- 1. roles
DO $verify$
DECLARE
  v_fail text[] := ARRAY[]::text[];
  v_db   text := current_database();
  v_role text;
  r      record;
BEGIN
  IF current_user <> 'tutorlink_owner' THEN
    RAISE EXCEPTION 'FAIL [preflight]: run as tutorlink_owner (SET ROLE tutorlink_owner); current_user is %', current_user;
  END IF;
  IF current_setting('transaction_read_only') <> 'on' THEN
    RAISE EXCEPTION 'FAIL [preflight]: this script must run inside its own READ ONLY transaction';
  END IF;
  RAISE NOTICE 'Verifying database "%" on PostgreSQL % as %', v_db, current_setting('server_version'), current_user;

  -- Neither login may carry an elevated attribute; the two permission groups remain NOLOGIN.
  FOREACH v_role IN ARRAY ARRAY['tutorlink_owner', 'tutorlink_backend', 'tutorlink_public_reader', 'tutorlink_api', 'tutorlink_public_api'] LOOP
    SELECT * INTO r FROM pg_roles WHERE rolname = v_role;
    IF NOT FOUND THEN
      v_fail := v_fail || format('role %s does not exist', v_role);
      CONTINUE;
    END IF;
    IF r.rolsuper       THEN v_fail := v_fail || format('%s must be NOSUPERUSER', v_role); END IF;
    IF r.rolcreatedb    THEN v_fail := v_fail || format('%s must be NOCREATEDB', v_role); END IF;
    IF r.rolcreaterole  THEN v_fail := v_fail || format('%s must be NOCREATEROLE', v_role); END IF;
    IF r.rolreplication THEN v_fail := v_fail || format('%s must be NOREPLICATION', v_role); END IF;
    IF r.rolbypassrls   THEN v_fail := v_fail || format('%s must be NOBYPASSRLS', v_role); END IF;
    IF v_role IN ('tutorlink_api','tutorlink_public_api') THEN
      IF NOT r.rolcanlogin THEN v_fail := v_fail || format('%s must be LOGIN',v_role); END IF;
      IF NOT r.rolinherit  THEN v_fail := v_fail || format('%s must be INHERIT',v_role); END IF;
    ELSIF r.rolcanlogin THEN
      v_fail := v_fail || format('%s must be NOLOGIN', v_role);
    END IF;
  END LOOP;

  -- Direct memberships: tutorlink_api belongs to tutorlink_backend and nothing else; no other role belongs to any role.
  -- Because tutorlink_backend belongs to no role, the full membership closure of tutorlink_api is exactly {tutorlink_backend}
  -- (so it cannot be a member of tutorlink_owner, tutorlink_public_reader, neon_superuser or any pg_* predefined role).
  FOR r IN
    SELECT m.rolname::text AS member_name, array_agg(g.rolname::text ORDER BY g.rolname::text) AS granted
      FROM pg_roles m
      JOIN pg_auth_members am ON am.member = m.oid
      JOIN pg_roles g ON g.oid = am.roleid
     WHERE m.rolname IN ('tutorlink_owner', 'tutorlink_backend', 'tutorlink_public_reader', 'tutorlink_api', 'tutorlink_public_api')
     GROUP BY m.rolname
  LOOP
    IF r.member_name = 'tutorlink_api' THEN
      IF r.granted <> ARRAY['tutorlink_backend']::text[] THEN
        v_fail := v_fail || format('tutorlink_api must be a direct member of tutorlink_backend only (member of: %s)',
                                   array_to_string(r.granted, ', '));
      END IF;
    ELSIF r.member_name = 'tutorlink_public_api' THEN
      IF r.granted <> ARRAY['tutorlink_public_reader']::text[] THEN
        v_fail := v_fail || format('tutorlink_public_api must inherit tutorlink_public_reader only (member of: %s)',array_to_string(r.granted, ', '));
      END IF;
    ELSE
      v_fail := v_fail || format('%s must not be a member of any role (member of: %s)',
                                 r.member_name, array_to_string(r.granted, ', '));
    END IF;
  END LOOP;
  IF to_regrole('tutorlink_api') IS NOT NULL AND to_regrole('tutorlink_backend') IS NOT NULL
     AND NOT pg_has_role('tutorlink_api', 'tutorlink_backend', 'MEMBER') THEN
    v_fail := v_fail || 'tutorlink_api is not a member of tutorlink_backend';
  END IF;
  IF to_regrole('tutorlink_public_api') IS NOT NULL AND to_regrole('tutorlink_public_reader') IS NOT NULL
     AND NOT pg_has_role('tutorlink_public_api','tutorlink_public_reader','MEMBER') THEN
    v_fail := v_fail || 'tutorlink_public_api is not a member of tutorlink_public_reader';
  END IF;

  -- Database and schema reach of the application roles: connect and use, never create.
  FOREACH v_role IN ARRAY ARRAY['tutorlink_backend', 'tutorlink_public_reader', 'tutorlink_api', 'tutorlink_public_api'] LOOP
    IF to_regrole(v_role) IS NULL THEN CONTINUE; END IF;
    IF has_database_privilege(v_role::name, v_db::name, 'CREATE') THEN
      v_fail := v_fail || format('%s must not have CREATE on database %s', v_role, v_db);
    END IF;
    IF has_schema_privilege(v_role::name, 'public', 'CREATE') THEN
      v_fail := v_fail || format('%s must not have CREATE on schema public', v_role);
    END IF;
    IF NOT has_schema_privilege(v_role::name, 'public', 'USAGE') THEN
      v_fail := v_fail || format('%s needs USAGE on schema public', v_role);
    END IF;
  END LOOP;
  IF to_regrole('tutorlink_api') IS NOT NULL AND NOT has_database_privilege('tutorlink_api'::name, v_db::name, 'CONNECT') THEN
    v_fail := v_fail || format('tutorlink_api needs CONNECT on database %s', v_db);
  END IF;
  IF to_regrole('tutorlink_public_api') IS NOT NULL AND NOT has_database_privilege('tutorlink_public_api'::name, v_db::name, 'CONNECT') THEN
    v_fail := v_fail || format('tutorlink_public_api needs CONNECT on database %s', v_db);
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [roles]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: roles, attributes, isolated API memberships and least privilege';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 2. extension and types
DO $verify$
DECLARE
  v_fail text[] := ARRAY[]::text[];
  v_ext  record;
  v_rel  regclass;
BEGIN
  SELECT e.extversion, n.nspname::text AS schema_name INTO v_ext
    FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
   WHERE e.extname = 'btree_gist';
  IF NOT FOUND THEN
    v_fail := v_fail || 'extension btree_gist is not installed';
  ELSIF v_ext.schema_name <> 'public' THEN
    v_fail := v_fail || format('extension btree_gist is installed in schema %s, expected public', v_ext.schema_name);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'btree_gist') THEN
    v_fail := v_fail || 'extension btree_gist is not available on this server';
  END IF;

  IF to_regtype('public.timerange') IS NULL THEN
    v_fail := v_fail || 'range type public.timerange is missing';
  END IF;
  IF to_regtype('public.timemultirange') IS NULL THEN
    v_fail := v_fail || 'multirange type public.timemultirange is missing';
  END IF;

  v_rel := to_regclass('public.tutor_availability');
  IF v_rel IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conrelid = v_rel AND conname = 'ex_availability_no_overlap' AND contype = 'x') THEN
    v_fail := v_fail || 'exclusion constraint ex_availability_no_overlap is missing on public.tutor_availability';
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [extension]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: btree_gist installed and available, timerange types and exclusion constraint present';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 3. tables and views
DO $verify$
DECLARE
  v_fail   text[] := ARRAY[]::text[];
  v_tables text[] := ARRAY[
    'auth_rate_limit_events', 'email_action_tokens', 'user_sessions', 'education_boards', 'enquiries', 'enquiry_cancellation_requests', 'enquiry_responses', 'enquiry_subjects',
    'grades', 'languages', 'localities', 'parent_profiles', 'profile_moderation_records',
    'review_moderation_records', 'reviews', 'student_profiles', 'student_required_subjects', 'subject_levels',
    'subjects', 'tuition_interactions', 'tutor_availability', 'tutor_fee_options', 'tutor_offerings',
    'disputes', 'dispute_responses', 'dispute_evidence', 'dispute_appeals', 'dispute_decisions',
    'tutor_profiles', 'tutor_service_areas', 'tutor_teaching_languages', 'users', 'verification_records'];
  v_views  text[] := ARRAY[
    'confirmed_tuition_interactions', 'public_tutor_fee_options', 'public_tutor_offerings', 'public_tutor_reviews',
    'public_tutor_search'];
  v_list   text[];
BEGIN
  SELECT array_agg(u.t ORDER BY u.t) INTO v_list FROM unnest(v_tables) AS u(t)
   WHERE NOT EXISTS (SELECT 1 FROM pg_class c
                      WHERE c.relnamespace = 'public'::regnamespace AND c.relname = u.t AND c.relkind = 'r');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('missing tables (%s): %s', cardinality(v_list), array_to_string(v_list, ', '));
  END IF;

  SELECT array_agg(u.t ORDER BY u.t) INTO v_list FROM unnest(v_views) AS u(t)
   WHERE NOT EXISTS (SELECT 1 FROM pg_class c
                      WHERE c.relnamespace = 'public'::regnamespace AND c.relname = u.t AND c.relkind = 'v');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('missing views (%s): %s', cardinality(v_list), array_to_string(v_list, ', '));
  END IF;

  SELECT array_agg(c.relname::text ORDER BY c.relname::text) INTO v_list
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace
     AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
     AND c.relname::text <> ALL (v_tables || v_views)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('unexpected relations in schema public (update this script if intentional): %s',
                               array_to_string(v_list, ', '));
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [tables and views]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: 33 tables and 5 views present, none unexpected';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 4. functions
DO $verify$
DECLARE
  v_fail       text[] := ARRAY[]::text[];
  -- The 19 API-facing functions: PUBLIC EXECUTE revoked, explicit grants in neon_roles_and_grants.sql.
  v_restricted text[] := ARRAY[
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
    'public.tutor_id_of_user(bigint)'];
  -- Existing and new trigger/helper functions. Dispute helper ACLs are separately verified as private below.
  v_helpers    text[] := ARRAY[
    'public.fn_block_role_change()', 'public.fn_cancel_request_apply()', 'public.fn_cancel_request_guard()',
    'public.fn_check_profile_role()', 'public.fn_check_time_zone()',
    'public.fn_distance_km(numeric,numeric,numeric,numeric)', 'public.fn_enquiry_cancel_guard()',
    'public.fn_enquiry_guard()', 'public.fn_enquiry_response_check()',
    'public.fn_enquiry_subject_check()', 'public.fn_fee_option_check()', 'public.fn_interaction_guard()',
    'public.fn_keep_published_language()', 'public.fn_offering_delete_guard()', 'public.fn_offering_level_check()',
    'public.fn_offering_review_delete()', 'public.fn_offering_review_insert()', 'public.fn_profile_moderation_sync()',
    'public.fn_profile_status_audit()', 'public.fn_protect_history()', 'public.fn_require_admin()',
    'public.fn_review_guard()', 'public.fn_review_moderation_sync()', 'public.fn_set_updated_at()',
    'public.fn_sync_enquiry_status()', 'public.fn_tutor_mode_fee_guard()', 'public.fn_tutor_profile_guard()',
    'public.fn_verification_guard()', 'public.fn_dispute_validate()', 'public.fn_dispute_response_guard()',
    'public.fn_dispute_appeal_guard()', 'public.fn_dispute_decision_guard()', 'public.fn_dispute_immutable()',
    'public.fn_dispute_decision_apply()', 'public.fn_dispute_sync_interaction()'];
  -- PostgreSQL creates these five constructor functions automatically for the two public range types. They exist in
  -- pg_proc after the type restore but are not separate FUNCTION entries in pg_dump's TOC. Keep them explicit here so
  -- the unexpected-function check remains strict without rejecting valid range support objects.
  v_range_fns  text[] := ARRAY[
    'public.timerange(time without time zone,time without time zone)',
    'public.timerange(time without time zone,time without time zone,text)',
    'public.timemultirange()',
    'public.timemultirange(public.timerange)',
    'public.timemultirange(public.timerange[])'];
  -- Exactly these seven are SECURITY DEFINER (migration 002), each with search_path = pg_catalog, public, pg_temp.
  v_secdef     text[] := ARRAY[
    'public.add_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.get_public_tutor_profile(bigint)',
    'public.get_reference_data()',
    'public.get_tutor_offering_rows(bigint)',
    'public.list_subjects_for_level(text)',
    'public.remove_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)'];
  v_all        text[];
  v_oids       oid[] := ARRAY[]::oid[];
  v_sd_oids    oid[] := ARRAY[]::oid[];
  v_n          integer;
  v_sig        text;
  v_oid        oid;
  v_list       text[];
  v_src        text;
  v_expected   text;
  v_frag       text;
  v_missing    text[];
  r            record;
BEGIN
  v_all := v_restricted || v_helpers || v_range_fns;
  FOREACH v_sig IN ARRAY v_all LOOP
    v_oid := to_regprocedure(v_sig)::oid;
    IF v_oid IS NULL THEN
      v_fail := v_fail || format('missing function %s', v_sig);
      CONTINUE;
    END IF;
    v_oids := v_oids || v_oid;
    SELECT p.prosecdef, p.proconfig INTO r FROM pg_proc p WHERE p.oid = v_oid;
    IF r.prosecdef IS DISTINCT FROM (v_sig = ANY (v_secdef)) THEN
      v_fail := v_fail || format('%s: SECURITY DEFINER is %s, expected %s', v_sig, r.prosecdef::text, (v_sig = ANY (v_secdef))::text);
    END IF;
    IF v_sig = ANY (v_secdef) THEN v_sd_oids := v_sd_oids || v_oid; END IF;
    IF r.prosecdef THEN
      -- pg_proc.proconfig is a text[] of 'name=value' entries; PostgreSQL stores SET search_path = a, b, c as
      -- 'search_path=a, b, c' (an item may be double-quoted), so quotes and whitespace are removed before comparing. The
      -- function must carry exactly this one setting, in this order (pg_temp last keeps temporary objects from shadowing).
      IF cardinality(coalesce(r.proconfig, ARRAY[]::text[])) <> 1
         OR regexp_replace(replace(coalesce(r.proconfig[1], ''), '"', ''), '\s+', '', 'g')
            IS DISTINCT FROM 'search_path=pg_catalog,public,pg_temp' THEN
        v_fail := v_fail || format('%s: SECURITY DEFINER function must have exactly one setting, search_path = pg_catalog, public, pg_temp (actual: %s)',
                                   v_sig, coalesce(r.proconfig::text, '<none>'));
      END IF;
    END IF;
  END LOOP;

  SELECT array_agg(p.oid::regprocedure::text ORDER BY p.oid::regprocedure::text) INTO v_list
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.oid <> ALL (v_oids)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('unexpected functions in schema public (update this script if intentional): %s',
                               array_to_string(v_list, ', '));
  END IF;

  -- Any SECURITY DEFINER function other than the seven is a failure: in schema public, or in any other schema when one of the
  -- four application roles owns it. Platform-owned (for example Neon) and extension-owned SECURITY DEFINER objects are not
  -- asserted; their number is printed so an operator can review them.
  SELECT array_agg(p.oid::regprocedure::text ORDER BY p.oid::regprocedure::text) INTO v_list
    FROM pg_proc p
   WHERE p.prosecdef
     AND p.oid <> ALL (v_sd_oids)
     AND p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
     AND (p.pronamespace = 'public'::regnamespace
          OR pg_get_userbyid(p.proowner)::text IN ('tutorlink_owner', 'tutorlink_backend', 'tutorlink_public_reader', 'tutorlink_api'))
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('unexpected SECURITY DEFINER functions (only the seven listed in v_secdef are allowed): %s',
                               array_to_string(v_list, ', '));
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_proc p
   WHERE p.prosecdef
     AND p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace, 'public'::regnamespace)
     AND pg_get_userbyid(p.proowner)::text NOT IN ('tutorlink_owner', 'tutorlink_backend', 'tutorlink_public_reader', 'tutorlink_api')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  RAISE NOTICE 'Info: % SECURITY DEFINER function(s) outside schema public are owned by the platform and were not asserted', v_n;

  -- Migration 007 serializes the active-admin check with account-status updates. Checking for the words is not enough (a comment
  -- or unused lock would satisfy it), so this compares the whole body with the body that migration 007 installs, after
  -- removing -- comments and collapsing whitespace. The expected text below must be kept identical to the function body in
  -- database/migrations/007_admin_moderation_lock.sql; the rollback body, or any other edit, fails this check.
  -- Together that body: requires the id to exist in public.users with role 'admin' AND account_status 'active' (an absent,
  -- non-admin or non-active user raises check_violation) and refuses a NULL id except for a pending verification record.
  v_oid := to_regprocedure('public.fn_require_admin()')::oid;
  IF v_oid IS NOT NULL THEN
    SELECT p.prosrc, p.prosecdef, p.prorettype::regtype::text AS rettype, l.lanname::text AS lang
      INTO r
      FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid = v_oid;
    IF r.lang <> 'plpgsql' OR r.rettype <> 'trigger' OR r.prosecdef THEN
      v_fail := v_fail || format('fn_require_admin() must be a SECURITY INVOKER plpgsql trigger function (language %s, returns %s, security definer %s)',
                                 r.lang, r.rettype, r.prosecdef::text);
    END IF;

    v_src := btrim(regexp_replace(regexp_replace(r.prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'));
    v_expected := btrim(regexp_replace(regexp_replace($fn_body$
DECLARE
  v_id     BIGINT;
  v_role   VARCHAR(20);
  v_status VARCHAR(20);
BEGIN
  v_id := (to_jsonb(NEW) ->> TG_ARGV[0])::bigint;

  IF v_id IS NULL THEN
    IF TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'verification_records'
       AND (to_jsonb(NEW) ->> 'status') = 'pending' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An active admin is required for this operation'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT role, account_status INTO v_role, v_status
    FROM public.users WHERE user_id = v_id FOR UPDATE;

  IF v_role IS DISTINCT FROM 'admin' OR v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'User % is not an active admin', v_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END
$fn_body$, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'));

    IF v_src IS DISTINCT FROM v_expected THEN
      -- Name the key rules that are missing so the failure says what is wrong, not only that the body differs.
      v_missing := ARRAY[]::text[];
      FOREACH v_frag IN ARRAY ARRAY[
          'select role, account_status into v_role, v_status from public.users where user_id = v_id',
          'v_role is distinct from ''admin''',
          'v_status is distinct from ''active''',
          'v_role is distinct from ''admin'' or v_status is distinct from ''active''',
          'errcode = ''check_violation''',
          'if v_id is null then'] LOOP
        IF position(v_frag IN lower(v_src)) = 0 THEN
          v_missing := v_missing || v_frag;
        END IF;
      END LOOP;
      IF cardinality(v_missing) > 0 THEN
        v_fail := v_fail || format('fn_require_admin() does not require an ACTIVE admin (migration 001 not applied or rolled back); missing: %s',
                                   array_to_string(v_missing, ' | '));
      ELSE
        v_fail := v_fail || 'fn_require_admin() body differs from the body installed by migration 001 (compared without comments and extra whitespace)';
      END IF;
    END IF;
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [functions]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: 59 catalog functions present (19 restricted, 35 helper and 5 range-generated), exactly 7 SECURITY DEFINER with search_path = pg_catalog, public, pg_temp, no other SECURITY DEFINER function, fn_require_admin() body matches migration 001';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 5. triggers
DO $verify$
DECLARE
  v_fail     text[] := ARRAY[]::text[];
  -- table|trigger|function, user-defined (non-internal) triggers only; foreign-key triggers are internal and ignored.
  v_expected text[] := ARRAY[
    'enquiry_cancellation_requests|trg_cancel_request_apply|fn_cancel_request_apply',
    'enquiry_cancellation_requests|trg_cancel_request_guard|fn_cancel_request_guard',
    'enquiries|trg_enquiries_cancel_guard|fn_enquiry_cancel_guard',
    'enquiries|trg_enquiries_guard|fn_enquiry_guard',
    'enquiries|trg_enquiries_updated_at|fn_set_updated_at',
    'enquiry_responses|trg_enquiry_responses_check|fn_enquiry_response_check',
    'enquiry_responses|trg_enquiry_responses_history|fn_protect_history',
    'enquiry_responses|trg_enquiry_responses_sync|fn_sync_enquiry_status',
    'enquiry_subjects|trg_enquiry_subjects_check|fn_enquiry_subject_check',
    'tutor_fee_options|trg_fee_option_check|fn_fee_option_check',
    'tuition_interactions|trg_interaction_guard|fn_interaction_guard',
    'tutor_teaching_languages|trg_keep_published_language|fn_keep_published_language',
    'tutor_offerings|trg_offering_delete_guard|fn_offering_delete_guard',
    'tutor_offerings|trg_offering_level_check|fn_offering_level_check',
    'tutor_offerings|trg_offering_review_delete|fn_offering_review_delete',
    'tutor_offerings|trg_offering_review_insert|fn_offering_review_insert',
    'parent_profiles|trg_parent_profile_role|fn_check_profile_role',
    'profile_moderation_records|trg_profile_moderation_admin|fn_require_admin',
    'profile_moderation_records|trg_profile_moderation_history|fn_protect_history',
    'profile_moderation_records|trg_profile_moderation_sync|fn_profile_moderation_sync',
    'tutor_profiles|trg_profile_status_audit|fn_profile_status_audit',
    'reviews|trg_review_guard|fn_review_guard',
    'review_moderation_records|trg_review_moderation_admin|fn_require_admin',
    'review_moderation_records|trg_review_moderation_history|fn_protect_history',
    'review_moderation_records|trg_review_moderation_sync|fn_review_moderation_sync',
    'tutor_profiles|trg_tutor_mode_fee_guard|fn_tutor_mode_fee_guard',
    'tutor_profiles|trg_tutor_profile_guard|fn_tutor_profile_guard',
    'tutor_profiles|trg_tutor_profile_role|fn_check_profile_role',
    'tutor_profiles|trg_tutor_time_zone|fn_check_time_zone',
    'users|trg_users_role_change|fn_block_role_change',
    'verification_records|trg_verification_admin|fn_require_admin',
    'verification_records|trg_verification_history|fn_verification_guard',
    'disputes|trg_dispute_validate|fn_dispute_validate',
    'dispute_responses|trg_dispute_response_validate|fn_dispute_validate',
    'dispute_responses|trg_dispute_response_guard|fn_dispute_response_guard',
    'dispute_responses|trg_dispute_response_immutable|fn_dispute_immutable',
    'dispute_evidence|trg_dispute_evidence_validate|fn_dispute_validate',
    'dispute_evidence|trg_dispute_evidence_immutable|fn_dispute_immutable',
    'dispute_appeals|trg_dispute_appeal_validate|fn_dispute_validate',
    'dispute_appeals|trg_dispute_appeal_guard|fn_dispute_appeal_guard',
    'dispute_appeals|trg_dispute_appeal_immutable|fn_dispute_immutable',
    'dispute_decisions|trg_dispute_decision_admin|fn_require_admin',
    'dispute_decisions|trg_dispute_decision_validate|fn_dispute_decision_guard',
    'dispute_decisions|trg_dispute_decision_immutable|fn_dispute_immutable',
    'dispute_decisions|trg_dispute_decision_apply|fn_dispute_decision_apply',
    'disputes|trg_dispute_sync_interaction|fn_dispute_sync_interaction'];
  v_list     text[];
  v_def      text;
  r          record;
BEGIN
  SELECT array_agg(q.x ORDER BY q.x) INTO v_list FROM (
    SELECT unnest(v_expected) AS x
    EXCEPT
    SELECT c.relname::text || '|' || t.tgname::text || '|' || p.proname::text
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
  ) q;
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('missing or mis-wired triggers (table|trigger|function): %s', array_to_string(v_list, ', '));
  END IF;

  SELECT array_agg(q.x ORDER BY q.x) INTO v_list FROM (
    SELECT c.relname::text || '|' || t.tgname::text || '|' || p.proname::text AS x
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    EXCEPT
    SELECT unnest(v_expected)
  ) q;
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('unexpected triggers (update this script if intentional): %s', array_to_string(v_list, ', '));
  END IF;

  SELECT array_agg(c.relname::text || '.' || t.tgname::text ORDER BY c.relname::text, t.tgname::text) INTO v_list
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgenabled <> 'O';
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('triggers that are not enabled (tgenabled must be O): %s', array_to_string(v_list, ', '));
  END IF;

  -- The four admin-authorization triggers must fire BEFORE the row is written, once per row, on the expected events, with no
  -- WHEN clause and the expected column argument. A wrong timing (AFTER), a missing event (INSERT only on verification_records,
  -- or no UPDATE OF reviewed_by_admin_id), a statement-level trigger or a WHEN clause would let an inactive admin through.
  -- pg_get_triggerdef() prints the complete definition from the catalog. The function name is printed schema-qualified only
  -- when public is not on the search_path, so a leading "public." is removed before comparing.
  FOR r IN
    SELECT x.tbl, x.trg, x.def
      FROM (VALUES
        ('profile_moderation_records', 'trg_profile_moderation_admin',
         $def$CREATE TRIGGER trg_profile_moderation_admin BEFORE INSERT ON public.profile_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_require_admin('admin_user_id')$def$),
        ('review_moderation_records', 'trg_review_moderation_admin',
         $def$CREATE TRIGGER trg_review_moderation_admin BEFORE INSERT ON public.review_moderation_records FOR EACH ROW EXECUTE FUNCTION fn_require_admin('admin_user_id')$def$),
        ('verification_records', 'trg_verification_admin',
         $def$CREATE TRIGGER trg_verification_admin BEFORE INSERT OR UPDATE OF reviewed_by_admin_id ON public.verification_records FOR EACH ROW EXECUTE FUNCTION fn_require_admin('reviewed_by_admin_id')$def$),
        ('dispute_decisions', 'trg_dispute_decision_admin',
         $def$CREATE TRIGGER trg_dispute_decision_admin BEFORE INSERT ON public.dispute_decisions FOR EACH ROW EXECUTE FUNCTION fn_require_admin('reviewer_user_id')$def$)
      ) AS x(tbl, trg, def)
  LOOP
    SELECT regexp_replace(pg_get_triggerdef(t.oid), ' EXECUTE (FUNCTION|PROCEDURE) public\.', ' EXECUTE FUNCTION ')
      INTO v_def
      FROM pg_trigger t
     WHERE t.tgrelid = to_regclass(format('public.%I', r.tbl))
       AND t.tgname = r.trg
       AND NOT t.tgisinternal;
    IF NOT FOUND THEN
      CONTINUE;  -- a missing trigger is already reported above
    END IF;
    IF v_def IS DISTINCT FROM r.def THEN
      v_fail := v_fail || format('trigger %s.%s has the wrong timing/events/arguments. Expected: %s  Actual: %s',
                                 r.tbl, r.trg, r.def, v_def);
    END IF;
  END LOOP;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [triggers]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: 46 triggers present, wired to the expected functions and enabled; the 4 admin-authorization triggers are BEFORE, FOR EACH ROW with the expected events';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 5a. one interaction per enquiry (migration 004)
DO $verify$
DECLARE
  v_valid boolean;
BEGIN
  SELECT i.indisunique AND i.indisvalid AND i.indisready AND i.indpred IS NULL
         AND i.indnkeyatts = 1 AND i.indnatts = 1
         AND a.attname = 'enquiry_id'
    INTO v_valid
    FROM pg_index i
    JOIN pg_class ix ON ix.oid = i.indexrelid
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = tbl.relnamespace
    JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord) ON k.ord = 1
    JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = k.attnum
   WHERE n.nspname = 'public'
     AND tbl.relname = 'tuition_interactions'
     AND ix.relname = 'uq_tuition_interactions_one_per_enquiry';
  IF v_valid IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'FAIL [interaction uniqueness]: expected a valid one-column unique index on tuition_interactions(enquiry_id)';
  END IF;
  RAISE NOTICE 'PASS: at most one tuition interaction per enquiry (migration 004)';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 5b. trial schedule/outcome workflow (migration 008)
DO $verify$
DECLARE
  v_missing text[];
  v_index record;
BEGIN
  SELECT array_agg(required.column_name ORDER BY required.column_name) INTO v_missing
    FROM unnest(ARRAY['trial_scheduled_at','trial_schedule_proposed_by_user_id','trial_schedule_actor_user_id',
                      'trial_schedule_confirmed_by_user_id','trial_schedule_confirmed_at','trial_outcome',
                      'trial_outcome_proposed','trial_outcome_proposed_by_user_id','trial_outcome_confirmer_user_id',
                      'trial_outcome_actor_user_id','trial_outcome_confirmed_at']) required(column_name)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.tuition_interactions'::regclass
                      AND a.attname=required.column_name AND NOT a.attisdropped);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL [trial workflow]: missing migration 008 columns: %', array_to_string(v_missing, ', ');
  END IF;
  SELECT i.indisvalid, i.indisready INTO v_index FROM pg_index i
   WHERE i.indexrelid=to_regclass('public.ix_trial_scheduled_pair');
  IF NOT FOUND OR NOT v_index.indisvalid OR NOT v_index.indisready THEN
    RAISE EXCEPTION 'FAIL [trial workflow]: expected valid and ready ix_trial_scheduled_pair';
  END IF;
  IF has_table_privilege('tutorlink_backend','public.tuition_interactions','DELETE') THEN
    RAISE EXCEPTION 'FAIL [trial workflow]: tutorlink_backend can delete historical interaction rows';
  END IF;
  RAISE NOTICE 'PASS: migration 008 trial columns/index exist and tutorlink_backend cannot delete interaction history';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 6. object ownership
DO $verify$
DECLARE
  v_fail       text[] := ARRAY[]::text[];
  v_list       text[];
  v_db_owner   name;
  v_range_fns  oid[] := ARRAY[
    'public.timerange(time without time zone,time without time zone)'::regprocedure::oid,
    'public.timerange(time without time zone,time without time zone,text)'::regprocedure::oid,
    'public.timemultirange()'::regprocedure::oid,
    'public.timemultirange(public.timerange)'::regprocedure::oid,
    'public.timemultirange(public.timerange[])'::regprocedure::oid];
BEGIN
  -- Every application table, view, sequence, explicit function and the two range types must belong to tutorlink_owner.
  -- PostgreSQL creates five range-constructor functions automatically; they belong to the database owner, so validate
  -- those separately rather than treating them as restored application functions.
  SELECT pg_get_userbyid(datdba) INTO v_db_owner FROM pg_database WHERE datname=current_database();
  SELECT array_agg(format('%s %s owned by %s', q.k, q.nm, q.o) ORDER BY q.k, q.nm) INTO v_list FROM (
    SELECT CASE c.relkind WHEN 'S' THEN 'sequence' WHEN 'v' THEN 'view' ELSE 'table' END AS k,
           c.relname::text AS nm, pg_get_userbyid(c.relowner)::text AS o
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
       AND pg_get_userbyid(c.relowner) <> 'tutorlink_owner'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'function', p.oid::regprocedure::text, pg_get_userbyid(p.proowner)::text
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.oid <> ALL (v_range_fns)
       AND pg_get_userbyid(p.proowner) <> 'tutorlink_owner'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'type', t.typname::text, pg_get_userbyid(t.typowner)::text
      FROM pg_type t
     WHERE t.typnamespace = 'public'::regnamespace
       AND t.typname IN ('timerange', 'timemultirange')
       AND pg_get_userbyid(t.typowner) <> 'tutorlink_owner'
  ) q;
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('objects not owned by tutorlink_owner (%s): %s', cardinality(v_list),
                               array_to_string(v_list, '; '));
  END IF;

  SELECT array_agg(format('range constructor function %s owned by %s (expected database owner %s)',
                          p.oid::regprocedure, pg_get_userbyid(p.proowner), v_db_owner)
                    ORDER BY p.oid::regprocedure::text)
    INTO v_list
    FROM pg_proc p
   WHERE p.oid = ANY (v_range_fns)
     AND pg_get_userbyid(p.proowner) <> v_db_owner::text;
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || v_list;
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [ownership]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: application objects and range types are owned by tutorlink_owner; generated range constructors by database owner';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 7. table and view privileges
DO $verify$
DECLARE
  v_fail         text[] := ARRAY[]::text[];
  -- Effective privileges expected for tutorlink_backend (and therefore for tutorlink_api, which only inherits them).
  -- Mirrors the GRANT TABLE section of neon_roles_and_grants.sql. enquiry_responses and review_moderation_records are
  -- append-only (SI), enquiry_cancellation_requests has no DELETE (SIU), tutor_offerings is read-only (S; writes go through
  -- the SECURITY DEFINER functions) and views are S.
  v_matrix       text[] := ARRAY[
    'auth_rate_limit_events:SID', 'email_action_tokens:SIUD', 'user_sessions:SIUD', 'tuition_interactions:SIU', 'confirmed_tuition_interactions:S', 'education_boards:SIUD', 'enquiries:SIUD',
    'disputes:SIU', 'dispute_responses:SI', 'dispute_evidence:SI', 'dispute_appeals:SI', 'dispute_decisions:SI',
    'enquiry_cancellation_requests:SIU', 'enquiry_responses:SI', 'enquiry_subjects:SIUD', 'grades:SIUD',
    'languages:SIUD', 'localities:SIUD', 'parent_profiles:SIUD', 'profile_moderation_records:SIUD', 'reviews:SIUD',
    'tutor_profiles:SIUD', 'users:SIUD', 'public_tutor_search:S', 'subjects:SIUD', 'tutor_fee_options:SIUD',
    'public_tutor_fee_options:S', 'tutor_offerings:S', 'public_tutor_offerings:S', 'public_tutor_reviews:S',
    'review_moderation_records:SI', 'student_profiles:SIUD', 'student_required_subjects:SIUD', 'subject_levels:SIUD',
    'tutor_availability:SIUD', 'tutor_service_areas:SIUD', 'tutor_teaching_languages:SIUD', 'verification_records:SIUD'];
  -- tutorlink_public_reader: SELECT on exactly these four views, nothing on any other table or view.
  v_reader_views text[] := ARRAY[
    'public_tutor_search', 'public_tutor_fee_options', 'public_tutor_offerings', 'public_tutor_reviews'];
  v_role         text;
  v_entry        text;
  v_rel          text;
  v_oid          oid;
  v_exp          text;
  v_act          text;
  v_list         text[];
  r              record;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['tutorlink_backend', 'tutorlink_api', 'tutorlink_public_reader', 'tutorlink_public_api'] LOOP
    IF to_regrole(v_role) IS NULL THEN CONTINUE; END IF;
    FOREACH v_entry IN ARRAY v_matrix LOOP
      v_rel := split_part(v_entry, ':', 1);
      v_oid := to_regclass('public.' || quote_ident(v_rel))::oid;
      IF v_oid IS NULL THEN CONTINUE; END IF;  -- a missing relation is reported by the tables and views section
      IF v_role IN ('tutorlink_public_reader','tutorlink_public_api') THEN
        v_exp := CASE WHEN v_rel = ANY (v_reader_views) THEN 'S' ELSE '' END;
      ELSE
        v_exp := split_part(v_entry, ':', 2);
      END IF;
      SELECT coalesce(string_agg(p.code, '' ORDER BY p.ord), '') INTO v_act
        FROM (VALUES ('SELECT', 'S', 1), ('INSERT', 'I', 2), ('UPDATE', 'U', 3), ('DELETE', 'D', 4),
                     ('TRUNCATE', 'T', 5), ('REFERENCES', 'R', 6), ('TRIGGER', 'G', 7)) AS p(priv, code, ord)
       WHERE has_table_privilege(v_role::name, v_oid, p.priv);
      IF v_act <> v_exp THEN
        v_fail := v_fail || format('%s on %s: effective privileges [%s], expected [%s]', v_role, v_rel, v_act, v_exp);
      END IF;
    END LOOP;
  END LOOP;

  -- Explicit append-only / restricted-table guard, so the failure names the rule that was broken.
  FOR r IN
    SELECT x.rel, x.priv
      FROM (VALUES ('enquiry_responses', 'UPDATE'), ('enquiry_responses', 'DELETE'), ('enquiry_responses', 'TRUNCATE'),
                   ('review_moderation_records', 'UPDATE'), ('review_moderation_records', 'DELETE'),
                   ('review_moderation_records', 'TRUNCATE'),
                   ('enquiry_cancellation_requests', 'DELETE'), ('enquiry_cancellation_requests', 'TRUNCATE'),
                   ('tutor_offerings', 'INSERT'), ('tutor_offerings', 'UPDATE'), ('tutor_offerings', 'DELETE'),
                   ('tutor_offerings', 'TRUNCATE'), ('dispute_responses', 'UPDATE'), ('dispute_responses', 'DELETE'),
                   ('dispute_responses', 'TRUNCATE'), ('dispute_evidence', 'UPDATE'), ('dispute_evidence', 'DELETE'),
                   ('dispute_evidence', 'TRUNCATE'), ('dispute_appeals', 'UPDATE'), ('dispute_appeals', 'DELETE'),
                   ('dispute_appeals', 'TRUNCATE'), ('dispute_decisions', 'UPDATE'), ('dispute_decisions', 'DELETE'),
                   ('dispute_decisions', 'TRUNCATE')) AS x(rel, priv)
  LOOP
    v_oid := to_regclass('public.' || quote_ident(r.rel))::oid;
    IF v_oid IS NULL THEN CONTINUE; END IF;
    FOREACH v_role IN ARRAY ARRAY['tutorlink_backend', 'tutorlink_api', 'tutorlink_public_reader', 'tutorlink_public_api'] LOOP
      IF to_regrole(v_role) IS NOT NULL AND has_table_privilege(v_role::name, v_oid, r.priv) THEN
        v_fail := v_fail || format('append-only/restricted table %s: %s must not have %s', r.rel, v_role, r.priv);
      END IF;
    END LOOP;
  END LOOP;

  -- PUBLIC must hold nothing on any relation or sequence in schema public.
  SELECT array_agg(c.relname::text || ' (' || a.privilege_type || ')' ORDER BY c.relname::text) INTO v_list
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.relnamespace = 'public'::regnamespace
     AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
     AND a.grantee = 0
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('PUBLIC holds privileges on: %s', array_to_string(v_list, ', '));
  END IF;

  -- No default privileges may grant anything to an application role: new objects need explicit grants in their migration.
  SELECT array_agg(format('owner %s, schema %s, object type %s: %s to %s',
                          pg_get_userbyid(d.defaclrole), CASE WHEN d.defaclnamespace = 0 THEN '(all)' ELSE d.defaclnamespace::regnamespace::text END,
                          d.defaclobjtype, a.privilege_type, pg_get_userbyid(a.grantee))
                   ORDER BY d.oid, a.privilege_type) INTO v_list
    FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   WHERE a.grantee IN (SELECT o.oid FROM pg_roles o
                        WHERE o.rolname IN ('tutorlink_backend', 'tutorlink_api', 'tutorlink_public_reader'));
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('default privileges grant access to application roles (remove them; use explicit grants): %s',
                               array_to_string(v_list, '; '));
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [table and view privileges]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: backend/api privilege matrix, append-only and restricted tables, public-reader views, no PUBLIC or default grants';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 8. function privileges
DO $verify$
DECLARE
  v_fail       text[] := ARRAY[]::text[];
  v_restricted text[] := ARRAY[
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
    'public.tutor_id_of_user(bigint)'];
  -- tutorlink_public_reader may execute exactly these four of the 19.
  v_reader_fns text[] := ARRAY[
    'public.get_public_tutor_profile(bigint)',
    'public.get_reference_data()',
    'public.list_subjects_for_level(text)',
    'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)'];
  v_sig        text;
  v_oid        oid;
  v_role       text;
  v_want       boolean;
BEGIN
  FOREACH v_sig IN ARRAY v_restricted LOOP
    v_oid := to_regprocedure(v_sig)::oid;
    IF v_oid IS NULL THEN CONTINUE; END IF;  -- a missing function is reported by the functions section

    -- A NULL proacl means the built-in default, which includes EXECUTE for PUBLIC.
    IF EXISTS (SELECT 1
                 FROM pg_proc p
                 CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      v_fail := v_fail || format('%s is executable by PUBLIC (REVOKE ALL ... FROM PUBLIC is missing)', v_sig);
    END IF;

    FOREACH v_role IN ARRAY ARRAY['tutorlink_backend', 'tutorlink_api', 'tutorlink_public_reader', 'tutorlink_public_api'] LOOP
      IF to_regrole(v_role) IS NULL THEN CONTINUE; END IF;
      v_want := CASE WHEN v_role IN ('tutorlink_public_reader','tutorlink_public_api') THEN v_sig = ANY (v_reader_fns) ELSE true END;
      IF has_function_privilege(v_role::name, v_oid, 'EXECUTE') IS DISTINCT FROM v_want THEN
        v_fail := v_fail || format('%s: EXECUTE for %s is %s, expected %s', v_sig, v_role,
                                   has_function_privilege(v_role::name, v_oid, 'EXECUTE')::text, v_want::text);
      END IF;
    END LOOP;
  END LOOP;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [function privileges]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: PUBLIC cannot execute the 19 restricted functions; backend/api execute all 19; public reader executes only 4';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 8a. private dispute trigger functions
DO $verify$
DECLARE
  v_sig text;
  v_oids text[] := ARRAY[
    'public.fn_dispute_validate()', 'public.fn_dispute_response_guard()', 'public.fn_dispute_appeal_guard()',
    'public.fn_dispute_decision_guard()', 'public.fn_dispute_immutable()', 'public.fn_dispute_decision_apply()',
    'public.fn_dispute_sync_interaction()'];
  v_oid oid;
BEGIN
  FOREACH v_sig IN ARRAY v_oids LOOP
    v_oid:=to_regprocedure(v_sig)::oid;
    IF v_oid IS NULL THEN RAISE EXCEPTION 'FAIL [dispute function ACL]: missing %',v_sig; END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                WHERE p.oid=v_oid AND a.grantee=0 AND a.privilege_type='EXECUTE')
       OR has_function_privilege('tutorlink_backend',v_oid,'EXECUTE')
       OR has_function_privilege('tutorlink_api',v_oid,'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL [dispute function ACL]: % must be executable only through its triggers',v_sig;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS: dispute trigger functions are not directly executable by PUBLIC or application roles';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 9. identity and sequences
DO $verify$
DECLARE
  v_fail     text[] := ARRAY[]::text[];
  -- The 24 GENERATED ALWAYS AS IDENTITY columns of the schema and Migration 009.
  v_identity text[] := ARRAY[
    'education_boards.board_id', 'enquiries.enquiry_id', 'enquiry_cancellation_requests.cancellation_request_id',
    'enquiry_responses.response_id', 'grades.grade_id', 'languages.language_id', 'localities.locality_id',
    'parent_profiles.parent_profile_id', 'profile_moderation_records.moderation_id',
    'review_moderation_records.review_moderation_id', 'reviews.review_id', 'student_profiles.student_id',
    'subjects.subject_id', 'tuition_interactions.interaction_id', 'tutor_availability.availability_id',
    'tutor_fee_options.fee_option_id', 'tutor_profiles.tutor_id', 'users.user_id',
    'verification_records.verification_id', 'disputes.dispute_id', 'dispute_responses.dispute_response_id',
    'dispute_evidence.dispute_evidence_id', 'dispute_appeals.dispute_appeal_id', 'dispute_decisions.dispute_decision_id'];
  v_entry    text;
  v_tbl      text;
  v_col      text;
  v_rel      regclass;
  v_ident    "char";
  v_seq      text;
  v_seqreg   regclass;
  v_max      bigint;
  v_next     numeric;
  v_count    integer;
  s          record;
BEGIN
  FOREACH v_entry IN ARRAY v_identity LOOP
    v_tbl := split_part(v_entry, '.', 1);
    v_col := split_part(v_entry, '.', 2);
    v_rel := to_regclass(format('public.%I', v_tbl));
    IF v_rel IS NULL THEN
      v_fail := v_fail || format('%s: table public.%s is missing', v_entry, v_tbl);
      CONTINUE;
    END IF;

    SELECT a.attidentity INTO v_ident
      FROM pg_attribute a
     WHERE a.attrelid = v_rel AND a.attname = v_col AND NOT a.attisdropped;
    IF NOT FOUND THEN
      v_fail := v_fail || format('%s: column is missing', v_entry);
      CONTINUE;
    ELSIF v_ident <> 'a' THEN
      v_fail := v_fail || format('%s: column is not GENERATED ALWAYS AS IDENTITY', v_entry);
      CONTINUE;
    END IF;

    v_seq := pg_get_serial_sequence(format('public.%I', v_tbl), v_col);
    IF v_seq IS NULL THEN
      v_fail := v_fail || format('%s: no identity sequence is attached to the column', v_entry);
      CONTINUE;
    END IF;
    v_seqreg := v_seq::regclass;

    EXECUTE format('SELECT coalesce(max(%I), 0) FROM public.%I', v_col, v_tbl) INTO v_max;

    SELECT sq.start_value, sq.increment_by, sq.last_value INTO s
      FROM pg_sequences sq
     WHERE (sq.schemaname, sq.sequencename) = (SELECT n.nspname, c.relname
                                                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                                                WHERE c.oid = v_seqreg);
    IF NOT FOUND THEN
      v_fail := v_fail || format('%s: sequence state of %s is not readable', v_entry, v_seq);
      CONTINUE;
    END IF;

    -- last_value is NULL until the sequence has been used, in which case the next value is start_value.
    v_next := CASE WHEN s.last_value IS NULL THEN s.start_value ELSE s.last_value + s.increment_by END;
    IF v_next <= v_max THEN
      v_fail := v_fail || format('%s: next identity value %s is not greater than max(%s) = %s (sequence was not advanced by the restore)',
                                 v_entry, v_next, v_col, v_max);
    END IF;
  END LOOP;

  SELECT count(*) INTO v_count
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S';
  IF v_count <> cardinality(v_identity) THEN
    v_fail := v_fail || format('expected %s sequences in schema public, found %s', cardinality(v_identity), v_count);
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [identity and sequences]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: 24 identity columns are GENERATED ALWAYS and every sequence is ahead of its restored maximum id';
END $verify$;

-- ---------------------------------------------------------------------------------------------- 10. database TEMPORARY privilege
-- Why: the seven SECURITY DEFINER functions pin search_path to pg_catalog, public, pg_temp and the application never creates
-- temporary tables, so no application role needs to be able to. PostgreSQL grants TEMPORARY on a database to PUBLIC by
-- default; the database owner removes that with REVOKE TEMPORARY ON DATABASE <db> FROM PUBLIC (NEON_MIGRATION.md).
-- Running as tutorlink_owner is sufficient to CHECK this: pg_database, aclexplode() and has_database_privilege() need no
-- special privilege, and has_database_privilege() reports effective rights (direct, PUBLIC and inherited through membership).
-- Only APPLYING the revoke needs the database owner. The result is a FAIL, never a silent skip, if the revoke is missing.
DO $verify$
DECLARE
  v_fail  text[] := ARRAY[]::text[];
  v_db    text := current_database();
  v_owner oid;
  v_ownm  name;
  v_acl   aclitem[];
  v_role  text;
  v_list  text[];
  v_src   text;
BEGIN
  SELECT d.datdba, coalesce(d.datacl, acldefault('d', d.datdba)) INTO v_owner, v_acl
    FROM pg_database d WHERE d.datname = v_db;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FAIL [temporary privilege]: database % was not found in pg_database', v_db;
  END IF;
  v_ownm := pg_get_userbyid(v_owner);

  -- Effective privilege (has_database_privilege = direct + PUBLIC + inherited through membership + ownership/superuser) of the
  -- three application roles must be FALSE. When it is TRUE the message says WHERE it comes from, using the ACL entries:
  -- PUBLIC, a direct grant to the role, or a grant to a role it inherits from. No ACL entry means ownership or superuser.
  FOREACH v_role IN ARRAY ARRAY['tutorlink_api', 'tutorlink_backend', 'tutorlink_public_reader', 'tutorlink_public_api'] LOOP
    IF to_regrole(v_role) IS NULL THEN CONTINUE; END IF;  -- a missing role is reported by the roles section
    IF has_database_privilege(v_role::name, v_db::name, 'TEMPORARY') THEN
      SELECT string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC'
                             WHEN pg_get_userbyid(a.grantee)::text = v_role THEN 'direct grant'
                             ELSE 'inherited from ' || pg_get_userbyid(a.grantee)::text END, ', ')
        INTO v_src
        FROM aclexplode(v_acl) a
       WHERE a.privilege_type = 'TEMPORARY'
         AND CASE WHEN a.grantee = 0 THEN true ELSE pg_has_role(v_role::name, a.grantee, 'USAGE') END;
      v_fail := v_fail || format('%s still has effective TEMPORARY on database %s (expected FALSE); source: %s',
                                 v_role, v_db, coalesce(v_src, 'database ownership or superuser (no ACL entry)'));
    END IF;
  END LOOP;

  -- PUBLIC must not hold TEMPORARY. A NULL datacl means the built-in default, which includes it for PUBLIC.
  IF EXISTS (SELECT 1 FROM aclexplode(v_acl) a WHERE a.grantee = 0 AND a.privilege_type = 'TEMPORARY') THEN
    v_fail := v_fail || format('PUBLIC still holds TEMPORARY on database %s: the database owner has not run REVOKE TEMPORARY ON DATABASE ... FROM PUBLIC', v_db);
  END IF;

  -- No direct grant to an application role (it would survive a later PUBLIC revoke).
  SELECT array_agg(pg_get_userbyid(a.grantee)::text ORDER BY pg_get_userbyid(a.grantee)::text) INTO v_list
    FROM aclexplode(v_acl) a
   WHERE a.privilege_type = 'TEMPORARY' AND a.grantee <> 0
     AND pg_get_userbyid(a.grantee)::text IN ('tutorlink_api', 'tutorlink_backend', 'tutorlink_public_reader');
  IF v_list IS NOT NULL THEN
    v_fail := v_fail || format('direct TEMPORARY grant(s) to application role(s): %s', array_to_string(v_list, ', '));
  END IF;

  -- The administrative role keeps what administration needs: the database owner can still connect and create temporary tables
  -- (for example for the disposable test scripts, which must still never run on this database), and no application role owns it.
  IF NOT has_database_privilege(v_ownm, v_db::name, 'TEMPORARY') OR NOT has_database_privilege(v_ownm, v_db::name, 'CONNECT') THEN
    v_fail := v_fail || format('database owner %s must retain CONNECT and TEMPORARY on database %s', v_ownm, v_db);
  END IF;
  IF v_ownm::text IN ('tutorlink_api', 'tutorlink_backend', 'tutorlink_public_reader') THEN
    v_fail := v_fail || format('database %s must not be owned by the application role %s', v_db, v_ownm);
  END IF;

  -- Informational: every other role that holds TEMPORARY directly (not asserted; for operator review).
  SELECT array_agg(pg_get_userbyid(a.grantee)::text ORDER BY pg_get_userbyid(a.grantee)::text) INTO v_list
    FROM aclexplode(v_acl) a
   WHERE a.privilege_type = 'TEMPORARY' AND a.grantee <> 0 AND a.grantee <> v_owner
     AND pg_get_userbyid(a.grantee)::text NOT IN ('tutorlink_api', 'tutorlink_backend', 'tutorlink_public_reader');
  RAISE NOTICE 'Info: database owner is %; other direct TEMPORARY grantees: %', v_ownm, coalesce(array_to_string(v_list, ', '), '(none)');
  IF to_regrole('tutorlink_owner') IS NOT NULL THEN
    RAISE NOTICE 'Info: tutorlink_owner effective TEMPORARY is % (not asserted; it has no use for temporary tables)',
      has_database_privilege('tutorlink_owner'::name, v_db::name, 'TEMPORARY');
  END IF;

  IF cardinality(v_fail) > 0 THEN
    RAISE EXCEPTION E'FAIL [temporary privilege]:\n  - %', array_to_string(v_fail, E'\n  - ');
  END IF;
  RAISE NOTICE 'PASS: tutorlink_api, tutorlink_backend and tutorlink_public_reader have no effective TEMPORARY privilege; PUBLIC holds none; the database owner keeps CONNECT and TEMPORARY';
END $verify$;

-- ---------------------------------------------------------------------------------------------- result
DO $verify$
BEGIN
  RAISE NOTICE 'PASS: all post-restore verification checks passed. Nothing was changed (read-only transaction).';
END $verify$;

ROLLBACK;
