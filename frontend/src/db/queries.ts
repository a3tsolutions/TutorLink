/**
 * Read models that mirror the database views:
 *   public_tutor_search, public_tutor_offerings, public_tutor_fee_options, public_tutor_reviews, confirmed_tuition_interactions
 * plus search_tutors(p_mode, p_locality_id, p_subject_id, p_board_id, p_grade_id, p_language_id).
 *
 * v4: what a tutor teaches lives ONLY in db.tutor_offerings. TutorView.subjects / boards / grades are
 * DERIVED display lists; never use them to decide a match (use matchesOffering / the offering rows).
 */
import type {
  DB, EducationBoard, EducationLevel, FeeUnit, Grade, Language, ProfileStatus, Subject, TeachingMode,
  TutorAvailability, TutorFeeOption, TutorOffering, VerificationStatus, AccountStatus, DemoArea,
} from './schema'

export interface FeeOptionView extends TutorFeeOption { subject_name: string }
export interface PublicReview { review_id: number; tutor_id: number; rating: number; review_text: string | null; created_at: string }

/** Public shape of an area: Service Area (city), optional Locality, optional Specific Area. Without a Locality the name repeats the Service Area. */
export interface AreaView { locality_id: number | null; locality_name: string; city: string; specific_area: string | null }
const areaView = (db: DB, a: DemoArea): AreaView => ({
  locality_id: a.locality_id, locality_name: db.localities.find((l) => l.locality_id === a.locality_id)?.locality_name ?? a.service_area, city: a.service_area, specific_area: a.specific_area,
})

export interface TutorView {
  tutor_id: number
  user_id: number
  full_name: string
  bio: string | null
  qualifications_summary: string
  experience_years: number
  photo_url: string | null
  offers_home_tuition: boolean
  offers_online_tuition: boolean
  offers_tutor_home_tuition: boolean
  /** Where the tutor teaches from home, if recorded */
  home_locality: AreaView | null
  profile_status: ProfileStatus
  account_status: AccountStatus
  time_zone: string
  /** Canonical: one row per board + class + subject. */
  offerings: TutorOffering[]
  /** Derived from offerings, for display only. */
  subjects: Subject[]
  boards: EducationBoard[]
  grades: Grade[]
  localities: AreaView[]
  languages: Language[]
  fee_options: FeeOptionView[]
  availability: TutorAvailability[]
  review_count: number
  avg_rating: number | null
  identity_status: VerificationStatus | null
  qualification_status: VerificationStatus | null
  is_public: boolean
}

// ---------- offerings ----------
export interface OfferingFilter { board_id?: number | null; grade_id?: number | null; subject_id?: number | null }

/** True when ONE offering row satisfies every given filter (board, class and subject together). */
export const matchesOffering = (offerings: TutorOffering[], f: OfferingFilter) =>
  offerings.some((o) => (!f.board_id || o.board_id === f.board_id) && (!f.grade_id || o.grade_id === f.grade_id) && (!f.subject_id || o.subject_id === f.subject_id))

export const levelOfGrade = (db: Pick<DB, 'grades'>, grade_id: number): EducationLevel | undefined => db.grades.find((g) => g.grade_id === grade_id)?.education_level

/** subject_levels: is this subject taught at this education level? */
export const subjectAtLevel = (db: Pick<DB, 'subject_levels'>, subject_id: number, level: EducationLevel) =>
  db.subject_levels.some((s) => s.subject_id === subject_id && s.education_level === level)

/** list_subjects_for_level(level) */
export const subjectsForLevel = (db: Pick<DB, 'subjects' | 'subject_levels'>, level: EducationLevel) =>
  db.subjects.filter((s) => s.is_active && subjectAtLevel(db, s.subject_id, level))

/** Grades of one education level, ordered. */
export const gradesForLevel = (db: Pick<DB, 'grades'>, level: EducationLevel) =>
  db.grades.filter((g) => g.education_level === level).sort((a, b) => a.sort_order - b.sort_order)

/**
 * get_tutor_offering_rows equivalent: rows grouped for display and editing.
 * Rows with the same board, level and class run are shown together with their subjects.
 */
export interface OfferingGroup {
  key: string
  board_id: number
  level: EducationLevel
  from_grade_id: number
  to_grade_id: number
  subject_ids: number[]
}

