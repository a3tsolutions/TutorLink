/**
 * Transparent weighted match checklist on API-shaped data (string ids, TutorModel).
 * Replaces src/lib/match.ts once its callers migrate; nothing here reads the demo store.
 *
 * Criteria that need the proposed summary fields (offerings, fees, service areas) are reported as
 * "not available" (met = null) when the backend row did not carry them, so they neither add to nor lower the score.
 */
import type { Id, TeachingMode } from '../api'
import { formatINR } from '../lib/format'
import { lowestFee, matchesOffering, monthlyEstimate, servesLocality, type TutorModel } from './tutorModel'

/** What a parent is looking for: built from a student profile plus search preferences. */
export interface Requirement {
  board_id: Id | null
  grade_id: Id | null
  subject_ids: Id[]
  mode: TeachingMode
  locality_id: Id | null
  budget: number | null
}

export interface MatchCriterion { label: string; weight: number; met: boolean | null; detail: string }

export interface MatchNames { subject: (id: Id) => string; board: (id: Id) => string; locality: (id: Id) => string }

const UNAVAILABLE = 'Not available yet'

export function matchTutor(t: TutorModel, r: Requirement, names: MatchNames): { score: number | null; criteria: MatchCriterion[] } {
  const known = t.hasSummary
  // Board, class and subject are judged on the same offering row, never across separate rows.
  const hitSubjects = r.subject_ids.filter((s) => matchesOffering(t.offerings, { board_id: r.board_id, grade_id: r.grade_id, subject_id: s }))
  const boardOk = !!r.board_id && matchesOffering(t.offerings, { board_id: r.board_id })
  const classOk = !!r.grade_id && matchesOffering(t.offerings, { board_id: r.board_id, grade_id: r.grade_id })
  const fee = lowestFee(t, r.mode)
  const est = fee ? monthlyEstimate(fee) : null
  // Home tuition needs service areas, which only the summary carries; online and tutor-home use the base row.
  const localityKnown = r.mode === 'home' ? known : true
  const serves = r.locality_id ? servesLocality(t, r.mode, r.locality_id) : false

  const criteria: MatchCriterion[] = [
    { label: 'Board', weight: 25, met: r.board_id ? (known ? boardOk : null) : null,
      detail: !r.board_id ? 'Not specified' : !known ? UNAVAILABLE : `${boardOk ? 'Teaches' : 'Does not list'} ${names.board(r.board_id)}` },
    { label: 'Subjects', weight: 25, met: r.subject_ids.length ? (known ? hitSubjects.length > 0 : null) : null,
      detail: !r.subject_ids.length ? 'Not specified' : !known ? UNAVAILABLE
        : hitSubjects.length ? `Teaches ${hitSubjects.map(names.subject).join(', ')}${r.board_id || r.grade_id ? ' for this board and class' : ''}` : 'None of the needed subjects for this board and class' },
    { label: 'Class', weight: 20, met: r.grade_id ? (known ? classOk : null) : null,
      detail: !r.grade_id ? 'Not specified' : !known ? UNAVAILABLE : classOk ? 'Teaches this class' : 'Does not teach this class on this board' },
    r.mode === 'online'
      ? { label: 'Online', weight: 15, met: t.offers_online_tuition, detail: t.offers_online_tuition ? 'Teaches online' : 'Does not teach online' }
      : { label: 'Locality', weight: 15, met: r.locality_id ? (localityKnown ? serves : null) : null,
          detail: !r.locality_id ? 'Not specified' : !localityKnown ? UNAVAILABLE
            : r.mode === 'home' ? `${serves ? 'Travels' : 'Does not travel'} to ${names.locality(r.locality_id)}`
            : serves ? `Teaches at home in ${names.locality(r.locality_id)}` : 'Tutor’s home is in another area' },
    { label: 'Budget', weight: 15, met: r.budget ? (known ? est !== null && est <= r.budget : null) : null,
      detail: !r.budget ? 'Not specified' : !known ? UNAVAILABLE : est !== null ? `From about ${formatINR(est)} a month` : `No ${r.mode} fee listed` },
  ]
  const considered = criteria.filter((c) => c.met !== null)
  const total = considered.reduce((s, c) => s + c.weight, 0)
  const got = considered.filter((c) => c.met).reduce((s, c) => s + c.weight, 0)
  return { score: total ? Math.round((got / total) * 100) : null, criteria }
}
