-- Migration 008: separate confirmed trial scheduling from mutually confirmed outcomes.
-- Apply only to a reviewed disposable branch first. Never apply this file from the runbook to production.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
BEGIN
  IF to_regclass('public.tuition_interactions') IS NULL
     OR to_regclass('public.enquiries') IS NULL
     OR to_regprocedure('public.fn_interaction_guard()') IS NULL
     OR to_regprocedure('public.fn_review_guard()') IS NULL
     OR to_regclass('public.enquiries') IS NULL THEN
    RAISE EXCEPTION 'Migration 008 precondition failed: expected TutorLink interaction, review and enquiry objects';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.tuition_interactions'::regclass AND attname='interaction_status' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.tuition_interactions'::regclass AND tgname='trg_interaction_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Migration 008 precondition failed: expected the current interaction status and guard trigger';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tuition_interactions WHERE interaction_type='TRIAL_LESSON') THEN
    RAISE EXCEPTION 'Migration 008 stopped: legacy trial interactions lack schedule timestamps; review and map them on a disposable branch before retrying';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.tuition_interactions'::regclass AND attname IN
       ('trial_scheduled_at','trial_schedule_proposed_by_user_id','trial_schedule_actor_user_id','trial_schedule_confirmed_by_user_id','trial_schedule_confirmed_at',
       'trial_outcome','trial_outcome_proposed','trial_outcome_proposed_by_user_id','trial_outcome_confirmer_user_id',
       'trial_outcome_actor_user_id','trial_outcome_confirmed_at') AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Migration 008 precondition failed: one or more trial workflow columns already exist';
  END IF;
END $preflight$;

ALTER TABLE public.tuition_interactions
  ADD COLUMN trial_scheduled_at timestamptz,
  ADD COLUMN trial_schedule_proposed_by_user_id bigint REFERENCES public.users(user_id),
  ADD COLUMN trial_schedule_actor_user_id bigint REFERENCES public.users(user_id),
  ADD COLUMN trial_schedule_confirmed_by_user_id bigint REFERENCES public.users(user_id),
  ADD COLUMN trial_schedule_confirmed_at timestamptz,
  ADD COLUMN trial_outcome varchar(12),
  ADD COLUMN trial_outcome_proposed varchar(12),
  ADD COLUMN trial_outcome_proposed_by_user_id bigint REFERENCES public.users(user_id),
  ADD COLUMN trial_outcome_confirmer_user_id bigint REFERENCES public.users(user_id),
  ADD COLUMN trial_outcome_actor_user_id bigint REFERENCES public.users(user_id),
  ADD COLUMN trial_outcome_confirmed_at timestamptz,
  ADD CONSTRAINT chk_trial_schedule_state CHECK (
    (interaction_type <> 'TRIAL_LESSON') OR
    ((trial_scheduled_at IS NULL AND trial_schedule_proposed_by_user_id IS NULL AND trial_schedule_actor_user_id IS NULL AND trial_schedule_confirmed_by_user_id IS NULL AND trial_schedule_confirmed_at IS NULL)
     OR (trial_scheduled_at IS NOT NULL AND trial_schedule_proposed_by_user_id IS NOT NULL AND trial_schedule_actor_user_id IS NOT NULL
         AND ((trial_schedule_confirmed_by_user_id IS NULL) = (trial_schedule_confirmed_at IS NULL))
         AND (trial_schedule_confirmed_by_user_id IS NULL OR trial_schedule_confirmed_by_user_id <> trial_schedule_proposed_by_user_id)))
  ),
  ADD CONSTRAINT chk_trial_outcome_values CHECK (
    trial_outcome IS NULL OR trial_outcome IN ('Completed','Cancelled','Not Held')
  ),
  ADD CONSTRAINT chk_trial_outcome_proposed_values CHECK (
    trial_outcome_proposed IS NULL OR trial_outcome_proposed IN ('Completed','Cancelled','Not Held')
  ),
  ADD CONSTRAINT chk_trial_outcome_state CHECK (
    (trial_outcome IS NULL AND trial_outcome_proposed IS NULL AND trial_outcome_proposed_by_user_id IS NULL
     AND trial_outcome_confirmer_user_id IS NULL AND trial_outcome_confirmed_at IS NULL)
    OR (trial_outcome IS NULL AND trial_outcome_proposed IS NOT NULL AND trial_outcome_proposed_by_user_id IS NOT NULL
        AND trial_outcome_confirmer_user_id IS NOT NULL AND trial_outcome_confirmed_at IS NULL)
    OR (trial_outcome IS NOT NULL AND trial_outcome_proposed = trial_outcome AND trial_outcome_proposed_by_user_id IS NOT NULL
        AND trial_outcome_confirmer_user_id IS NOT NULL AND trial_outcome_confirmed_at IS NOT NULL)
  );
