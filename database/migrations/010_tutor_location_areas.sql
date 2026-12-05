-- Migration 010: dependent Service Area / Locality / Specific Area fields per in-person teaching mode.
-- Rehearse on the testing branch first. Deploy together with the matching application code.
-- tutor_service_areas and tutor_profiles.home_locality_id are kept untouched as the legacy record.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tutorlink_owner') THEN
    SET LOCAL ROLE tutorlink_owner;
  END IF;
END $role$;

DO $preflight$
BEGIN
  IF to_regclass('public.localities') IS NULL OR to_regclass('public.tutor_service_areas') IS NULL THEN
    RAISE EXCEPTION 'Migration 010 precondition failed: expected location tables';
  END IF;
  IF to_regclass('public.tutor_location_areas') IS NOT NULL OR to_regclass('public.service_areas') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 010 precondition failed: objects already exist';
  END IF;
END $preflight$;

-- Original definitions, used by the rollback.
CREATE TABLE public.migration_010_backup (name text PRIMARY KEY, definition text NOT NULL);
INSERT INTO public.migration_010_backup
SELECT f, pg_get_functiondef(f::regprocedure) FROM unnest(ARRAY[
  'public.get_reference_data()', 'public.get_tutor_profile_for_edit(bigint)', 'public.get_tutor_dashboard(bigint)',
  'public.get_public_tutor_profile(bigint)', 'public.fn_tutor_profile_guard()',
  'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)']) f;
INSERT INTO public.migration_010_backup
VALUES ('view', 'CREATE OR REPLACE VIEW public.public_tutor_search AS ' || pg_get_viewdef('public.public_tutor_search'::regclass));

CREATE TABLE public.service_areas (
  service_area varchar(100) PRIMARY KEY,
  sort_order smallint NOT NULL UNIQUE
);

ALTER TABLE public.localities ADD COLUMN is_listed boolean NOT NULL DEFAULT false;
ALTER TABLE public.localities ADD CONSTRAINT uq_localities_id_city UNIQUE (locality_id, city);

-- Approved list, exactly as supplied.
CREATE TABLE public.approved_010 (sort_order smallint, service_area text, names text[]);
INSERT INTO approved_010 VALUES
(1, 'Mumbai', ARRAY['Dahisar East','Dahisar West','Borivali East','Borivali West','Kandivali East','Kandivali West','Malad East','Malad West','Goregaon East','Goregaon West','Jogeshwari East','Jogeshwari West','Andheri East','Andheri West','Vile Parle East','Vile Parle West','Santacruz East','Santacruz West','Khar East','Khar West','Bandra East','Bandra West','Mahim','Mulund East','Mulund West','Bhandup East','Bhandup West','Kanjurmarg','Vikhroli','Ghatkopar East','Ghatkopar West','Powai','Kurla East','Kurla West','Chembur','Govandi','Mankhurd','Trombay','Sion','Matunga','Dadar East','Dadar West','Wadala','Antop Hill','Parel','Lower Parel','Worli','Prabhadevi','Byculla','Mazgaon','Agripada','Tardeo','Grant Road','Malabar Hill','Fort','Colaba','Churchgate','Marine Lines']),
(2, 'Thane', ARRAY['Thane West','Thane East','Ghodbunder Road','Majiwada','Manpada','Wagle Estate','Vartak Nagar','Lokmanya Nagar','Naupada','Kopri','Uthalsar','Pokhran Road','Kolshet','Kalwa','Mumbra','Diva','Kausa']),
(3, 'Mira-Bhayandar', ARRAY['Mira Road East','Mira Road West','Bhayandar East','Bhayandar West','Kashimira','Uttan','Navghar','Rai-Murdha']),
(4, 'Kalyan-Dombivli', ARRAY['Kalyan West','Kalyan East','Dombivli East','Dombivli West','Dombivli MIDC','Shahad','Khadakpada','Aadharwadi','Thakurli','Kopar','Manpada','Sagaon','Palava','Nilje']),
(5, 'Navi Mumbai', ARRAY['Airoli','Ghansoli','Kopar Khairane','Vashi','Sanpada','Juinagar','Nerul','Seawoods','CBD Belapur','Kharghar','Kamothe','New Panvel','Kalamboli','Ulwe','Dronagiri','Taloja']),
(6, 'Ulhasnagar', ARRAY['Ulhasnagar Camp 1–2','Ulhasnagar Camp 3','Ulhasnagar Camp 4','Ulhasnagar Camp 5']),
(7, 'Bhiwandi-Nizampur', ARRAY['Bhiwandi','Nizampur','Gauripada','Narpoli','Nagaon','Chavindra','Pogaon','Kaneri','Kamatghar','Fene','Temghar','Bhadwad']),
(8, 'Vasai-Virar', ARRAY['Vasai East','Vasai West','Vasai Road East','Vasai Road West','Naigaon East','Naigaon West','Nalasopara East','Nalasopara West','Virar East','Virar West','Navghar-Manikpur','Waliv','Pelhar','Chandansar','Achole']),
(9, 'Panvel', ARRAY['Panvel','New Panvel','Khanda Colony','Kalundre','Navade','Roadpali','Pushpak']),
(10, 'Ambernath', ARRAY['Ambernath East','Ambernath West','Kansai','Chikhloli','Palegaon','Javsai','Morivali','MIDC / Anand Nagar']),
(11, 'Alibag', ARRAY['Alibag','Varsoli','Chendhare','Kurul','Koliwada','Shribag','Vidya Nagar','Choul','Nagaon','Akshi','Kihim','Revdanda']),
(12, 'Palghar', ARRAY['Palghar East','Palghar West','Palghar Station','Mahim','Tembhode','Navali','Shirgaon','Satpati','Boisar','Saphale']);

