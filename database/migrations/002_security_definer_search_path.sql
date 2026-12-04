-- Migration 002: pin the search_path of the seven SECURITY DEFINER functions (audit finding H-01)
--
-- LOCAL-ONLY. This script targets the local database in its pre-002 state: the seven functions owned by `postgres` and
-- carrying exactly `search_path=public`. It is NOT run on Neon: the final deployment dump already contains the hardened
-- setting, and on Neon the owner is `tutorlink_owner`, so this script's precondition would (correctly) abort there.
-- NEVER RE-RUN IT against `tutorlink_db`: migration 002 was already applied there, so the precondition below no longer holds
-- and the script would abort and roll back.
--
-- Change: ALTER FUNCTION ... SET search_path = pg_catalog, public, pg_temp on exactly seven functions. This rewrites only
-- pg_proc.proconfig of those rows. Bodies, signatures, owner and ACLs are not touched.
--
-- Safety (the file is one transaction; any exception rolls everything back):
--   Preconditions : each of the seven exact signatures resolves (to_regprocedure) to a function in schema public that is
--                   SECURITY DEFINER, owned by postgres, with exactly one setting, search_path=public; no other
--                   SECURITY DEFINER function exists in schema public (extension-owned objects excluded).
--   Postconditions: each of the seven still exists, is SECURITY DEFINER in public, is owned by postgres and has exactly
--                   search_path=pg_catalog,public,pg_temp; schema public still has exactly seven SECURITY DEFINER
--                   functions; the proconfig of every other non-extension function in public is unchanged.
-- No temporary objects are created (the snapshot uses a transaction-local setting), so it still works after TEMP is revoked.
--
-- Run (never from this chat; only on a database in the pre-002 state), with ON_ERROR_STOP so psql stops at the first error:
--   psql --set ON_ERROR_STOP=1 --dbname=<database> --file=database/migrations/002_security_definer_search_path.sql
-- Rollback (only if the original configuration is known to be correct): database/rollbacks/002_security_definer_search_path_rollback.sql
--
-- REVISION NOTE: this revision (exact-signature checks, stray SECURITY DEFINER check, postconditions) was written after
-- the migration had been applied locally and has been reviewed statically only. It has not been executed anywhere.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------- preconditions + snapshot
DO $m002_pre$
DECLARE
  v_sigs   text[] := ARRAY[
    'public.add_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.get_public_tutor_profile(bigint)',
    'public.get_reference_data()',
    'public.get_tutor_offering_rows(bigint)',
    'public.list_subjects_for_level(text)',
    'public.remove_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)'];
  v_sig    text;
  v_oid    oid;
  v_oids   oid[] := ARRAY[]::oid[];
  v_schema text;
  v_secdef boolean;
  v_owner  text;
  v_cfg    text[];
  v_stray  text;
