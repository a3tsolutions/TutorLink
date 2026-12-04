-- Read-only post-migration catalog verification for Migration 009.
-- Run only after 009 has been rehearsed on an isolated database. Contains no data queries or writes.
DO $verify$
DECLARE v_missing text[]; v_bad text[];
BEGIN
  SELECT array_agg(x.name ORDER BY x.name) INTO v_missing
  FROM unnest(ARRAY['disputes','dispute_responses','dispute_evidence','dispute_appeals','dispute_decisions']) x(name)
  WHERE to_regclass('public.'||x.name) IS NULL;
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'FAIL [tables]: %',array_to_string(v_missing,', '); END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='uq_dispute_one_open_per_enquiry'
                 AND indexdef ILIKE '%UNIQUE INDEX%' AND indexdef ILIKE '%WHERE%status%Open%') THEN
    RAISE EXCEPTION 'FAIL [open-case guard]: unique partial index is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
                 WHERE c.relnamespace='public'::regnamespace AND c.relname='uq_dispute_one_open_per_enquiry'
                   AND i.indisvalid AND i.indisready) THEN
    RAISE EXCEPTION 'FAIL [open-case guard]: index is not valid and ready';
  END IF;

  SELECT array_agg(x.name ORDER BY x.name) INTO v_missing
  FROM unnest(ARRAY['trg_dispute_validate','trg_dispute_response_guard','trg_dispute_appeal_guard',
    'trg_dispute_decision_admin','trg_dispute_decision_apply','trg_dispute_sync_interaction']) x(name)
  WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname=x.name AND NOT t.tgisinternal AND t.tgenabled='O');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'FAIL [workflow triggers]: %',array_to_string(v_missing,', '); END IF;

  IF has_table_privilege('tutorlink_backend','public.disputes','DELETE')
     OR has_table_privilege('tutorlink_backend','public.dispute_decisions','UPDATE')
     OR has_table_privilege('tutorlink_backend','public.dispute_decisions','DELETE')
     OR has_table_privilege('tutorlink_backend','public.dispute_responses','DELETE') THEN
    RAISE EXCEPTION 'FAIL [grants]: backend has an excessive dispute privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
             WHERE c.relnamespace='public'::regnamespace
               AND c.relname=ANY(ARRAY['disputes','dispute_responses','dispute_evidence','dispute_appeals','dispute_decisions'])
               AND a.grantee=0) THEN
    RAISE EXCEPTION 'FAIL [PUBLIC grants]: PUBLIC has a dispute table privilege';
  END IF;
  RAISE NOTICE 'PASS: Migration 009 catalog, index readiness and privilege checks';
END $verify$;
