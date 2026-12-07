/**
 * Search filters for the discovery screens, on API-shaped data (string ids, TutorModel).
 * Replaces src/lib/filters.ts once FindTutors migrates; nothing here reads the demo store.
 *
 * Split of work:
 *  - toSearchParams(f)       -> the search_tutors() parameters, sent through api.discovery.search
 *  - refineTutors(list, f)   -> client-side extras (text, budget, experience, weekday, sort) on the returned rows
 * Extras that need the proposed summary fields (budget, weekday) are skipped for a tutor whose backend row did not
 * carry them (`hasSummary` false). A missing field never counts as a match or a miss.
 */
import { idOrNull, type Id, type PublicSlot, type SearchParams, type TeachingMode } from '../api'
import { lowestFee, monthlyEstimate, type TutorModel } from './tutorModel'

/** Parts of the day a family can ask for. "Any time" is no selection at all. */
export type DayPeriod = 'morning' | 'afternoon' | 'evening'
export interface DayPeriodInfo {
  value: DayPeriod
  label: string
  /** Shown under the label, 12-hour clock. */
  hours: string
  /** Windows in minutes since midnight, [from, to). */
  windows: readonly (readonly [number, number])[]
}
export const DAY_PERIODS: readonly DayPeriodInfo[] = [
  { value: 'morning', label: 'Morning', hours: '6 am – 12 pm', windows: [[6 * 60, 12 * 60]] },
  { value: 'afternoon', label: 'Afternoon', hours: '12 – 5 pm', windows: [[12 * 60, 17 * 60]] },
  { value: 'evening', label: 'Evening', hours: '5 – 9 pm', windows: [[17 * 60, 21 * 60]] },
]
export const periodLabel = (p: DayPeriod) => DAY_PERIODS.find((x) => x.value === p)?.label ?? p

const minutes = (t: string) => { const [h, m] = t.split(':'); return Number(h) * 60 + Number(m || 0) }

/**
 * A slot counts for a period when it overlaps the period by an hour, or by the whole slot when the slot is shorter than an hour.
 * This keeps a slot that starts at 11:55 from showing up as a "morning" tutor.
 */
export function slotInPeriod(slot: Pick<PublicSlot, 'start_time' | 'end_time'>, period: DayPeriod): boolean {
  const info = DAY_PERIODS.find((p) => p.value === period)
  if (!info) return false
  const start = minutes(slot.start_time)
  const end = minutes(slot.end_time)
  const need = Math.min(60, end - start)
  if (!(need > 0)) return false
  return info.windows.some(([from, to]) => Math.min(end, to) - Math.max(start, from) >= need)
}

export type SortKey = 'rating' | 'experience' | 'fee-low' | 'fee-high'
const SORT_KEYS: readonly SortKey[] = ['rating', 'experience', 'fee-low', 'fee-high']

/** The first seven fields are the search parameters; the rest are client-side extras. */
export interface Filters {
  mode: TeachingMode
  /** Region (service area). Optional. Chosen before a Locality; a Locality belongs to one Region. */
  service_area: string | null
  locality_id: Id | null
  subject_id: Id | null
  board_id: Id | null
  grade_id: Id | null
  language_id: Id | null
  q: string
  budget: number | null
  exp: number
  /** 1 = Monday .. 7 = Sunday */
  day: number | null
  /** Parts of the day; a tutor matches when ANY chosen part has one of their slots (on the chosen weekday, if there is one). Empty = any time. */
  times: DayPeriod[]
  sort: SortKey
}

export const DEFAULT_FILTERS: Filters = {
  mode: 'home', service_area: null, locality_id: null, subject_id: null, board_id: null, grade_id: null, language_id: null, q: '', budget: null, exp: 0, day: null, times: [], sort: 'rating',
}

/** Display order and labels of the teaching modes (shared constants; same text as the demo screens used). */
export { MODES as TEACHING_MODES, MODE_LABEL } from './teaching'
/** Index = day_of_week - 1 (1 = Monday). */
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

const ID_KEYS = ['locality_id', 'subject_id', 'board_id', 'grade_id', 'language_id'] as const

const positive = (v: string | null): number | null => {
  const n = Number(v)
  return v && Number.isFinite(n) && n > 0 ? n : null
}