ALTER TABLE public.tuition_interactions ADD CONSTRAINT chk_trial_fields_only_trial CHECK (
  interaction_type='TRIAL_LESSON' OR
  (trial_scheduled_at IS NULL AND trial_schedule_proposed_by_user_id IS NULL AND trial_schedule_actor_user_id IS NULL
   AND trial_schedule_confirmed_by_user_id IS NULL AND trial_schedule_confirmed_at IS NULL AND trial_outcome IS NULL
   AND trial_outcome_proposed IS NULL AND trial_outcome_proposed_by_user_id IS NULL
   AND trial_outcome_confirmer_user_id IS NULL AND trial_outcome_actor_user_id IS NULL AND trial_outcome_confirmed_at IS NULL)
);

-- A rescheduled trial may be confirmed by the original interaction reporter. The schedule-specific check
-- therefore replaces the legacy no-self-confirm check for trials while retaining it for ongoing tuition.
ALTER TABLE public.tuition_interactions DROP CONSTRAINT chk_interaction_no_self_confirm;
ALTER TABLE public.tuition_interactions ADD CONSTRAINT chk_interaction_no_self_confirm CHECK (
  confirmed_by_user_id IS NULL OR
  (interaction_type='TRIAL_LESSON' AND trial_schedule_confirmed_by_user_id=confirmed_by_user_id
   AND trial_schedule_confirmed_at=confirmed_at AND confirmed_by_user_id<>trial_schedule_proposed_by_user_id)
  OR (interaction_type<>'TRIAL_LESSON' AND confirmed_by_user_id<>reported_by_user_id)
);

