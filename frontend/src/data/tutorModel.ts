/**
 * UI model for tutors in API-shaped data (string ids), plus the pure helpers the discovery screens need.
 *
 * TutorCard, filters, match and Compare used the demo model (db/queries TutorView: numeric ids, db/schema objects).
 * They now use this model, built from TutorSearchRow / PublicTutorProfile (src/api/types.ts). Nothing here reads the
 * demo store or src/demo.
 *
 * Fields beyond the base search row come from the PROPOSED TutorSearchSummary (see types.ts). `hasSummary` is false when
 * a backend did not send them; screens then skip the filters and card lines that need them instead of inventing values.
 *
 * Only two things are derived, both from reference data:
 *  - offerings: OfferingRow carries class and subject NAMES, so ids are resolved through the reference data. Names that
 *    cannot be resolved are skipped and counted in `offeringsUnresolved`, never guessed.
 *  - a class run (from_class..to_class) expands to the reference grades between them, same education level only.
 */
import type {
  Decimal, FeeUnit, Gender, Grade, Id, PublicLocation, PublicServiceArea, PublicSlot, PublicTutorProfile, TeachingMode, TutorSearchRow,
} from '../api'
import { SESSIONS_PER_MONTH } from './teaching'
import { compareText } from './locationAreas'
import type { ReferenceLookups } from './useReferenceData'

export interface TutorFee { fee_option_id: Id; subject_id: Id; subject_name: string; teaching_mode: TeachingMode; amount_inr: number; fee_unit: FeeUnit }
/** One canonical row: board + class + subject. A match must be judged on a single row. */
export interface TutorOfferingRow { board_id: Id; grade_id: Id; subject_id: Id }

export interface TutorModel {
  tutor_id: Id
  full_name: string
  bio: string | null
  qualifications_summary: string
  experience_years: number
  photo_url: string | null
  review_count: number
  avg_rating: number | null
  offers_home_tuition: boolean
  offers_online_tuition: boolean
  offers_tutor_home_tuition: boolean
  home_locality_id: Id | null
  home_locality_name: string | null
  /** False when the backend did not send offerings and fee_options (proposed summary fields). */
  hasSummary: boolean
  offerings: TutorOfferingRow[]
  offeringsUnresolved: number
  /** Derived for display from offerings. */
  boards: { board_id: Id; board_name: string }[]
  subjects: { subject_id: Id; subject_name: string }[]
  grades: Grade[]
  /** Language names; only the full profile has them. */
  languages: string[]
  service_areas: PublicServiceArea[]
  /** Public. null only when the tutor has not chosen one (legacy profiles). */
  gender: Gender | null
  /** Service Area, optional Locality and optional Specific Area for each mode; empty when the tutor does not offer it. */
  tutor_home_area: PublicLocation | null
  student_home_areas: PublicLocation[]
  fee_options: TutorFee[]
  /** Distinct weekdays 1..7 with an active slot. */
  available_days: number[]
  /** Active weekly slots. Search rows carry them once the backend sends them (`hasSlots`); the full profile always does. */
  availability: PublicSlot[]
  /** False when the row did not carry slots at all, so an empty `availability` means "unknown", not "none". */
  hasSlots: boolean
  /** True only when the backend sent BOTH statuses and both are 'approved'. Never inferred. */
  verified: boolean
}

const num = (d: Decimal): number => (typeof d === 'number' ? d : Number(d))
const numOrNull = (d: Decimal | null): number | null => (d === null ? null : num(d))