/** URL query string is the source of truth, so filtered pages survive refresh and can be shared. */
export function filtersFromParams(p: URLSearchParams): Filters {
  const f: Filters = { ...DEFAULT_FILTERS }
  f.mode = (['online', 'tutor_home'] as const).find((m) => m === p.get('mode')) ?? 'home'
  f.q = p.get('q') ?? ''
  f.service_area = p.get('area')?.trim().slice(0, 100) || null
  f.exp = positive(p.get('exp')) ?? 0
  f.sort = SORT_KEYS.find((s) => s === p.get('sort')) ?? 'rating'
  ID_KEYS.forEach((k) => { f[k] = idOrNull(p.get(k)) })
  f.budget = positive(p.get('budget'))
  const day = positive(p.get('day'))
  f.day = day !== null && Number.isInteger(day) && day <= 7 ? day : null
  const times = (p.get('time') ?? '').split(',')
  f.times = DAY_PERIODS.map((x) => x.value).filter((v) => times.includes(v))
  return f
}

export function filtersToParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.mode !== 'home') p.set('mode', f.mode)
  if (f.service_area) p.set('area', f.service_area)
  ID_KEYS.forEach((k) => { const v = f[k]; if (v) p.set(k, v) })
  if (f.budget) p.set('budget', String(f.budget))
  if (f.day) p.set('day', String(f.day))
  if (f.times.length) p.set('time', f.times.join(','))
  if (f.q) p.set('q', f.q)
  if (f.exp) p.set('exp', String(f.exp))
  if (f.sort !== 'rating') p.set('sort', f.sort)
  return p
}

/**
 * The search parameters. max_distance_km is left to the database default.
 * No place is mandatory: a Locality wins over a Region (it already belongs to one), a Region alone lists the whole Region,
 * and no place lists every tutor for the mode. Online lessons have no place.
 */
export function toSearchParams(f: Filters): SearchParams {
  const place = f.mode === 'online' ? { service_area: null, locality_id: null }
    : f.locality_id ? { service_area: null, locality_id: f.locality_id }
    : { service_area: f.service_area, locality_id: null }
  return {
    mode: f.mode, ...place,
    subject_id: f.subject_id, board_id: f.board_id, grade_id: f.grade_id, language_id: f.language_id,
  }
}

const byAmount = (a: number, b: number) => (a === b ? 0 : a - b) // keeps Infinity - Infinity from producing NaN

/** Applies the client-side extras and the sort. Does not mutate `list`. */
export function refineTutors(list: TutorModel[], f: Filters): TutorModel[] {
  const q = f.q.trim().toLowerCase()
  const est = (t: TutorModel) => { const fee = lowestFee(t, f.mode, f.subject_id); return fee ? monthlyEstimate(fee) : Infinity }
  const out = list.filter((t) => {
    if (q && ![t.full_name, t.bio ?? '', t.qualifications_summary, ...t.subjects.map((s) => s.subject_name)].join(' ').toLowerCase().includes(q)) return false
    if (f.budget && t.hasSummary && est(t) > f.budget) return false
    if (f.exp && t.experience_years < f.exp) return false
    if (f.times.length && t.hasSlots) {
      // The weekday and the time of day must hold in the SAME slot: free Monday morning and Tuesday evening is not free Monday evening.
      if (!t.availability.some((s) => (!f.day || s.day_of_week === f.day) && f.times.some((p) => slotInPeriod(s, p)))) return false
    } else if (f.day && (t.hasSummary || t.hasSlots) && !t.available_days.includes(f.day)) return false
    return true
  })
  if (f.sort === 'experience') return out.sort((a, b) => b.experience_years - a.experience_years)
  if (f.sort === 'fee-low') return out.sort((a, b) => byAmount(est(a), est(b)))
  if (f.sort === 'fee-high') return out.sort((a, b) => byAmount(est(b), est(a)))
  return out // already ordered by the search: rating, review count, id
}

export const activeFilterCount = (f: Filters): number =>
  [f.subject_id, f.board_id, f.grade_id, f.language_id, f.budget, f.exp, f.day, f.times.length].filter(Boolean).length
