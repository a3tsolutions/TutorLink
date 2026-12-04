-- Migration 004: allow at most one tuition interaction for each enquiry.
--
-- Apply to the source database before creating the final deployment dump. Do not apply to Neon after restore;
-- the restored dump must already include this index. Run first on a disposable copy.
-- Existing duplicates are never deleted or merged automatically. Resolve them explicitly, then rerun.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $m004_pre$
DECLARE
  v_duplicate_enquiries text;
BEGIN
  IF to_regclass('public.tuition_interactions') IS NULL THEN
    RAISE EXCEPTION 'Migration 004: public.tuition_interactions does not exist';
  END IF;

  SELECT string_agg(format('%s (%s rows)', enquiry_id, row_count), ', ' ORDER BY enquiry_id)
    INTO v_duplicate_enquiries
    FROM (
      SELECT enquiry_id, count(*) AS row_count
        FROM public.tuition_interactions
       GROUP BY enquiry_id
      HAVING count(*) > 1
       ORDER BY enquiry_id
       LIMIT 20
    ) AS duplicates;
  IF v_duplicate_enquiries IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 004: resolve existing duplicate interactions before applying the one-per-enquiry rule: %',
      v_duplicate_enquiries
      USING ERRCODE = '23514';
  END IF;
END
$m004_pre$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tuition_interactions_one_per_enquiry
    ON public.tuition_interactions (enquiry_id);

DO $m004_post$
DECLARE
  v_valid boolean;
BEGIN
  SELECT i.indisunique AND i.indisvalid AND i.indisready
         AND i.indpred IS NULL
         AND pg_get_indexdef(i.indexrelid) =
             'CREATE UNIQUE INDEX uq_tuition_interactions_one_per_enquiry ON public.tuition_interactions USING btree (enquiry_id)'
    INTO v_valid
    FROM pg_index i
   WHERE i.indexrelid = to_regclass('public.uq_tuition_interactions_one_per_enquiry');
  IF v_valid IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Migration 004 postcondition: expected a valid unique index on public.tuition_interactions(enquiry_id)';
  END IF;
END
$m004_post$;

COMMIT;