/** Search row or full profile -> model. `L` resolves class and subject names to ids. */
export function toTutorModel(p: TutorSearchRow | PublicTutorProfile, L: ReferenceLookups): TutorModel {
  const gradeByName = new Map(L.grades.map((g) => [g.grade_name, g] as const))
  const offerings: TutorOfferingRow[] = []
  const seen = new Set<string>()
  let unresolved = 0
  for (const row of p.offerings ?? []) {
    const from = gradeByName.get(row.from_class)
    const to = gradeByName.get(row.to_class)
    if (!from || !to || from.education_level !== to.education_level) { unresolved += row.subjects.length; continue }
    const span = L.grades.filter((g) => g.education_level === from.education_level && g.sort_order >= from.sort_order && g.sort_order <= to.sort_order)
    for (const name of row.subjects) {
      const subject = L.subjects.find((s) => s.subject_name === name && s.levels.includes(from.education_level))
      if (!subject) { unresolved += 1; continue }
      for (const g of span) {
        const key = `${row.board_id}:${g.grade_id}:${subject.subject_id}`
        if (seen.has(key)) continue
        seen.add(key)
        offerings.push({ board_id: row.board_id, grade_id: g.grade_id, subject_id: subject.subject_id })
      }
    }
  }
  const boardIds = [...new Set(offerings.map((o) => o.board_id))]
  const subjectIds = [...new Set(offerings.map((o) => o.subject_id))]
  const gradeIds = new Set(offerings.map((o) => o.grade_id))
  const slots: PublicSlot[] = p.availability ?? []
  const days = p.available_days ?? [...new Set(slots.map((a) => a.day_of_week))].sort((a, b) => a - b)
  return {
    tutor_id: p.tutor_id, full_name: p.full_name, bio: p.bio, qualifications_summary: p.qualifications_summary,
    experience_years: num(p.experience_years), photo_url: p.photo_url, review_count: p.review_count, avg_rating: numOrNull(p.avg_rating),
    offers_home_tuition: p.offers_home_tuition, offers_online_tuition: p.offers_online_tuition, offers_tutor_home_tuition: p.offers_tutor_home_tuition,
    home_locality_id: p.home_locality_id, home_locality_name: p.home_locality_name,
    hasSummary: p.offerings !== undefined && p.fee_options !== undefined,
    offerings, offeringsUnresolved: unresolved,
    boards: boardIds.map((board_id) => ({ board_id, board_name: L.boardName(board_id) })),
    subjects: subjectIds.map((subject_id) => ({ subject_id, subject_name: L.subjectName(subject_id) })),
    grades: L.grades.filter((g) => gradeIds.has(g.grade_id)),
    languages: 'languages' in p ? p.languages : [],
    service_areas: p.service_areas ?? [],
    gender: p.gender ?? null,
    // Older data without the new fields falls back to what the search row and profile already carry (no Specific Area).
    tutor_home_area: p.tutor_home_area !== undefined ? p.tutor_home_area : (p.offers_tutor_home_tuition && p.home_locality_name
      ? { service_area: p.home_locality_name, locality_id: p.home_locality_id, locality_name: p.home_locality_id ? p.home_locality_name : null, specific_area: null } : null),
    student_home_areas: [...(p.student_home_areas?.length ? p.student_home_areas : (p.service_areas ?? []).map((a) => ({ service_area: a.city, locality_id: a.locality_id, locality_name: a.locality_id ? a.locality_name : null, specific_area: null })))]
      .sort((a, b) => compareText(a.service_area, b.service_area) || compareText(a.locality_name ?? '', b.locality_name ?? '')),
    fee_options: (p.fee_options ?? []).map((f) => ({ fee_option_id: f.fee_option_id, subject_id: f.subject_id, subject_name: f.subject_name, teaching_mode: f.teaching_mode, amount_inr: num(f.amount_inr), fee_unit: f.fee_unit })),
    available_days: days,
    availability: slots,
    hasSlots: p.availability !== undefined,
    verified: p.identity_status === 'approved' && p.qualification_status === 'approved',
  }
}

// ---------- helpers (string-id equivalents of db/queries) ----------
export const monthlyEstimate = (f: Pick<TutorFee, 'amount_inr' | 'fee_unit'>) => (f.fee_unit === 'monthly' ? f.amount_inr : f.amount_inr * SESSIONS_PER_MONTH)

/** Cheapest option for a mode (and optionally a subject). Does not reorder t.fee_options. */
export function lowestFee(t: Pick<TutorModel, 'fee_options'>, mode?: TeachingMode, subject_id?: Id | null): TutorFee | undefined {
  const options = t.fee_options.filter((f) => (!mode || f.teaching_mode === mode) && (!subject_id || f.subject_id === subject_id))
  return [...options].sort((a, b) => monthlyEstimate(a) - monthlyEstimate(b))[0]
}

export interface OfferingFilter { board_id?: Id | null; grade_id?: Id | null; subject_id?: Id | null }
/** True when ONE offering row satisfies every given filter. */
export const matchesOffering = (offerings: TutorOfferingRow[], f: OfferingFilter) =>
  offerings.some((o) => (!f.board_id || o.board_id === f.board_id) && (!f.grade_id || o.grade_id === f.grade_id) && (!f.subject_id || o.subject_id === f.subject_id))

/** Does the tutor teach in this mode for a family in this locality? Mirrors the demo rule: tutor_home needs the same locality. */
export function servesLocality(t: Pick<TutorModel, 'offers_online_tuition' | 'offers_home_tuition' | 'offers_tutor_home_tuition' | 'service_areas' | 'home_locality_id'> & { home_locality_name?: string | null }, mode: TeachingMode, locality_id?: Id | null, city?: string): boolean {
  if (mode === 'online') return t.offers_online_tuition
  if (mode === 'home') return t.offers_home_tuition && t.service_areas.some((l) => (l.locality_id === null ? l.city === city : l.locality_id === locality_id))
  if (!t.offers_tutor_home_tuition) return false
  // A tutor-home area without a Locality arrives with home_locality_id null and the Service Area name as home_locality_name.
  if (t.home_locality_id === null) return !!city && t.home_locality_name === city
  return t.home_locality_id === locality_id
}

/** "Standard 5–10, 11–12": consecutive classes joined; a run never crosses education levels. */
export function gradeRange(g: Grade[]): string {
  if (!g.length) return '—'
  const sorted = [...g].sort((a, b) => a.sort_order - b.sort_order)
  const runs: { from: number; to: number; level: Grade['education_level'] }[] = []
  for (const x of sorted) {
    const last = runs.at(-1)
    if (last && last.level === x.education_level && x.sort_order === last.to + 1) last.to = x.sort_order
    else runs.push({ from: x.sort_order, to: x.sort_order, level: x.education_level })
  }
  return 'Standard ' + runs.map((r) => (r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`)).join(', ')
}

/** Short weekly summary, e.g. "Mon–Fri, Sat". `names` are the 7 short day names. */
export function daysSummary(days: number[], names: readonly string[]): string {
  const ds = [...new Set(days)].sort((a, b) => a - b)
  if (!ds.length) return 'No slots listed'
  const runs: string[] = []
  let start = ds[0]
  let prev = ds[0]
  for (const d of [...ds.slice(1), 99]) {
    if (d !== prev + 1) { runs.push(start === prev ? names[start - 1] : `${names[start - 1]}–${names[prev - 1]}`); start = d }
    prev = d
  }
  return runs.join(', ')
}
