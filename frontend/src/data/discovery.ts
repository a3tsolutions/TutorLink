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
import { idOrNull, type Id, type SearchParams, type TeachingMode } from '../api'
import { lowestFee, monthlyEstimate, type TutorModel } from './tutorModel'

export type SortKey = 'rating' | 'experience' | 'fee-low' | 'fee-high'
const SORT_KEYS: readonly SortKey[] = ['rating', 'experience', 'fee-low', 'fee-high']

/** The first six fields are the search_tutors() parameters; the rest are client-side extras. */
export interface Filters {
  mode: TeachingMode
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
  sort: SortKey
}

export const DEFAULT_FILTERS: Filters = {
  mode: 'home', locality_id: null, subject_id: null, board_id: null, grade_id: null, language_id: null, q: '', budget: null, exp: 0, day: null, sort: 'rating',
}

/** Display order and labels of the teaching modes (shared constants; same text as the demo screens used). */
export { MODES as TEACHING_MODES, MODE_LABEL } from '../db/rules'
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
  f.exp = positive(p.get('exp')) ?? 0
  f.sort = SORT_KEYS.find((s) => s === p.get('sort')) ?? 'rating'
  ID_KEYS.forEach((k) => { f[k] = idOrNull(p.get(k)) })
  f.budget = positive(p.get('budget'))
  const day = positive(p.get('day'))
  f.day = day !== null && Number.isInteger(day) && day <= 7 ? day : null
  return f
}

export function filtersToParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.mode !== 'home') p.set('mode', f.mode)
  ID_KEYS.forEach((k) => { const v = f[k]; if (v) p.set(k, v) })
  if (f.budget) p.set('budget', String(f.budget))
  if (f.day) p.set('day', String(f.day))
  if (f.q) p.set('q', f.q)
  if (f.exp) p.set('exp', String(f.exp))
  if (f.sort !== 'rating') p.set('sort', f.sort)
  return p
}

/** Home and tutor-home searches need a locality; online does not. */
export const canSearch = (f: Pick<Filters, 'mode' | 'locality_id'>): boolean => f.mode === 'online' || !!f.locality_id

/** The search_tutors() parameters. max_distance_km is left to the database default. */
export function toSearchParams(f: Filters): SearchParams {
  return {
    mode: f.mode,
    locality_id: f.mode === 'online' ? null : f.locality_id,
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
    if (f.day && t.hasSummary && !t.available_days.includes(f.day)) return false
    return true
  })
  if (f.sort === 'experience') return out.sort((a, b) => b.experience_years - a.experience_years)
  if (f.sort === 'fee-low') return out.sort((a, b) => byAmount(est(a), est(b)))
  if (f.sort === 'fee-high') return out.sort((a, b) => byAmount(est(b), est(a)))
  return out // already ordered by the search: rating, review count, id
}

export const activeFilterCount = (f: Filters): number =>
  [f.subject_id, f.board_id, f.grade_id, f.language_id, f.budget, f.exp, f.day].filter(Boolean).length