-- Keep the existing confirmed-interactions view and review gate compatible: schedule confirmation remains in the
-- legacy confirmation columns; interaction_status changes to a terminal trial outcome only when both parties agree.
CREATE OR REPLACE FUNCTION public.fn_interaction_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status varchar; v_parent bigint; v_tutor bigint; v_actor bigint;
BEGIN
  SELECT o_status, o_parent_user, o_tutor_user INTO v_status, v_parent, v_tutor
    FROM public.fn_enquiry_parties(NEW.enquiry_id);
  IF TG_OP = 'INSERT' THEN
    IF v_status IS NULL OR v_status NOT IN ('Accepted','Closed') THEN
      RAISE EXCEPTION 'Interactions can be reported only on Accepted or Closed enquiries' USING ERRCODE='check_violation';
    END IF;
    IF NEW.reported_by_user_id NOT IN (v_parent, v_tutor) THEN
      RAISE EXCEPTION 'Reporter must be the parent or tutor of the enquiry' USING ERRCODE='check_violation';
    END IF;
    IF NEW.confirmed_by_user_id IS NOT NULL OR NEW.dispute_status <> 'None' THEN
      RAISE EXCEPTION 'New interactions must start unconfirmed and undisputed' USING ERRCODE='check_violation';
    END IF;
    IF NEW.interaction_type = 'TRIAL_LESSON' AND
       (v_status <> 'Accepted' OR NEW.reported_by_user_id NOT IN (v_parent,v_tutor) OR NEW.trial_scheduled_at IS NULL OR NEW.trial_scheduled_at <= statement_timestamp() OR NEW.trial_schedule_proposed_by_user_id <> NEW.reported_by_user_id
        OR NEW.trial_schedule_actor_user_id <> NEW.reported_by_user_id OR NEW.trial_schedule_confirmed_by_user_id IS NOT NULL
        OR NEW.trial_outcome IS NOT NULL OR NEW.trial_outcome_proposed IS NOT NULL) THEN
      RAISE EXCEPTION 'A trial must be scheduled on an Accepted enquiry by its schedule proposer' USING ERRCODE='check_violation';
    END IF;
  ELSE
    IF NEW.enquiry_id <> OLD.enquiry_id OR NEW.interaction_type <> OLD.interaction_type
       OR NEW.reported_by_user_id <> OLD.reported_by_user_id OR NEW.reported_at <> OLD.reported_at THEN
      RAISE EXCEPTION 'Enquiry, type and reporter of an interaction cannot change' USING ERRCODE='check_violation';
    END IF;
    IF NEW.interaction_type = 'TRIAL_LESSON' THEN
      IF OLD.trial_schedule_confirmed_at IS NOT NULL AND
         (NEW.trial_scheduled_at IS DISTINCT FROM OLD.trial_scheduled_at OR
          NEW.trial_schedule_proposed_by_user_id IS DISTINCT FROM OLD.trial_schedule_proposed_by_user_id OR
          NEW.trial_schedule_actor_user_id IS DISTINCT FROM OLD.trial_schedule_actor_user_id OR
          NEW.trial_schedule_confirmed_by_user_id IS DISTINCT FROM OLD.trial_schedule_confirmed_by_user_id OR
          NEW.trial_schedule_confirmed_at IS DISTINCT FROM OLD.trial_schedule_confirmed_at) THEN
        RAISE EXCEPTION 'A confirmed trial schedule is locked' USING ERRCODE='check_violation';
      END IF;
      IF OLD.trial_outcome IS NOT NULL AND
         (NEW.trial_outcome_proposed IS DISTINCT FROM OLD.trial_outcome_proposed OR
          NEW.trial_outcome_proposed_by_user_id IS DISTINCT FROM OLD.trial_outcome_proposed_by_user_id OR
          NEW.trial_outcome_confirmer_user_id IS DISTINCT FROM OLD.trial_outcome_confirmer_user_id OR
          NEW.trial_outcome_actor_user_id IS DISTINCT FROM OLD.trial_outcome_actor_user_id OR
          NEW.trial_outcome_confirmed_at IS DISTINCT FROM OLD.trial_outcome_confirmed_at) THEN
        RAISE EXCEPTION 'A confirmed trial outcome is immutable' USING ERRCODE='check_violation';
      END IF;
      IF NEW.trial_scheduled_at IS DISTINCT FROM OLD.trial_scheduled_at OR
         NEW.trial_schedule_proposed_by_user_id IS DISTINCT FROM OLD.trial_schedule_proposed_by_user_id THEN
        IF OLD.trial_schedule_confirmed_at IS NOT NULL OR NEW.trial_schedule_actor_user_id IS NULL OR NEW.trial_schedule_actor_user_id NOT IN (v_parent,v_tutor)
           OR NEW.trial_scheduled_at IS NULL OR NEW.trial_scheduled_at <= statement_timestamp() OR NEW.trial_schedule_proposed_by_user_id IS NULL
           OR NEW.trial_schedule_proposed_by_user_id <> NEW.trial_schedule_actor_user_id
           OR NEW.trial_schedule_confirmed_by_user_id IS NOT NULL OR NEW.trial_schedule_confirmed_at IS NOT NULL
           OR NEW.confirmed_by_user_id IS NOT NULL OR NEW.confirmed_at IS NOT NULL OR NEW.interaction_status<>'Scheduled'
           OR v_status<>'Accepted' THEN
          RAISE EXCEPTION 'Only a participant may replace an unconfirmed schedule on an Accepted enquiry' USING ERRCODE='check_violation';
        END IF;
      END IF;
      IF OLD.trial_outcome IS NOT NULL AND NEW.trial_outcome IS DISTINCT FROM OLD.trial_outcome THEN
        RAISE EXCEPTION 'A confirmed trial outcome is terminal' USING ERRCODE='check_violation';
      END IF;
      IF NEW.trial_outcome_proposed IS DISTINCT FROM OLD.trial_outcome_proposed OR
         NEW.trial_outcome_proposed_by_user_id IS DISTINCT FROM OLD.trial_outcome_proposed_by_user_id OR
         NEW.trial_outcome_confirmer_user_id IS DISTINCT FROM OLD.trial_outcome_confirmer_user_id OR
         NEW.trial_outcome_actor_user_id IS DISTINCT FROM OLD.trial_outcome_actor_user_id OR
         NEW.trial_outcome IS DISTINCT FROM OLD.trial_outcome THEN
        v_actor := NEW.trial_outcome_actor_user_id;
        IF NEW.trial_schedule_confirmed_at IS NULL OR v_actor IS NULL OR v_actor NOT IN (v_parent, v_tutor) OR NEW.trial_outcome IS NOT NULL AND OLD.trial_outcome IS NOT NULL THEN
          RAISE EXCEPTION 'A trial outcome requires a confirmed schedule and a participant action' USING ERRCODE='check_violation';
        END IF;
        IF OLD.trial_outcome_proposed IS NULL THEN
          IF NEW.trial_outcome_proposed IS NULL OR NEW.trial_outcome_proposed_by_user_id IS DISTINCT FROM v_actor
             OR NEW.trial_outcome_confirmer_user_id IS NULL OR NEW.trial_outcome_confirmer_user_id = v_actor
             OR NEW.trial_outcome IS NOT NULL OR NEW.trial_outcome_confirmed_at IS NOT NULL THEN
            RAISE EXCEPTION 'The first outcome must be proposed by a participant for the other to confirm' USING ERRCODE='check_violation';
          END IF;
        ELSIF v_actor <> OLD.trial_outcome_confirmer_user_id THEN
          RAISE EXCEPTION 'Only the other participant may confirm or replace the pending outcome' USING ERRCODE='check_violation';
        ELSIF NEW.trial_outcome_proposed = OLD.trial_outcome_proposed THEN
          IF NEW.trial_outcome IS DISTINCT FROM OLD.trial_outcome_proposed OR NEW.trial_outcome_confirmed_at IS NULL
             OR NEW.trial_outcome_confirmer_user_id IS DISTINCT FROM OLD.trial_outcome_confirmer_user_id
             OR NEW.trial_outcome_proposed_by_user_id IS DISTINCT FROM OLD.trial_outcome_proposed_by_user_id
             OR NEW.interaction_status IS DISTINCT FROM NEW.trial_outcome THEN
            RAISE EXCEPTION 'Matching outcome confirmation must finalize the pending outcome' USING ERRCODE='check_violation';
          END IF;
        ELSE
          IF NEW.trial_outcome_proposed IS NULL OR NEW.trial_outcome IS NOT NULL OR NEW.trial_outcome_proposed_by_user_id <> v_actor
             OR NEW.trial_outcome_confirmer_user_id <> OLD.trial_outcome_proposed_by_user_id THEN
            RAISE EXCEPTION 'A changed outcome must return to its previous reporter for confirmation' USING ERRCODE='check_violation';
          END IF;
        END IF;
      END IF;
      IF NEW.trial_schedule_confirmed_at IS DISTINCT FROM OLD.trial_schedule_confirmed_at AND NEW.trial_schedule_confirmed_at IS NOT NULL THEN
        IF OLD.trial_schedule_confirmed_at IS NOT NULL OR NEW.trial_schedule_confirmed_by_user_id NOT IN (v_parent,v_tutor)
           OR NEW.trial_schedule_confirmed_by_user_id = OLD.trial_schedule_proposed_by_user_id
           OR NEW.trial_schedule_actor_user_id IS DISTINCT FROM NEW.trial_schedule_confirmed_by_user_id
           OR NEW.confirmed_by_user_id IS DISTINCT FROM NEW.trial_schedule_confirmed_by_user_id
           OR NEW.confirmed_at IS DISTINCT FROM NEW.trial_schedule_confirmed_at THEN
          RAISE EXCEPTION 'Only the other participant may confirm the latest trial schedule' USING ERRCODE='check_violation';
        END IF;
      END IF;
      IF NEW.interaction_status IS DISTINCT FROM OLD.interaction_status AND
         (NEW.trial_outcome IS NULL OR NEW.interaction_status IS DISTINCT FROM NEW.trial_outcome) THEN
        RAISE EXCEPTION 'Trial interaction status follows only a mutually confirmed outcome' USING ERRCODE='check_violation';
      END IF;
    ELSIF OLD.confirmed_by_user_id IS NOT NULL THEN
      IF NEW.interaction_status <> OLD.interaction_status OR NEW.confirmed_by_user_id IS DISTINCT FROM OLD.confirmed_by_user_id
         OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at THEN
        RAISE EXCEPTION 'A confirmed interaction can only change its dispute status' USING ERRCODE='check_violation';
      END IF;
    ELSIF NEW.confirmed_by_user_id IS NOT NULL AND
          (NEW.confirmed_by_user_id NOT IN (v_parent,v_tutor) OR NEW.confirmed_by_user_id = OLD.reported_by_user_id) THEN
      RAISE EXCEPTION 'Interaction must be confirmed by the other party' USING ERRCODE='check_violation';
    END IF;
    IF NEW.dispute_status <> OLD.dispute_status AND NOT ((OLD.dispute_status='None' AND NEW.dispute_status='Disputed') OR (OLD.dispute_status='Disputed' AND NEW.dispute_status='Resolved')) THEN
      RAISE EXCEPTION 'Dispute status cannot change from % to %', OLD.dispute_status, NEW.dispute_status USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- The backend owns mutations; it cannot delete the historical pair evidence used by the admin counter.
REVOKE DELETE ON TABLE public.tuition_interactions FROM tutorlink_backend, tutorlink_api;

CREATE INDEX ix_trial_scheduled_pair ON public.tuition_interactions (enquiry_id)
  WHERE interaction_type='TRIAL_LESSON' AND trial_scheduled_at IS NOT NULL;

DO $postcondition$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.tuition_interactions'::regclass AND attname='trial_scheduled_at' AND NOT attisdropped)
     OR NOT has_table_privilege('tutorlink_backend','public.tuition_interactions','SELECT')
     OR has_table_privilege('tutorlink_backend','public.tuition_interactions','DELETE') THEN
    RAISE EXCEPTION 'Migration 008 postcondition failed';
  END IF;
END $postcondition$;
COMMIT;
