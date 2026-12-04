-- Rollback 008. Refuses to discard any schedule or outcome evidence.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $safe$
BEGIN
  IF EXISTS (SELECT 1 FROM public.tuition_interactions
              WHERE trial_scheduled_at IS NOT NULL OR trial_outcome IS NOT NULL OR trial_outcome_proposed IS NOT NULL) THEN
    RAISE EXCEPTION 'Rollback 008 stopped: trial schedule/outcome data exists; export and resolve it before rollback';
  END IF;
END $safe$;

CREATE OR REPLACE FUNCTION public.fn_interaction_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status varchar; v_parent bigint; v_tutor bigint;
BEGIN
  SELECT o_status, o_parent_user, o_tutor_user INTO v_status, v_parent, v_tutor
    FROM public.fn_enquiry_parties(NEW.enquiry_id);
  IF TG_OP='INSERT' THEN
    IF v_status IS NULL OR v_status NOT IN ('Accepted','Closed') THEN
      RAISE EXCEPTION 'Interactions can be reported only on Accepted or Closed enquiries' USING ERRCODE='check_violation';
    END IF;
    IF NEW.reported_by_user_id NOT IN (v_parent,v_tutor) THEN
      RAISE EXCEPTION 'Reporter must be the parent or tutor of the enquiry' USING ERRCODE='check_violation';
    END IF;
    IF NEW.confirmed_by_user_id IS NOT NULL OR NEW.dispute_status<>'None' THEN
      RAISE EXCEPTION 'New interactions must start unconfirmed and undisputed' USING ERRCODE='check_violation';
    END IF;
  ELSE
    IF NEW.enquiry_id<>OLD.enquiry_id OR NEW.interaction_type<>OLD.interaction_type
       OR NEW.reported_by_user_id<>OLD.reported_by_user_id OR NEW.reported_at<>OLD.reported_at THEN
      RAISE EXCEPTION 'Enquiry, type and reporter of an interaction cannot change' USING ERRCODE='check_violation';
    END IF;
    IF OLD.confirmed_by_user_id IS NOT NULL THEN
      IF NEW.interaction_status<>OLD.interaction_status OR NEW.confirmed_by_user_id IS DISTINCT FROM OLD.confirmed_by_user_id
         OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at THEN
        RAISE EXCEPTION 'A confirmed interaction can only change its dispute status' USING ERRCODE='check_violation';
      END IF;
    ELSIF NEW.confirmed_by_user_id IS NOT NULL AND
          (NEW.confirmed_by_user_id NOT IN (v_parent,v_tutor) OR NEW.confirmed_by_user_id=OLD.reported_by_user_id) THEN
      RAISE EXCEPTION 'Interaction must be confirmed by the other party' USING ERRCODE='check_violation';
    END IF;
    IF NEW.dispute_status<>OLD.dispute_status AND NOT ((OLD.dispute_status='None' AND NEW.dispute_status='Disputed') OR (OLD.dispute_status='Disputed' AND NEW.dispute_status='Resolved')) THEN
      RAISE EXCEPTION 'Dispute status cannot change from % to %', OLD.dispute_status, NEW.dispute_status USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE public.tuition_interactions DROP CONSTRAINT chk_interaction_no_self_confirm;
ALTER TABLE public.tuition_interactions ADD CONSTRAINT chk_interaction_no_self_confirm
  CHECK (confirmed_by_user_id IS NULL OR confirmed_by_user_id<>reported_by_user_id);
DROP INDEX IF EXISTS public.ix_trial_scheduled_pair;
ALTER TABLE public.tuition_interactions
  DROP CONSTRAINT chk_trial_schedule_state,
  DROP CONSTRAINT chk_trial_outcome_values,
  DROP CONSTRAINT chk_trial_outcome_proposed_values,
  DROP CONSTRAINT chk_trial_outcome_state,
  DROP CONSTRAINT chk_trial_fields_only_trial,
  DROP COLUMN trial_scheduled_at,
  DROP COLUMN trial_schedule_proposed_by_user_id,
  DROP COLUMN trial_schedule_actor_user_id,
  DROP COLUMN trial_schedule_confirmed_by_user_id,
  DROP COLUMN trial_schedule_confirmed_at,
  DROP COLUMN trial_outcome,
  DROP COLUMN trial_outcome_proposed,
  DROP COLUMN trial_outcome_proposed_by_user_id,
  DROP COLUMN trial_outcome_confirmer_user_id,
  DROP COLUMN trial_outcome_actor_user_id,
  DROP COLUMN trial_outcome_confirmed_at;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tuition_interactions TO tutorlink_backend;
COMMIT;
