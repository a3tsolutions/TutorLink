-- Rollback 009: removes only an empty Migration 009 schema and restores the Migration 008 interaction guard.
-- Refuses if any dispute history exists. Rehearse only on a disposable database; never use to erase live cases.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $safe$
DECLARE v_def text; v_new text; v_old text;
BEGIN
  IF to_regclass('public.disputes') IS NULL OR to_regclass('public.dispute_responses') IS NULL
     OR to_regclass('public.dispute_decisions') IS NULL THEN
    RAISE EXCEPTION 'Rollback 009 stopped: migration objects are missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.disputes) OR EXISTS (SELECT 1 FROM public.dispute_responses)
     OR EXISTS (SELECT 1 FROM public.dispute_evidence) OR EXISTS (SELECT 1 FROM public.dispute_appeals)
     OR EXISTS (SELECT 1 FROM public.dispute_decisions) THEN
    RAISE EXCEPTION 'Rollback 009 stopped: dispute history exists; export and resolve it before rollback';
  END IF;
  v_def:=pg_get_functiondef('public.fn_interaction_guard()'::regprocedure);
  v_new:=$new$IF NEW.dispute_status IS DISTINCT FROM OLD.dispute_status AND NOT ((NEW.dispute_status='Disputed' AND EXISTS (SELECT 1 FROM public.disputes d WHERE d.interaction_id=NEW.interaction_id AND d.status IN ('Open','Awaiting other party','Under admin review'))) OR (NEW.dispute_status='Resolved' AND OLD.dispute_status='Disputed' AND NOT EXISTS (SELECT 1 FROM public.disputes d WHERE d.interaction_id=NEW.interaction_id AND d.status IN ('Open','Awaiting other party','Under admin review')))) THEN RAISE EXCEPTION 'Dispute status must match an active case' USING ERRCODE='check_violation'; END IF;$new$;
  v_old:=$old$IF NEW.dispute_status <> OLD.dispute_status AND NOT ((OLD.dispute_status='None' AND NEW.dispute_status='Disputed') OR (OLD.dispute_status='Disputed' AND NEW.dispute_status='Resolved')) THEN
      RAISE EXCEPTION 'Dispute status cannot change from % to %', OLD.dispute_status, NEW.dispute_status USING ERRCODE='check_violation';
    END IF;$old$;
  IF position(v_new IN v_def)=0 THEN
    RAISE EXCEPTION 'Rollback 009 stopped: expected Migration 009 interaction guard was not found';
  END IF;
  EXECUTE replace(v_def,v_new,v_old);
END $safe$;

DROP TRIGGER trg_dispute_sync_interaction ON public.disputes;
DROP TRIGGER trg_dispute_decision_apply ON public.dispute_decisions;
DROP TRIGGER trg_dispute_appeal_immutable ON public.dispute_appeals;
DROP TRIGGER trg_dispute_evidence_immutable ON public.dispute_evidence;
DROP TRIGGER trg_dispute_response_immutable ON public.dispute_responses;
DROP TRIGGER trg_dispute_decision_immutable ON public.dispute_decisions;
DROP TRIGGER trg_dispute_decision_validate ON public.dispute_decisions;
DROP TRIGGER trg_dispute_decision_admin ON public.dispute_decisions;
DROP TRIGGER trg_dispute_appeal_guard ON public.dispute_appeals;
DROP TRIGGER trg_dispute_appeal_validate ON public.dispute_appeals;
DROP TRIGGER trg_dispute_evidence_validate ON public.dispute_evidence;
DROP TRIGGER trg_dispute_response_guard ON public.dispute_responses;
DROP TRIGGER trg_dispute_response_validate ON public.dispute_responses;
DROP TRIGGER trg_dispute_validate ON public.disputes;

DROP TABLE public.dispute_decisions;
DROP TABLE public.dispute_appeals;
DROP TABLE public.dispute_evidence;
DROP TABLE public.dispute_responses;
DROP TABLE public.disputes;

DROP FUNCTION public.fn_dispute_decision_apply();
DROP FUNCTION public.fn_dispute_immutable();
DROP FUNCTION public.fn_dispute_decision_guard();
DROP FUNCTION public.fn_dispute_appeal_guard();
DROP FUNCTION public.fn_dispute_response_guard();
DROP FUNCTION public.fn_dispute_validate();
DROP FUNCTION public.fn_dispute_sync_interaction();
COMMIT;
