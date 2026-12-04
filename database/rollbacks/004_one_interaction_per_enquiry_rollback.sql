-- Rollback migration 004. This restores the previous behavior and permits multiple interactions per enquiry.
-- Use only on a disposable database after reviewing the consequences. Do not run on Neon after a restore.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $m004_rollback_pre$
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
    RAISE EXCEPTION 'Rollback 004: expected the exact unique index on public.tuition_interactions(enquiry_id)';
  END IF;
END
$m004_rollback_pre$;

DROP INDEX public.uq_tuition_interactions_one_per_enquiry;

COMMIT;
