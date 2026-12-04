-- Test-only cancellation and lesson workflow subset. It is applied only after the isolated scratch-cluster
-- identity guard in conftest.py has passed and only inside the generated tutorlink_test_<hex> database.
-- Bodies model the corresponding production guards closely enough to exercise the real service and repository SQL.

CREATE TABLE public.student_profiles (
  student_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_profile_id bigint NOT NULL REFERENCES public.parent_profiles(parent_profile_id) ON DELETE RESTRICT,
  student_name varchar(150) NOT NULL
);

CREATE TABLE public.enquiries (
  enquiry_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_profile_id bigint NOT NULL REFERENCES public.parent_profiles(parent_profile_id) ON DELETE RESTRICT,
  student_id bigint NOT NULL REFERENCES public.student_profiles(student_id) ON DELETE RESTRICT,
  tutor_id bigint NOT NULL REFERENCES public.tutor_profiles(tutor_id) ON DELETE RESTRICT,
  message text NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending','Accepted','Declined','Cancelled','Closed')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_test_active_enquiry_pair ON public.enquiries(parent_profile_id, tutor_id)
  WHERE status IN ('Pending','Accepted');

CREATE TABLE public.enquiry_cancellation_requests (
  cancellation_request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enquiry_id bigint NOT NULL REFERENCES public.enquiries(enquiry_id) ON DELETE RESTRICT,
  requested_by_user_id bigint NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  responded_by_user_id bigint REFERENCES public.users(user_id) ON DELETE RESTRICT,
  reason text CHECK (reason IS NULL OR length(btrim(reason)) > 0),
  status varchar(20) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Confirmed','Rejected')),
  requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at timestamptz,
  CONSTRAINT chk_test_cancel_response_state CHECK (
    (status = 'Pending' AND responded_by_user_id IS NULL AND responded_at IS NULL)
    OR (status IN ('Confirmed','Rejected') AND responded_by_user_id IS NOT NULL AND responded_at IS NOT NULL)
  ),
  CONSTRAINT chk_test_cancel_no_self_response CHECK (
    responded_by_user_id IS NULL OR responded_by_user_id <> requested_by_user_id
  )
);
CREATE UNIQUE INDEX uq_cancel_one_pending ON public.enquiry_cancellation_requests(enquiry_id) WHERE status = 'Pending';

ALTER TABLE public.tuition_interactions
  ADD CONSTRAINT fk_test_ti_enquiry FOREIGN KEY (enquiry_id) REFERENCES public.enquiries(enquiry_id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_test_ti_reporter FOREIGN KEY (reported_by_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_test_ti_confirmer FOREIGN KEY (confirmed_by_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT,
  ADD CONSTRAINT chk_test_interaction_type_status CHECK (
    (interaction_type = 'TRIAL_LESSON' AND interaction_status IN ('Not Scheduled','Scheduled','Completed','Cancelled','Not Held'))
    OR (interaction_type = 'ONGOING_TUITION' AND interaction_status IN ('Not Started','Active','Completed','Stopped'))
  ),
  ADD CONSTRAINT chk_test_interaction_confirm_pair CHECK ((confirmed_by_user_id IS NULL) = (confirmed_at IS NULL)),
  ADD CONSTRAINT chk_interaction_no_self_confirm CHECK (
    confirmed_by_user_id IS NULL OR confirmed_by_user_id <> reported_by_user_id
  );

CREATE FUNCTION public.fn_enquiry_parties(p_enquiry_id bigint,
  OUT o_status varchar, OUT o_parent_user bigint, OUT o_tutor_user bigint)
RETURNS record LANGUAGE sql STABLE AS $function$
  SELECT e.status, pp.user_id, tp.user_id
    FROM public.enquiries e
    JOIN public.parent_profiles pp ON pp.parent_profile_id=e.parent_profile_id
    JOIN public.tutor_profiles tp ON tp.tutor_id=e.tutor_id
   WHERE e.enquiry_id=p_enquiry_id
$function$;

CREATE FUNCTION public.fn_test_enquiry_guard() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status <> 'Pending' THEN
      RAISE EXCEPTION 'New enquiries must start as Pending' USING ERRCODE='check_violation';
    END IF;
  ELSE
    IF NEW.parent_profile_id <> OLD.parent_profile_id OR NEW.student_id <> OLD.student_id OR NEW.tutor_id <> OLD.tutor_id THEN
      RAISE EXCEPTION 'Enquiry parties cannot change' USING ERRCODE='check_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
      (OLD.status='Pending' AND NEW.status IN ('Accepted','Declined','Cancelled')) OR
      (OLD.status='Accepted' AND NEW.status IN ('Closed','Cancelled'))
    ) THEN
      RAISE EXCEPTION 'Invalid enquiry status transition' USING ERRCODE='check_violation';
    END IF;
    IF OLD.status='Accepted' AND NEW.status='Cancelled' AND NOT EXISTS (
      SELECT 1 FROM public.enquiry_cancellation_requests
       WHERE enquiry_id=OLD.enquiry_id AND status='Confirmed'
    ) THEN
      RAISE EXCEPTION 'Accepted enquiry cancellation requires a confirmed request' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE FUNCTION public.fn_test_cancel_guard() RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE v_status varchar; v_parent bigint; v_tutor bigint;
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Cancellation requests are append-only' USING ERRCODE='restrict_violation';
  END IF;
  SELECT o_status,o_parent_user,o_tutor_user INTO v_status,v_parent,v_tutor
    FROM public.fn_enquiry_parties(NEW.enquiry_id);
  IF TG_OP='INSERT' THEN
    IF v_status IS DISTINCT FROM 'Accepted' OR NEW.status <> 'Pending' OR NEW.responded_by_user_id IS NOT NULL OR NEW.responded_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only a Pending cancellation request on an Accepted enquiry is allowed' USING ERRCODE='check_violation';
    END IF;
    IF NEW.requested_by_user_id NOT IN (v_parent,v_tutor) THEN
      RAISE EXCEPTION 'Cancellation requester must be an enquiry party' USING ERRCODE='check_violation';
    END IF;
  ELSE
    IF OLD.status <> 'Pending' OR NEW.status NOT IN ('Confirmed','Rejected')
       OR NEW.enquiry_id <> OLD.enquiry_id OR NEW.requested_by_user_id <> OLD.requested_by_user_id
       OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
      RAISE EXCEPTION 'Only one response may be recorded on a pending cancellation request' USING ERRCODE='check_violation';
    END IF;
    IF v_status IS DISTINCT FROM 'Accepted' OR NEW.responded_by_user_id NOT IN (v_parent,v_tutor)
       OR NEW.responded_by_user_id = NEW.requested_by_user_id OR NEW.responded_at IS NULL THEN
      RAISE EXCEPTION 'Response must come from the other party of the enquiry' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE FUNCTION public.fn_test_cancel_apply() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF OLD.status='Pending' AND NEW.status='Confirmed' THEN
    UPDATE public.enquiries SET status='Cancelled' WHERE enquiry_id=NEW.enquiry_id AND status='Accepted';
  END IF;
  RETURN NULL;
END $function$;

CREATE FUNCTION public.fn_interaction_guard() RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE v_status varchar; v_parent bigint; v_tutor bigint;
BEGIN
  SELECT o_status,o_parent_user,o_tutor_user INTO v_status,v_parent,v_tutor
    FROM public.fn_enquiry_parties(NEW.enquiry_id);
  IF TG_OP='INSERT' THEN
    IF v_status NOT IN ('Accepted','Closed') THEN
      RAISE EXCEPTION 'Interactions require an Accepted or Closed enquiry' USING ERRCODE='check_violation';
    END IF;
    IF NEW.reported_by_user_id NOT IN (v_parent,v_tutor) OR NEW.confirmed_by_user_id IS NOT NULL OR NEW.dispute_status <> 'None' THEN
      RAISE EXCEPTION 'Invalid interaction reporter or initial state' USING ERRCODE='check_violation';
    END IF;
  ELSE
    IF NEW.enquiry_id <> OLD.enquiry_id OR NEW.interaction_type <> OLD.interaction_type
       OR NEW.reported_by_user_id <> OLD.reported_by_user_id OR NEW.reported_at <> OLD.reported_at THEN
      RAISE EXCEPTION 'Interaction identity fields cannot change' USING ERRCODE='check_violation';
    END IF;
    IF OLD.confirmed_by_user_id IS NOT NULL AND
       (NEW.interaction_status <> OLD.interaction_status OR NEW.confirmed_by_user_id IS DISTINCT FROM OLD.confirmed_by_user_id
        OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at) THEN
      RAISE EXCEPTION 'A confirmed interaction cannot change status' USING ERRCODE='check_violation';
    END IF;
    IF OLD.confirmed_by_user_id IS NULL AND NEW.confirmed_by_user_id IS NOT NULL AND
       (NEW.confirmed_by_user_id NOT IN (v_parent,v_tutor) OR NEW.confirmed_by_user_id=OLD.reported_by_user_id) THEN
      RAISE EXCEPTION 'Only the other enquiry party may confirm' USING ERRCODE='check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE TRIGGER trg_test_enquiry_guard BEFORE INSERT OR UPDATE ON public.enquiries
  FOR EACH ROW EXECUTE FUNCTION public.fn_test_enquiry_guard();
CREATE TRIGGER trg_test_cancel_guard BEFORE INSERT OR DELETE OR UPDATE ON public.enquiry_cancellation_requests
  FOR EACH ROW EXECUTE FUNCTION public.fn_test_cancel_guard();
CREATE TRIGGER trg_test_cancel_apply AFTER UPDATE OF status ON public.enquiry_cancellation_requests
  FOR EACH ROW EXECUTE FUNCTION public.fn_test_cancel_apply();
CREATE TRIGGER trg_interaction_guard BEFORE INSERT OR UPDATE ON public.tuition_interactions
  FOR EACH ROW EXECUTE FUNCTION public.fn_interaction_guard();

GRANT SELECT, INSERT, UPDATE ON public.student_profiles, public.enquiries, public.enquiry_cancellation_requests TO tutorlink_backend_test;
GRANT EXECUTE ON FUNCTION public.fn_enquiry_parties(bigint) TO tutorlink_backend_test;
