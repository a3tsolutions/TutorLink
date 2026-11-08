/**
 * Pure helpers for the tutor workspace (dashboard, editors, sign-up) on API-shaped data (string ids).
 * Nothing here reads the demo store or src/demo.
 */
import type { Id, OfferingChange, OfferingRow, TutorLinkApi, VerificationType } from '../api'
import type { ActionResult } from './useAction'
import type { ReferenceLookups } from './useReferenceData'

export type TutorTab = 'overview' | 'enquiries' | 'profile' | 'fees' | 'availability' | 'documents' | 'reviews'

/**
 * Runs one tutor mutation through the shared API, shows the outcome, and reloads the dashboard data when it worked.
 * `success` is optional: callers that must word the message from the result (status after review, rows changed) omit it.
 */
export type RunAction = <T>(fn: (api: TutorLinkApi) => Promise<T>, success?: string) => Promise<ActionResult<T>>

export const REVIEW_BACK_NOTICE = 'Saved. Important changes send a published profile back to review, so it is hidden until approved.'
export const OFFERINGS_BACK_NOTICE = 'Changing what you teach sends a published profile back to review, so it is hidden until approved.'

/**
 * Which tab fixes an item of get_tutor_dashboard().missing_for_publication.
 * The server's wording is matched loosely; null means nothing the tutor can do (an admin step).
 * Anything unrecognised opens the profile tab rather than being hidden.
 */
export function tabForMissing(text: string): TutorTab | null {
  const t = text.toLowerCase()
  if (/admin|approval|moderation|review/.test(t)) return null
  if (/verification|document|identity/.test(t)) return 'documents'
  if (/fee/.test(t)) return 'fees'
  if (/availab|slot/.test(t)) return 'availability'
  return 'profile'
}

/** The document type a missing item is about, so a pending upload can be shown as "pending" instead of "fix". */
export function verificationOf(text: string): VerificationType | null {
  const t = text.toLowerCase()
  if (!/verification|document/.test(t)) return null
  if (t.includes('identity')) return 'identity'
  if (t.includes('qualification')) return 'qualification'
  return null
}

/**
 * An offering row as the API returns it (class and subject NAMES) -> the change that add/remove_tutor_offerings takes (ids).
 * Returns null when a name cannot be resolved against the reference data; the UI then disables Remove instead of guessing.
 */
export function offeringChangeOf(row: OfferingRow, L: ReferenceLookups): OfferingChange | null {
  const from = L.grades.find((g) => g.grade_name === row.from_class)
  const to = L.grades.find((g) => g.grade_name === row.to_class)
  if (!from || !to || from.education_level !== to.education_level) return null
  const ids: Id[] = []
  for (const name of row.subjects) {
    const s = L.subjects.find((x) => x.subject_name === name && x.levels.includes(from.education_level))
    if (!s) return null
    ids.push(s.subject_id)
  }
  return { board_id: row.board_id, from_grade_id: from.grade_id, to_grade_id: to.grade_id, subject_ids: ids }
}

/** Distinct subject ids the tutor teaches, resolved from offering rows through the reference data. */
export function taughtSubjectIds(rows: OfferingRow[], L: ReferenceLookups): Id[] {
  const out = new Set<Id>()
  for (const row of rows) {
    const from = L.grades.find((g) => g.grade_name === row.from_class)
    for (const name of row.subjects) {
      const s = L.subjects.find((x) => x.subject_name === name && (!from || x.levels.includes(from.education_level)))
      if (s) out.add(s.subject_id)
    }
  }
  return [...out]
}

export const sameIds = (a: Id[], b: Id[]) => a.length === b.length && a.every((x) => b.includes(x))
