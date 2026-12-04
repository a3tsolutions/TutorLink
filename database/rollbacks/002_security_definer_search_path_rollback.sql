-- Rollback for migration 002_security_definer_search_path.sql
--
-- LOCAL-ONLY. NOT RUN. Use it only to recover from a proven functional problem caused by migration 002, and only when the
-- ORIGINAL configuration (`search_path=public`) is known to be correct for the seven functions.
--
-- This REOPENS audit finding H-01: with pg_temp not listed, PostgreSQL searches the session's temporary schema first for
-- relation names, so a caller who can create temporary tables could shadow the tables these owner-privileged functions read
-- and write. Re-apply the hardening as soon as the problem is fixed.
--
-- It restores ONLY the original setting on the same seven functions:
--   SET search_path TO 'public'    (stored in pg_proc.proconfig as search_path=public)
-- Function bodies, signatures, owners, ACLs, volatility and every other function, table, trigger, role and grant are left
-- alone.
--
-- Preconditions (any failure raises and rolls everything back): each of the seven exact signatures resolves to a function in
-- schema public that is SECURITY DEFINER, owned by postgres, with exactly one setting, search_path=pg_catalog,public,pg_temp;
-- no other SECURITY DEFINER function exists in schema public. It is deliberately not idempotent: if the functions are already
-- in the original state it aborts.
-- Postconditions: each of the seven has exactly search_path=public and is still SECURITY DEFINER in public owned by postgres;
-- schema public still has exactly seven SECURITY DEFINER functions; the settings of every other non-extension function in
-- public are unchanged.
--
-- EXPECTED CONSEQUENCE: database/tests/neon_post_restore_verification.sql requires search_path=pg_catalog,public,pg_temp, so
-- it FAILS against a database where this rollback has been applied. That is by design; do not weaken the verifier.
--
-- No temporary objects are created (the snapshot uses a transaction-local setting).
-- Status: written 29 Nov 2026, reviewed statically only, never executed.
--
-- Run with ON_ERROR_STOP:
--   psql --set ON_ERROR_STOP=1 --dbname=<database> --file=database/rollbacks/002_security_definer_search_path_rollback.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------- preconditions + snapshot
DO $r002_pre$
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
      RAISE EXCEPTION 'Rollback 002: function % does not exist', v_sig;
    END IF;
    v_oids := v_oids || v_oid;

    SELECT n.nspname::text, p.prosecdef, pg_get_userbyid(p.proowner)::text, p.proconfig
      INTO v_schema, v_secdef, v_owner, v_cfg
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.oid = v_oid;

    IF v_schema <> 'public' THEN
      RAISE EXCEPTION 'Rollback 002: % is in schema %, expected public', v_sig, v_schema;
    END IF;
    IF NOT v_secdef THEN
      RAISE EXCEPTION 'Rollback 002: % is not SECURITY DEFINER', v_sig;
    END IF;
    IF v_owner <> 'postgres' THEN
      RAISE EXCEPTION 'Rollback 002: % is owned by %, expected postgres', v_sig, v_owner;
    END IF;
    IF cardinality(coalesce(v_cfg, ARRAY[]::text[])) <> 1
       OR regexp_replace(replace(v_cfg[1], '"', ''), '\s+', '', 'g') <> 'search_path=pg_catalog,public,pg_temp' THEN
      RAISE EXCEPTION 'Rollback 002: % must currently have exactly search_path=pg_catalog, public, pg_temp (actual: %)',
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
    RAISE EXCEPTION 'Rollback 002: unexpected SECURITY DEFINER function(s) in schema public (review them first): %', v_stray;
  END IF;

  PERFORM set_config('tutorlink.r002_other_cfg', (
    SELECT md5(coalesce(string_agg(p.oid::text || '|' || coalesce(p.proconfig::text, '<none>'), E'\n' ORDER BY p.oid), ''))
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.oid <> ALL (v_oids)
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')), true);
END
$r002_pre$;

-- ---------------------------------------------------------------------------------------------- the change
ALTER FUNCTION public.add_tutor_offerings(
    bigint, bigint, bigint, bigint, bigint[]
) SET search_path TO 'public';

ALTER FUNCTION public.get_public_tutor_profile(bigint)
    SET search_path TO 'public';

ALTER FUNCTION public.get_reference_data()
    SET search_path TO 'public';

ALTER FUNCTION public.get_tutor_offering_rows(bigint)
    SET search_path TO 'public';

ALTER FUNCTION public.list_subjects_for_level(text)
    SET search_path TO 'public';

ALTER FUNCTION public.remove_tutor_offerings(
    bigint, bigint, bigint, bigint, bigint[]
) SET search_path TO 'public';

ALTER FUNCTION public.search_tutors(
    text, bigint, bigint, bigint, bigint, bigint, numeric
) SET search_path TO 'public';

-- ---------------------------------------------------------------------------------------------- postconditions
DO $r002_post$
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
      RAISE EXCEPTION 'Rollback 002 postcondition: function % disappeared', v_sig;
    END IF;
    v_oids := v_oids || v_oid;

    SELECT n.nspname::text, p.prosecdef, pg_get_userbyid(p.proowner)::text, p.proconfig
      INTO v_schema, v_secdef, v_owner, v_cfg
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.oid = v_oid;

    IF v_schema <> 'public' OR NOT v_secdef OR v_owner <> 'postgres' THEN
      RAISE EXCEPTION 'Rollback 002 postcondition: % must be SECURITY DEFINER in public owned by postgres (schema %, security definer %, owner %)',
        v_sig, v_schema, v_secdef, v_owner;
    END IF;
    IF cardinality(coalesce(v_cfg, ARRAY[]::text[])) <> 1
       OR regexp_replace(replace(v_cfg[1], '"', ''), '\s+', '', 'g') <> 'search_path=public' THEN
      RAISE EXCEPTION 'Rollback 002 postcondition: % must have exactly search_path=public (actual: %)',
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
    RAISE EXCEPTION 'Rollback 002 postcondition: expected 7 SECURITY DEFINER functions in schema public, found %', v_definers;
  END IF;

  SELECT md5(coalesce(string_agg(p.oid::text || '|' || coalesce(p.proconfig::text, '<none>'), E'\n' ORDER BY p.oid), ''))
    INTO v_other
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.oid <> ALL (v_oids)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF v_other IS DISTINCT FROM current_setting('tutorlink.r002_other_cfg') THEN
    RAISE EXCEPTION 'Rollback 002 postcondition: the settings of a function other than the seven changed';
  END IF;
END
$r002_post$;

COMMIT;