export function groupOfferings(db: Pick<DB, 'grades'>, rows: TutorOffering[]): OfferingGroup[] {
  const grade = new Map(db.grades.map((g) => [g.grade_id, g]))
  // 1) per board + subject: contiguous class runs inside one level
  const runs = new Map<string, { board_id: number; subject_id: number; level: EducationLevel; from: Grade; to: Grade }[]>()
  const byBS = new Map<string, TutorOffering[]>()
  for (const o of rows) byBS.set(`${o.board_id}:${o.subject_id}`, [...(byBS.get(`${o.board_id}:${o.subject_id}`) ?? []), o])
  for (const [k, list] of byBS) {
    const gs = list.map((o) => grade.get(o.grade_id)).filter((g): g is Grade => !!g).sort((a, b) => a.sort_order - b.sort_order)
    const out: { board_id: number; subject_id: number; level: EducationLevel; from: Grade; to: Grade }[] = []
    for (const g of gs) {
      const last = out.at(-1)
      if (last && last.level === g.education_level && g.sort_order === last.to.sort_order + 1) last.to = g
      else out.push({ board_id: list[0].board_id, subject_id: list[0].subject_id, level: g.education_level, from: g, to: g })
    }
    runs.set(k, out)
  }
  // 2) merge subjects that share board + level + exact class run
  const groups = new Map<string, OfferingGroup>()
  for (const list of runs.values()) for (const r of list) {
    const key = `${r.board_id}:${r.level}:${r.from.grade_id}-${r.to.grade_id}`
    const g = groups.get(key)
    if (g) g.subject_ids.push(r.subject_id)
    else groups.set(key, { key, board_id: r.board_id, level: r.level, from_grade_id: r.from.grade_id, to_grade_id: r.to.grade_id, subject_ids: [r.subject_id] })
  }
  const order = (g: OfferingGroup) => grade.get(g.from_grade_id)?.sort_order ?? 0
  return [...groups.values()].sort((a, b) => a.board_id - b.board_id || order(a) - order(b))
}

const pick = <T, K extends keyof T>(rows: T[], key: K, ids: Set<unknown>) => rows.filter((r) => ids.has(r[key]))

/** confirmed_tuition_interactions view */
export const confirmedInteractions = (db: DB) => db.tuition_interactions.filter((i) => i.confirmed_by_user_id && i.dispute_status !== 'Disputed')

/** public_tutor_reviews view (without the published filter, applied by callers via is_public) */
export function publicReviews(db: DB, tutor_id: number): PublicReview[] {
  const confirmed = new Set(confirmedInteractions(db).map((i) => i.interaction_id))
  return db.reviews
    .filter((r) => r.tutor_id === tutor_id && r.moderation_status === 'visible' && confirmed.has(r.interaction_id))
    .map(({ review_id, tutor_id, rating, review_text, created_at }) => ({ review_id, tutor_id, rating, review_text, created_at }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export function tutorView(db: DB, tutor_id: number): TutorView | undefined {
  const t = db.tutor_profiles.find((x) => x.tutor_id === tutor_id)
  if (!t) return undefined
  const u = db.users.find((x) => x.user_id === t.user_id)!
  const ids = <R extends { tutor_id: number }, K extends keyof R>(rows: R[], key: K) => new Set(rows.filter((r) => r.tutor_id === tutor_id).map((r) => r[key]))
  const offerings = db.tutor_offerings.filter((o) => o.tutor_id === tutor_id)
  const reviews = publicReviews(db, tutor_id)
  const latest = (type: 'identity' | 'qualification') => db.verification_records.filter((v) => v.tutor_id === tutor_id && v.verification_type === type).at(-1)?.status ?? null
  return {
    tutor_id, user_id: t.user_id, full_name: u.full_name, bio: t.bio, qualifications_summary: t.qualifications_summary,
    experience_years: t.experience_years, photo_url: t.photo_url, offers_home_tuition: t.offers_home_tuition, offers_online_tuition: t.offers_online_tuition,
    offers_tutor_home_tuition: t.offers_tutor_home_tuition,
    home_locality: t.tutor_home_area ? areaView(db, t.tutor_home_area) : null,
    profile_status: t.profile_status, account_status: u.account_status, time_zone: t.time_zone,
    offerings,
    subjects: pick(db.subjects, 'subject_id', new Set(offerings.map((o) => o.subject_id))).filter((s) => s.is_active),
    boards: pick(db.education_boards, 'board_id', new Set(offerings.map((o) => o.board_id))),
    grades: pick(db.grades, 'grade_id', new Set(offerings.map((o) => o.grade_id))).sort((a, b) => a.sort_order - b.sort_order),
    localities: db.tutor_service_areas.filter((a) => a.tutor_id === tutor_id).map((a) => areaView(db, a)),
    languages: pick(db.languages, 'language_id', ids(db.tutor_teaching_languages, 'language_id')),
    fee_options: db.tutor_fee_options
      .filter((f) => f.tutor_id === tutor_id && f.is_active)
      .map((f) => ({ ...f, subject_name: db.subjects.find((s) => s.subject_id === f.subject_id)?.subject_name ?? '' })),
    availability: db.tutor_availability.filter((a) => a.tutor_id === tutor_id && a.is_active)
      .sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time)),
    review_count: reviews.length,
    avg_rating: reviews.length ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 100) / 100 : null,
    identity_status: latest('identity'),
    qualification_status: latest('qualification'),
    is_public: t.profile_status === 'published' && u.account_status === 'active',
  }
}