INSERT INTO public.service_areas SELECT service_area, sort_order FROM approved_010;
INSERT INTO public.migration_010_backup
SELECT 'max_locality_id', coalesce(max(locality_id), 0)::text FROM public.localities;
INSERT INTO public.localities (locality_name, city, is_listed)
SELECT n, a.service_area, true FROM approved_010 a CROSS JOIN LATERAL unnest(a.names) n
ON CONFLICT (locality_name, city) DO UPDATE SET is_listed = true;

CREATE TABLE public.tutor_location_areas (
  tutor_id bigint NOT NULL REFERENCES public.tutor_profiles(tutor_id) ON DELETE CASCADE,
  mode varchar(10) NOT NULL CHECK (mode IN ('home', 'tutor_home')),
  service_area varchar(100) NOT NULL REFERENCES public.service_areas(service_area) ON DELETE RESTRICT,
  locality_id bigint,
  specific_area varchar(200) CHECK (length(btrim(specific_area)) > 0),
  PRIMARY KEY (tutor_id, mode, service_area),
  CONSTRAINT fk_tla_locality_in_area FOREIGN KEY (locality_id, service_area)
    REFERENCES public.localities(locality_id, city) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_tla_one_tutor_home ON public.tutor_location_areas(tutor_id) WHERE mode = 'tutor_home';
CREATE INDEX ix_tla_search ON public.tutor_location_areas(mode, service_area, locality_id);
CREATE INDEX ix_tla_locality ON public.tutor_location_areas(locality_id) WHERE locality_id IS NOT NULL;

-- Carry over: keep a Locality only when the tutor has exactly one in that area and it is on the approved list.
INSERT INTO public.tutor_location_areas (tutor_id, mode, service_area, locality_id)
SELECT sa.tutor_id, 'home', l.city,
       CASE WHEN count(*) = 1 AND bool_and(l.is_listed) THEN min(l.locality_id) END
  FROM public.tutor_service_areas sa
  JOIN public.localities l ON l.locality_id = sa.locality_id
  JOIN public.service_areas s ON s.service_area = l.city
 GROUP BY sa.tutor_id, l.city;
INSERT INTO public.tutor_location_areas (tutor_id, mode, service_area, locality_id)
SELECT tp.tutor_id, 'tutor_home', l.city, CASE WHEN l.is_listed THEN l.locality_id END
  FROM public.tutor_profiles tp
  JOIN public.localities l ON l.locality_id = tp.home_locality_id
  JOIN public.service_areas s ON s.service_area = l.city
 WHERE tp.offers_tutor_home_tuition;

-- The Locality is now optional. "Tutor home needs a Service Area" is enforced by the API and the publication guard.
ALTER TABLE public.tutor_profiles DROP CONSTRAINT chk_tutor_home_locality_required;

-- A published tutor who changes where their home is goes back to review (as home_locality_id changes did).
CREATE FUNCTION public.fn_tutor_home_area_review() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_old public.tutor_location_areas%ROWTYPE; v_new public.tutor_location_areas%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN v_new := NEW; END IF;
  IF (v_old.mode = 'tutor_home' OR v_new.mode = 'tutor_home')
     AND (v_old.mode, v_old.service_area, v_old.locality_id)
         IS DISTINCT FROM (v_new.mode, v_new.service_area, v_new.locality_id) THEN
    UPDATE public.tutor_profiles SET profile_status = 'pending_review'
     WHERE tutor_id = coalesce(v_new.tutor_id, v_old.tutor_id)
       AND profile_status = 'published' AND offers_tutor_home_tuition;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_tutor_home_area_review AFTER INSERT OR UPDATE OR DELETE ON public.tutor_location_areas
  FOR EACH ROW EXECUTE FUNCTION public.fn_tutor_home_area_review();

-- Same columns as before. Without a Locality, the name shown is the Service Area. Specific Area is never public.
CREATE OR REPLACE VIEW public.public_tutor_search AS
 SELECT tp.tutor_id, u.full_name, tp.bio, tp.qualifications_summary, tp.experience_years, tp.photo_url,
    tp.offers_home_tuition, tp.offers_online_tuition, tp.time_zone,
    (r.review_count)::integer AS review_count, r.avg_rating, tp.offers_tutor_home_tuition,
    CASE WHEN tp.offers_tutor_home_tuition THEN h.locality_id END AS home_locality_id,
    CASE WHEN tp.offers_tutor_home_tuition THEN coalesce(hl.locality_name, h.service_area::varchar(120)) END::character varying AS home_locality_name
   FROM public.tutor_profiles tp
     JOIN public.users u ON u.user_id = tp.user_id
     LEFT JOIN public.tutor_location_areas h ON h.tutor_id = tp.tutor_id AND h.mode = 'tutor_home'
     LEFT JOIN public.localities hl ON hl.locality_id = h.locality_id
     LEFT JOIN LATERAL (SELECT count(*) AS review_count, round(avg(rv.rating), 2) AS avg_rating
           FROM public.reviews rv
             JOIN public.confirmed_tuition_interactions ci ON ci.interaction_id = rv.interaction_id
          WHERE rv.tutor_id = tp.tutor_id AND rv.moderation_status = 'visible') r ON true
  WHERE tp.profile_status = 'published' AND u.account_status = 'active';

-- Targeted rewrites of the existing functions. Any pattern that does not match aborts the whole migration.
CREATE FUNCTION public.migration_010_patch(p_fn text, p_pattern text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_def text; v_out text;
BEGIN
  v_def := replace(pg_get_functiondef(p_fn::regprocedure), chr(13), '');
  v_out := regexp_replace(v_def, p_pattern, p_new);
  IF v_out = v_def THEN RAISE EXCEPTION 'Migration 010: pattern not found in %: %', p_fn, p_pattern; END IF;
  EXECUTE v_out;
END $$;

DO $patch$
DECLARE
  guard constant text := 'public.fn_tutor_profile_guard()';
  dash  constant text := 'public.get_tutor_dashboard(bigint)';
  edit  constant text := 'public.get_tutor_profile_for_edit(bigint)';
  pub   constant text := 'public.get_public_tutor_profile(bigint)';
  ref   constant text := 'public.get_reference_data()';
  srch  constant text := 'public.search_tutors(text,bigint,bigint,bigint,bigint,bigint,numeric)';
BEGIN
  PERFORM public.migration_010_patch(guard, '\s+OR \(NEW\.offers_tutor_home_tuition\s+AND NEW\.home_locality_id IS DISTINCT FROM OLD\.home_locality_id\)', '');
  PERFORM public.migration_010_patch(guard, 'FROM tutor_service_areas WHERE tutor_id = NEW\.tutor_id\)',
    $r$FROM tutor_location_areas WHERE tutor_id = NEW.tutor_id AND mode = 'home')$r$);
  PERFORM public.migration_010_patch(guard, 'SELECT is_active INTO v_loc_active FROM localities WHERE locality_id = NEW\.home_locality_id;\s+IF v_loc_active IS DISTINCT FROM TRUE THEN',
    $r$IF NOT EXISTS (SELECT 1 FROM tutor_location_areas WHERE tutor_id = NEW.tutor_id AND mode = 'tutor_home') THEN$r$);
  PERFORM public.migration_010_patch(guard, 'active home locality \(tutor home tuition\)', 'service area (tutor home tuition)');

  PERFORM public.migration_010_patch(dash, 'FROM tutor_service_areas WHERE tutor_id = v_t\)',
    $r$FROM tutor_location_areas WHERE tutor_id = v_t AND mode = 'home')$r$);
  PERFORM public.migration_010_patch(dash, 'SELECT is_active INTO v_loc_active FROM localities WHERE locality_id = tp\.home_locality_id;\s+IF v_loc_active IS DISTINCT FROM TRUE THEN',
    $r$IF NOT EXISTS (SELECT 1 FROM tutor_location_areas WHERE tutor_id = v_t AND mode = 'tutor_home') THEN$r$);
  PERFORM public.migration_010_patch(dash, 'active home locality \(tutor home tuition\)', 'service area (tutor home tuition)');

  PERFORM public.migration_010_patch(edit, $p$'service_area_locality_ids',[^;]*FROM tutor_service_areas WHERE tutor_id = v_t\),$p$,
    $r$'student_home_areas', (SELECT coalesce(jsonb_agg(jsonb_build_object('service_area', service_area,
          'locality_id', locality_id, 'specific_area', specific_area) ORDER BY service_area), '[]'::jsonb)
        FROM tutor_location_areas WHERE tutor_id = v_t AND mode = 'home'),
      'tutor_home_area', (SELECT jsonb_build_object('service_area', service_area,
          'locality_id', locality_id, 'specific_area', specific_area)
        FROM tutor_location_areas WHERE tutor_id = v_t AND mode = 'tutor_home'),$r$);

  PERFORM public.migration_010_patch(pub, $p$'service_areas', CASE .*ELSE '\[\]'::jsonb END,\s+'availability'$p$,
    $r$'service_areas', CASE WHEN (v->>'offers_home_tuition')::boolean THEN
        (SELECT coalesce(jsonb_agg(jsonb_build_object('locality_id', l.locality_id,
            'locality_name', coalesce(l.locality_name, a.service_area), 'city', a.service_area)
            ORDER BY a.service_area), '[]'::jsonb)
           FROM tutor_location_areas a LEFT JOIN localities l ON l.locality_id = a.locality_id
          WHERE a.tutor_id = p_tutor_id AND a.mode = 'home')
      ELSE '[]'::jsonb END,
    'availability'$r$);

  PERFORM public.migration_010_patch(ref, $p$'localities', \(SELECT$p$,
    $r$'service_areas', (SELECT coalesce(jsonb_agg(service_area ORDER BY sort_order), '[]'::jsonb) FROM service_areas),
    'localities', (SELECT$r$);
  PERFORM public.migration_010_patch(ref, $p$'locality_name', locality_name, 'city', city\)$p$,
    $r$'locality_name', locality_name, 'city', city, 'is_listed', is_listed)$r$);

  PERFORM public.migration_010_patch(srch, 'RETURN QUERY',
    $r$IF p_mode = 'home' THEN
    SELECT l.city INTO v_city FROM localities l WHERE l.locality_id = p_locality_id;
  END IF;

  RETURN QUERY$r$);
  PERFORM public.migration_010_patch(srch, 'SELECT 1 FROM tutor_service_areas sa\s+WHERE sa\.tutor_id = v\.tutor_id AND sa\.locality_id = p_locality_id',
    $r$SELECT 1 FROM tutor_location_areas sa WHERE sa.tutor_id = v.tutor_id AND sa.mode = 'home'
                          AND sa.service_area = v_city AND (sa.locality_id IS NULL OR sa.locality_id = p_locality_id)$r$);
  PERFORM public.migration_010_patch(srch, 'd\.distance_km IS NOT NULL AND d\.distance_km <= p_max_distance_km',
    $r$(d.distance_km <= p_max_distance_km OR (v.home_locality_id IS NULL AND EXISTS (
                 SELECT 1 FROM tutor_location_areas ta WHERE ta.tutor_id = v.tutor_id
                    AND ta.mode = 'tutor_home' AND ta.service_area = v_city)))$r$);
END $patch$;

-- Helpers are not kept (no TEMP privilege is needed anywhere in this migration).
DROP FUNCTION public.migration_010_patch(text, text, text);
DROP TABLE public.approved_010;

REVOKE ALL ON public.service_areas, public.tutor_location_areas, public.migration_010_backup FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_tutor_home_area_review() FROM PUBLIC;
GRANT SELECT ON public.service_areas TO tutorlink_backend;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tutor_location_areas TO tutorlink_backend;
COMMIT;
