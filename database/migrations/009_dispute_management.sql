-- Migration 009: durable TutorLink dispute cases, responses, evidence references, appeals and decisions.
-- Rehearse on an isolated branch/database before deployment. Do not apply ad hoc to production.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
BEGIN
  IF to_regclass('public.users') IS NULL OR to_regclass('public.enquiries') IS NULL
     OR to_regclass('public.tuition_interactions') IS NULL
     OR to_regprocedure('public.fn_enquiry_parties(bigint)') IS NULL
     OR to_regprocedure('public.assert_admin_user(bigint)') IS NULL
     OR to_regprocedure('public.fn_require_admin()') IS NULL
     OR to_regprocedure('public.fn_interaction_guard()') IS NULL THEN
    RAISE EXCEPTION 'Migration 009 precondition failed: expected current TutorLink parties, admin and interaction objects';
  END IF;
  IF to_regclass('public.disputes') IS NOT NULL OR to_regclass('public.dispute_responses') IS NOT NULL
     OR to_regclass('public.dispute_decisions') IS NOT NULL OR to_regclass('public.dispute_appeals') IS NOT NULL
     OR to_regclass('public.dispute_evidence') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 009 precondition failed: dispute objects already exist';
  END IF;
END $preflight$;

CREATE TABLE public.disputes (
  dispute_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enquiry_id bigint NOT NULL REFERENCES public.enquiries(enquiry_id) ON DELETE RESTRICT,
  interaction_id bigint REFERENCES public.tuition_interactions(interaction_id) ON DELETE RESTRICT,
  reporter_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  created_by_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  reason varchar(80) NOT NULL CHECK (length(btrim(reason)) > 0),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 5000),
  incident_at timestamptz NOT NULL,
  is_urgent_safety boolean NOT NULL DEFAULT false,
  status varchar(32) NOT NULL DEFAULT 'Open'
    CHECK (status IN ('Open','Awaiting other party','Under admin review','Resolved','Closed','Withdrawn')),
  response_deadline timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '3 days'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  withdrawn_at timestamptz,
  withdrawn_by_user_id bigint REFERENCES public.users(user_id) ON DELETE RESTRICT,
  CONSTRAINT ck_dispute_withdrawal_pair CHECK ((withdrawn_at IS NULL) = (withdrawn_by_user_id IS NULL))
);