BEGIN
  FOREACH v_sig IN ARRAY v_sigs LOOP
    v_oid := to_regprocedure(v_sig)::oid;
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Migration 002: function % does not exist', v_sig;
    END IF;
    v_oids := v_oids || v_oid;

    SELECT n.nspname::text, p.prosecdef, pg_get_userbyid(p.proowner)::text, p.proconfig
      INTO v_schema, v_secdef, v_owner, v_cfg
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.oid = v_oid;

    IF v_schema <> 'public' THEN
      RAISE EXCEPTION 'Migration 002: % is in schema %, expected public', v_sig, v_schema;
    END IF;
    IF NOT v_secdef THEN
      RAISE EXCEPTION 'Migration 002: % is not SECURITY DEFINER', v_sig;
    END IF;
    IF v_owner <> 'postgres' THEN
      RAISE EXCEPTION 'Migration 002: % is owned by %, expected postgres', v_sig, v_owner;
    END IF;
    IF cardinality(coalesce(v_cfg, ARRAY[]::text[])) <> 1
       OR regexp_replace(replace(v_cfg[1], '"', ''), '\s+', '', 'g') <> 'search_path=public' THEN
      RAISE EXCEPTION 'Migration 002: % must have exactly one setting, search_path=public (actual: %)',
        v_sig, coalesce(v_cfg::text, '<none>');
    END IF;
  END LOOP;

  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text) INTO v_stray
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.prosecdef
     AND p.oid <> ALL (v_oids)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF v_stray IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 002: unexpected SECURITY DEFINER function(s) in schema public (review them first): %', v_stray;
  END IF;

  -- Transaction-local snapshot of the other functions' settings (a custom setting, not a temporary table).
  PERFORM set_config('tutorlink.m002_other_cfg', (
    SELECT md5(coalesce(string_agg(p.oid::text || '|' || coalesce(p.proconfig::text, '<none>'), E'\n' ORDER BY p.oid), ''))
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.oid <> ALL (v_oids)
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')), true);
END
$m002_pre$;

-- ---------------------------------------------------------------------------------------------- the change
ALTER FUNCTION public.add_tutor_offerings(
    bigint, bigint, bigint, bigint, bigint[]
) SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.get_public_tutor_profile(bigint)
    SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.get_reference_data()
    SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.get_tutor_offering_rows(bigint)
    SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.list_subjects_for_level(text)
    SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.remove_tutor_offerings(
    bigint, bigint, bigint, bigint, bigint[]
) SET search_path = pg_catalog, public, pg_temp;

ALTER FUNCTION public.search_tutors(
    text, bigint, bigint, bigint, bigint, bigint, numeric
) SET search_path = pg_catalog, public, pg_temp;

-- ---------------------------------------------------------------------------------------------- postconditions
DO $m002_post$
DECLARE
  v_sigs     text[] := ARRAY[
    'public.add_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.get_public_tutor_profile(bigint)',
    'public.get_reference_data()',
    'public.get_tutor_offering_rows(bigint)',
    'public.list_subjects_for_level(text)',
    'public.remove_tutor_offerings(bigint,bigint,bigint,bigint,bigint[])',
    'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)'];
  v_sig      text;
  v_oid      oid;
  v_oids     oid[] := ARRAY[]::oid[];
  v_schema   text;
  v_secdef   boolean;
  v_owner    text;
  v_cfg      text[];
  v_definers integer;
  v_other    text;
BEGIN
  FOREACH v_sig IN ARRAY v_sigs LOOP
    v_oid := to_regprocedure(v_sig)::oid;
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Migration 002 postcondition: function % disappeared', v_sig;
    END IF;
    v_oids := v_oids || v_oid;

    SELECT n.nspname::text, p.prosecdef, pg_get_userbyid(p.proowner)::text, p.proconfig
      INTO v_schema, v_secdef, v_owner, v_cfg
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.oid = v_oid;

    IF v_schema <> 'public' OR NOT v_secdef OR v_owner <> 'postgres' THEN
      RAISE EXCEPTION 'Migration 002 postcondition: % must be SECURITY DEFINER in public owned by postgres (schema %, security definer %, owner %)',
        v_sig, v_schema, v_secdef, v_owner;
    END IF;
    IF cardinality(coalesce(v_cfg, ARRAY[]::text[])) <> 1
       OR regexp_replace(replace(v_cfg[1], '"', ''), '\s+', '', 'g') <> 'search_path=pg_catalog,public,pg_temp' THEN
      RAISE EXCEPTION 'Migration 002 postcondition: % must have exactly search_path=pg_catalog, public, pg_temp (actual: %)',
        v_sig, coalesce(v_cfg::text, '<none>');
    END IF;
  END LOOP;

  SELECT count(*) INTO v_definers
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.prosecdef
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF v_definers <> 7 THEN
    RAISE EXCEPTION 'Migration 002 postcondition: expected 7 SECURITY DEFINER functions in schema public, found %', v_definers;
  END IF;

  SELECT md5(coalesce(string_agg(p.oid::text || '|' || coalesce(p.proconfig::text, '<none>'), E'\n' ORDER BY p.oid), ''))
    INTO v_other
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.oid <> ALL (v_oids)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF v_other IS DISTINCT FROM current_setting('tutorlink.m002_other_cfg') THEN
    RAISE EXCEPTION 'Migration 002 postcondition: the settings of a function other than the seven changed';
  END IF;
END
$m002_post$;

COMMIT;