/** public_tutor_search view */
export const publicTutors = (db: DB) => db.tutor_profiles.map((t) => tutorView(db, t.tutor_id)!).filter((t) => t.is_public)

export interface SearchParams {
  mode: TeachingMode
  locality_id?: number | null
  subject_id?: number | null
  board_id?: number | null
  grade_id?: number | null
  language_id?: number | null
}

/**
 * Does this tutor teach in this mode for a family in this locality?
 * Demo limit: tutor_home matches the SAME locality only. The real search_tutors() also matches nearby localities
 * within max_distance_km using locality coordinates, which the demo reference data does not have.
 */
export function servesLocality(t: TutorView, mode: TeachingMode, locality_id?: number | null, city?: string) {
  if (mode === 'online') return t.offers_online_tuition
  const matches = (a: AreaView) => (a.locality_id === null ? a.city === city : a.locality_id === locality_id)
  if (mode === 'home') return t.offers_home_tuition && t.localities.some(matches)
  return t.offers_tutor_home_tuition && !!t.home_locality && matches(t.home_locality)
}

/** search_tutors(): mode/locality/language filters, and board + class + subject matched on ONE offering row. */
export function searchTutors(db: DB, p: SearchParams): TutorView[] {
  if (p.mode !== 'online' && !p.locality_id) throw new Error('Home and tutor-home search require a locality')
  return publicTutors(db)
    .filter((t) => servesLocality(t, p.mode, p.locality_id, db.localities.find((l) => l.locality_id === p.locality_id)?.city))
    .filter((t) => matchesOffering(t.offerings, p))
    .filter((t) => !p.language_id || t.languages.some((l) => l.language_id === p.language_id))
    .sort((a, b) => (b.avg_rating ?? -1) - (a.avg_rating ?? -1) || b.review_count - a.review_count || a.tutor_id - b.tutor_id)
}

// ---------- fee helpers ----------
export const SESSIONS_PER_MONTH = 12
export const FEE_UNIT_LABEL: Record<FeeUnit, string> = { hourly: 'hour', per_session: 'session', monthly: 'month' }
export const monthlyEstimate = (f: Pick<TutorFeeOption, 'amount_inr' | 'fee_unit'>) => (f.fee_unit === 'monthly' ? f.amount_inr : f.amount_inr * SESSIONS_PER_MONTH)

/** Cheapest active option for a mode (and optionally a subject). */
export function lowestFee(t: TutorView, mode?: TeachingMode, subject_id?: number | null) {
  const options = t.fee_options.filter((f) => (!mode || f.teaching_mode === mode) && (!subject_id || f.subject_id === subject_id))
  return options.sort((a, b) => monthlyEstimate(a) - monthlyEstimate(b))[0]
}

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/**
 * Short label for a set of classes, e.g. "Standard 5–10, 11–12".
 * Consecutive classes are joined, and a run never crosses from Schooling into Junior College.
 */
export function gradeRange(g: Grade[]) {
  if (!g.length) return '—'
  const sorted = [...g].sort((a, b) => a.sort_order - b.sort_order)
  const runs: { from: number; to: number; level: EducationLevel }[] = []
  for (const x of sorted) {
    const last = runs.at(-1)
    if (last && last.level === x.education_level && x.sort_order === last.to + 1) last.to = x.sort_order
    else runs.push({ from: x.sort_order, to: x.sort_order, level: x.education_level })
  }
  return 'Standard ' + runs.map((r) => (r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`)).join(', ')
}