CREATE TABLE public.dispute_responses (
  dispute_response_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispute_id bigint NOT NULL REFERENCES public.disputes(dispute_id) ON DELETE RESTRICT,
  responder_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  response_text text NOT NULL CHECK (length(btrim(response_text)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT uq_dispute_one_response UNIQUE (dispute_id)
);

CREATE TABLE public.dispute_evidence (
  dispute_evidence_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispute_id bigint NOT NULL REFERENCES public.disputes(dispute_id) ON DELETE RESTRICT,
  added_by_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 2048),
  label varchar(200) NOT NULL CHECK (length(btrim(label)) > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE public.dispute_appeals (
  dispute_appeal_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispute_id bigint NOT NULL UNIQUE REFERENCES public.disputes(dispute_id) ON DELETE RESTRICT,
  appellant_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE public.dispute_decisions (
  dispute_decision_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dispute_id bigint NOT NULL REFERENCES public.disputes(dispute_id) ON DELETE RESTRICT,
  appeal_id bigint UNIQUE REFERENCES public.dispute_appeals(dispute_appeal_id) ON DELETE RESTRICT,
  reviewer_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  outcome varchar(48) NOT NULL CHECK (outcome IN ('resolved_no_violation','resolved_warning_issued','resolved_account_action_taken','closed_insufficient_information','withdrawn')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 5000),
  decided_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE UNIQUE INDEX uq_dispute_initial_decision ON public.dispute_decisions(dispute_id) WHERE appeal_id IS NULL;
CREATE INDEX ix_disputes_status_updated ON public.disputes(status, updated_at DESC, dispute_id DESC);
CREATE INDEX ix_disputes_reporter ON public.disputes(reporter_user_id, created_at DESC);
CREATE INDEX ix_disputes_enquiry ON public.disputes(enquiry_id, created_at DESC);
CREATE INDEX ix_dispute_evidence_case ON public.dispute_evidence(dispute_id, created_at);
CREATE INDEX ix_dispute_decisions_case ON public.dispute_decisions(dispute_id, decided_at);
CREATE UNIQUE INDEX uq_dispute_one_open_per_enquiry ON public.disputes(enquiry_id)
  WHERE status IN ('Open','Awaiting other party','Under admin review');

CREATE FUNCTION public.fn_dispute_validate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_parent bigint; v_tutor bigint; v_enquiry bigint; v_incident timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'disputes' THEN
    SELECT o_parent_user, o_tutor_user INTO v_parent, v_tutor FROM public.fn_enquiry_parties(NEW.enquiry_id);
    IF v_parent IS NULL OR NEW.reporter_user_id NOT IN (v_parent,v_tutor) THEN
      RAISE EXCEPTION 'Dispute reporter must be an enquiry participant' USING ERRCODE='check_violation';
    END IF;
    IF NEW.interaction_id IS NOT NULL THEN
      SELECT enquiry_id, CASE WHEN interaction_type='TRIAL_LESSON' THEN trial_scheduled_at ELSE NULL END
        INTO v_enquiry, v_incident FROM public.tuition_interactions WHERE interaction_id=NEW.interaction_id;
      IF v_enquiry IS NULL OR v_enquiry<>NEW.enquiry_id THEN
        RAISE EXCEPTION 'Dispute interaction must belong to its enquiry' USING ERRCODE='foreign_key_violation';
      END IF;
      IF v_incident IS NOT NULL AND NEW.incident_at IS DISTINCT FROM v_incident THEN
        RAISE EXCEPTION 'Trial dispute incident time must match the scheduled session' USING ERRCODE='check_violation';
      END IF;
    END IF;
    IF NEW.incident_at > statement_timestamp() OR (NOT NEW.is_urgent_safety AND NEW.incident_at < statement_timestamp()-interval '7 days') THEN
      RAISE EXCEPTION 'Incident time cannot be in the future and standard disputes must be within seven days' USING ERRCODE='check_violation';
    END IF;
    IF TG_OP='INSERT' THEN
      IF NEW.created_by_user_id<>NEW.reporter_user_id THEN
        DECLARE v_role text; v_status text;
        BEGIN
          SELECT role,account_status INTO v_role,v_status FROM public.users WHERE user_id=NEW.created_by_user_id FOR UPDATE;
          IF v_role IS DISTINCT FROM 'admin' OR v_status IS DISTINCT FROM 'active' THEN
            RAISE EXCEPTION 'An active admin is required to create a report on behalf of a participant' USING ERRCODE='TL403';
          END IF;
        END;
      END IF;
      NEW.response_deadline := statement_timestamp()+interval '3 days';
      NEW.status := 'Open';
      RETURN NEW;
    END IF;
    IF NEW.enquiry_id IS DISTINCT FROM OLD.enquiry_id OR NEW.interaction_id IS DISTINCT FROM OLD.interaction_id
       OR NEW.reporter_user_id IS DISTINCT FROM OLD.reporter_user_id OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.incident_at IS DISTINCT FROM OLD.incident_at OR NEW.is_urgent_safety IS DISTINCT FROM OLD.is_urgent_safety
       OR NEW.response_deadline IS DISTINCT FROM OLD.response_deadline THEN
      RAISE EXCEPTION 'Dispute report details are immutable' USING ERRCODE='check_violation';
    END IF;
    IF NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at OR NEW.withdrawn_by_user_id IS DISTINCT FROM OLD.withdrawn_by_user_id THEN
      IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL OR NEW.withdrawn_by_user_id IS DISTINCT FROM OLD.reporter_user_id
         OR OLD.status NOT IN ('Open','Awaiting other party','Under admin review')
         OR (OLD.is_urgent_safety AND NEW.status IS DISTINCT FROM 'Under admin review')
         OR (NOT OLD.is_urgent_safety AND NEW.status IS DISTINCT FROM 'Withdrawn') THEN
        RAISE EXCEPTION 'Only the reporter may withdraw an active case; urgent safety cases remain under review' USING ERRCODE='check_violation';
      END IF;
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF OLD.status='Open' AND NEW.status='Awaiting other party' THEN
        NULL;
      ELSIF OLD.status='Awaiting other party' AND NEW.status='Under admin review' THEN
        IF NOT OLD.is_urgent_safety AND statement_timestamp()<OLD.response_deadline
           AND NOT EXISTS (SELECT 1 FROM public.dispute_responses WHERE dispute_id=OLD.dispute_id) THEN
          RAISE EXCEPTION 'The other party response window is still open' USING ERRCODE='check_violation';
        END IF;
      ELSIF NEW.status='Withdrawn' AND NOT OLD.is_urgent_safety AND NEW.withdrawn_by_user_id=OLD.reporter_user_id
            AND NEW.withdrawn_at IS NOT NULL THEN
        NULL;
      ELSIF NEW.status IN ('Resolved','Closed') THEN
        IF OLD.status IS DISTINCT FROM 'Under admin review' OR (
           NOT EXISTS (SELECT 1 FROM public.dispute_decisions WHERE dispute_id=OLD.dispute_id AND appeal_id IS NULL)
           AND NOT EXISTS (SELECT 1 FROM public.dispute_decisions d JOIN public.dispute_appeals a ON d.appeal_id=a.dispute_appeal_id
                           WHERE d.dispute_id=OLD.dispute_id AND a.dispute_id=OLD.dispute_id)) THEN
          RAISE EXCEPTION 'A durable admin decision is required to close a dispute' USING ERRCODE='check_violation';
        END IF;
      ELSIF NOT (OLD.status IN ('Resolved','Closed') AND NEW.status='Under admin review'
                 AND EXISTS (SELECT 1 FROM public.dispute_appeals a WHERE a.dispute_id=OLD.dispute_id
                             AND NOT EXISTS (SELECT 1 FROM public.dispute_decisions d WHERE d.appeal_id=a.dispute_appeal_id))) THEN
        RAISE EXCEPTION 'Invalid dispute state transition from % to %', OLD.status, NEW.status USING ERRCODE='check_violation';
      END IF;
    END IF;
    NEW.updated_at := statement_timestamp();
    RETURN NEW;
  END IF;
  SELECT d.enquiry_id, p.o_parent_user, p.o_tutor_user INTO v_enquiry, v_parent, v_tutor
    FROM public.disputes d CROSS JOIN LATERAL public.fn_enquiry_parties(d.enquiry_id) p WHERE d.dispute_id=NEW.dispute_id;
  IF v_enquiry IS NULL THEN RAISE EXCEPTION 'Dispute not found' USING ERRCODE='foreign_key_violation'; END IF;
  IF TG_TABLE_NAME='dispute_responses' THEN
    IF NEW.responder_user_id NOT IN (v_parent,v_tutor) THEN
      RAISE EXCEPTION 'Response author must be an enquiry participant' USING ERRCODE='check_violation';
    END IF;
  ELSIF TG_TABLE_NAME='dispute_evidence' THEN
    IF NEW.added_by_user_id NOT IN (v_parent,v_tutor)
       AND NOT EXISTS (SELECT 1 FROM public.users WHERE user_id=NEW.added_by_user_id AND role='admin' AND account_status='active') THEN
      RAISE EXCEPTION 'Evidence author must be an enquiry participant or active admin' USING ERRCODE='check_violation';
    END IF;
  ELSIF TG_TABLE_NAME='dispute_appeals' THEN
    IF NEW.appellant_user_id NOT IN (v_parent,v_tutor) THEN
      RAISE EXCEPTION 'Appeal author must be an enquiry participant' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.fn_dispute_response_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_dispute public.disputes%ROWTYPE; v_parent bigint; v_tutor bigint;
BEGIN
  SELECT * INTO v_dispute FROM public.disputes WHERE dispute_id=NEW.dispute_id FOR UPDATE;
  IF NOT FOUND OR v_dispute.status NOT IN ('Open','Awaiting other party','Under admin review') THEN
    RAISE EXCEPTION 'This dispute is no longer accepting responses' USING ERRCODE='check_violation';
  END IF;
  SELECT o_parent_user,o_tutor_user INTO v_parent,v_tutor FROM public.fn_enquiry_parties(v_dispute.enquiry_id);
  IF NEW.responder_user_id NOT IN (v_parent,v_tutor) OR NEW.responder_user_id=v_dispute.reporter_user_id THEN
    RAISE EXCEPTION 'Only the other enquiry participant may respond' USING ERRCODE='check_violation';
  END IF;
  IF statement_timestamp()>v_dispute.response_deadline THEN
    RAISE EXCEPTION 'The response deadline has passed' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.fn_dispute_appeal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_status text; v_reporter bigint; v_parent bigint; v_tutor bigint; v_decided timestamptz;
BEGIN
  SELECT status, reporter_user_id INTO v_status,v_reporter FROM public.disputes WHERE dispute_id=NEW.dispute_id FOR UPDATE;
  SELECT o_parent_user,o_tutor_user INTO v_parent,v_tutor FROM public.fn_enquiry_parties((SELECT enquiry_id FROM public.disputes WHERE dispute_id=NEW.dispute_id));
  SELECT decided_at INTO v_decided FROM public.dispute_decisions WHERE dispute_id=NEW.dispute_id AND appeal_id IS NULL;
  IF v_status NOT IN ('Resolved','Closed') OR v_decided IS NULL OR NEW.appellant_user_id NOT IN (v_parent,v_tutor)
     OR statement_timestamp()>v_decided+interval '7 days' THEN
    RAISE EXCEPTION 'Appeal is unavailable or outside the seven-day window' USING ERRCODE='check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.fn_dispute_decision_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_prior bigint; v_status text; v_deadline timestamptz; v_appeal_dispute bigint;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Dispute decisions are append-only' USING ERRCODE='check_violation'; END IF;
  IF NEW.outcome='withdrawn' THEN RAISE EXCEPTION 'Only the reporting party may withdraw a dispute' USING ERRCODE='check_violation'; END IF;
  SELECT status,response_deadline INTO v_status,v_deadline FROM public.disputes WHERE dispute_id=NEW.dispute_id FOR UPDATE;
  IF v_status IS DISTINCT FROM 'Under admin review' THEN
    RAISE EXCEPTION 'Dispute must be under admin review before a decision' USING ERRCODE='check_violation';
  END IF;
  IF statement_timestamp()<v_deadline AND NOT EXISTS (SELECT 1 FROM public.dispute_responses WHERE dispute_id=NEW.dispute_id) THEN
    RAISE EXCEPTION 'The other party response window is still open' USING ERRCODE='check_violation';
  END IF;
  IF NEW.appeal_id IS NOT NULL THEN
    SELECT dispute_id INTO v_appeal_dispute FROM public.dispute_appeals WHERE dispute_appeal_id=NEW.appeal_id;
    IF v_appeal_dispute IS DISTINCT FROM NEW.dispute_id THEN
      RAISE EXCEPTION 'Appeal does not belong to this dispute' USING ERRCODE='foreign_key_violation';
    END IF;
    SELECT reviewer_user_id INTO v_prior FROM public.dispute_decisions WHERE dispute_id=NEW.dispute_id AND appeal_id IS NULL;
    IF v_prior IS NULL OR v_prior=NEW.reviewer_user_id THEN
      RAISE EXCEPTION 'Appeal must be reviewed by a different active admin' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.fn_dispute_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'Dispute history records are append-only' USING ERRCODE='check_violation'; END $$;

CREATE FUNCTION public.fn_dispute_decision_apply() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_status text; v_is_appeal boolean;
BEGIN
  SELECT status INTO v_status FROM public.disputes WHERE dispute_id=NEW.dispute_id FOR UPDATE;
  v_is_appeal := NEW.appeal_id IS NOT NULL;
  IF v_is_appeal THEN
    UPDATE public.disputes SET status=CASE WHEN NEW.outcome='withdrawn' THEN 'Withdrawn' WHEN NEW.outcome LIKE 'resolved_%' THEN 'Resolved' ELSE 'Closed' END
     WHERE dispute_id=NEW.dispute_id AND status='Under admin review';
  ELSE
    IF v_status<>'Under admin review' THEN RAISE EXCEPTION 'Dispute must be under admin review before decision' USING ERRCODE='check_violation'; END IF;
    UPDATE public.disputes SET status=CASE WHEN NEW.outcome='withdrawn' THEN 'Withdrawn' WHEN NEW.outcome LIKE 'resolved_%' THEN 'Resolved' ELSE 'Closed' END
     WHERE dispute_id=NEW.dispute_id;
  END IF;
  RETURN NEW;
END $$;

-- The existing review gate reads tuition_interactions.dispute_status. Keep it synchronized with active cases.
-- Migration 008 allows only None->Disputed and Disputed->Resolved; this narrow source rewrite also permits
-- Resolved->Disputed when a valid appeal reopens a case and rejects manual state changes inconsistent with cases.
DO $compat$
DECLARE v_def text; v_new text;
BEGIN
  v_def := pg_get_functiondef('public.fn_interaction_guard()'::regprocedure);
  v_new := regexp_replace(v_def,
    'IF NEW\.dispute_status <> OLD\.dispute_status AND NOT \(\(OLD\.dispute_status=''None'' AND NEW\.dispute_status=''Disputed''\) OR \(OLD\.dispute_status=''Disputed'' AND NEW\.dispute_status=''Resolved''\)\) THEN\s+RAISE EXCEPTION ''Dispute status cannot change from % to %'', OLD\.dispute_status, NEW\.dispute_status USING ERRCODE=''check_violation'';\s+END IF;',
    'IF NEW.dispute_status IS DISTINCT FROM OLD.dispute_status AND NOT ((NEW.dispute_status=''Disputed'' AND EXISTS (SELECT 1 FROM public.disputes d WHERE d.interaction_id=NEW.interaction_id AND d.status IN (''Open'',''Awaiting other party'',''Under admin review''))) OR (NEW.dispute_status=''Resolved'' AND OLD.dispute_status=''Disputed'' AND NOT EXISTS (SELECT 1 FROM public.disputes d WHERE d.interaction_id=NEW.interaction_id AND d.status IN (''Open'',''Awaiting other party'',''Under admin review'')))) THEN RAISE EXCEPTION ''Dispute status must match an active case'' USING ERRCODE=''check_violation''; END IF;', 'g');
  IF v_new=v_def THEN RAISE EXCEPTION 'Migration 009 stopped: could not locate the expected dispute guard in fn_interaction_guard'; END IF;
  EXECUTE v_new;
END $compat$;

CREATE FUNCTION public.fn_dispute_sync_interaction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_interaction bigint; v_active boolean;
BEGIN
  IF TG_OP='DELETE' THEN v_interaction:=OLD.interaction_id; ELSE v_interaction:=NEW.interaction_id; END IF;
  IF v_interaction IS NULL THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
  SELECT EXISTS(SELECT 1 FROM public.disputes WHERE interaction_id=v_interaction AND status IN ('Open','Awaiting other party','Under admin review')) INTO v_active;
  UPDATE public.tuition_interactions SET dispute_status=CASE WHEN v_active THEN 'Disputed' ELSE 'Resolved' END
   WHERE interaction_id=v_interaction AND dispute_status IS DISTINCT FROM CASE WHEN v_active THEN 'Disputed' ELSE 'Resolved' END;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE TRIGGER trg_dispute_validate BEFORE INSERT OR UPDATE ON public.disputes FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_validate();
CREATE TRIGGER trg_dispute_response_validate BEFORE INSERT ON public.dispute_responses FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_validate();
CREATE TRIGGER trg_dispute_response_guard BEFORE INSERT ON public.dispute_responses FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_response_guard();
CREATE TRIGGER trg_dispute_evidence_validate BEFORE INSERT ON public.dispute_evidence FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_validate();
CREATE TRIGGER trg_dispute_appeal_validate BEFORE INSERT ON public.dispute_appeals FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_validate();
CREATE TRIGGER trg_dispute_appeal_guard BEFORE INSERT ON public.dispute_appeals FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_appeal_guard();
CREATE TRIGGER trg_dispute_decision_admin BEFORE INSERT ON public.dispute_decisions FOR EACH ROW EXECUTE FUNCTION public.fn_require_admin('reviewer_user_id');
CREATE TRIGGER trg_dispute_decision_validate BEFORE INSERT ON public.dispute_decisions FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_decision_guard();
CREATE TRIGGER trg_dispute_decision_immutable BEFORE UPDATE OR DELETE ON public.dispute_decisions FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_immutable();
CREATE TRIGGER trg_dispute_response_immutable BEFORE UPDATE OR DELETE ON public.dispute_responses FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_immutable();
CREATE TRIGGER trg_dispute_evidence_immutable BEFORE UPDATE OR DELETE ON public.dispute_evidence FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_immutable();
CREATE TRIGGER trg_dispute_appeal_immutable BEFORE UPDATE OR DELETE ON public.dispute_appeals FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_immutable();
CREATE TRIGGER trg_dispute_decision_apply AFTER INSERT ON public.dispute_decisions FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_decision_apply();
CREATE TRIGGER trg_dispute_sync_interaction AFTER INSERT OR UPDATE OF status OR DELETE ON public.disputes FOR EACH ROW EXECUTE FUNCTION public.fn_dispute_sync_interaction();

REVOKE ALL ON public.disputes, public.dispute_responses, public.dispute_evidence, public.dispute_appeals, public.dispute_decisions FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_dispute_validate(), public.fn_dispute_response_guard(), public.fn_dispute_appeal_guard(),
  public.fn_dispute_decision_guard(), public.fn_dispute_immutable(), public.fn_dispute_decision_apply(),
  public.fn_dispute_sync_interaction() FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.disputes TO tutorlink_backend;
GRANT SELECT, INSERT ON public.dispute_responses, public.dispute_evidence, public.dispute_appeals, public.dispute_decisions TO tutorlink_backend;
GRANT USAGE, SELECT ON SEQUENCE public.disputes_dispute_id_seq, public.dispute_responses_dispute_response_id_seq,
  public.dispute_evidence_dispute_evidence_id_seq, public.dispute_appeals_dispute_appeal_id_seq,
  public.dispute_decisions_dispute_decision_id_seq TO tutorlink_backend;
REVOKE UPDATE, DELETE ON public.dispute_responses, public.dispute_evidence, public.dispute_appeals, public.dispute_decisions FROM tutorlink_backend;

DO $postcondition$
BEGIN
  IF NOT has_table_privilege('tutorlink_backend','public.disputes','SELECT,INSERT,UPDATE')
     OR has_table_privilege('tutorlink_backend','public.dispute_decisions','UPDATE')
     OR has_table_privilege('tutorlink_backend','public.dispute_decisions','DELETE') THEN
    RAISE EXCEPTION 'Migration 009 postcondition failed: dispute grants are not least-privilege';
  END IF;
END $postcondition$;
COMMIT;
