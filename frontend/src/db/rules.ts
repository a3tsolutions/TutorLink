/**
 * Business rules copied from the database triggers and CHECK constraints.
 * Each function returns an error message (same wording intent as the trigger) or null when allowed.
 * The UI uses them to disable actions and explain why; the backend enforces the same rules again.
 */
import type { DB, Enquiry, EnquiryStatus, InteractionStatus, InteractionType, TeachingMode, TuitionInteraction, TutorOffering, TutorProfile } from './schema'
import { ONGOING_STATUSES, TRIAL_STATUSES } from './schema'

export const MODES: TeachingMode[] = ['home', 'tutor_home', 'online']
export const MODE_LABEL: Record<TeachingMode, string> = { home: 'At student’s home', tutor_home: 'At tutor’s home', online: 'Online' }
export const MODE_FLAG = { home: 'offers_home_tuition', tutor_home: 'offers_tutor_home_tuition', online: 'offers_online_tuition' } as const
export const offersMode = (t: Pick<TutorProfile, typeof MODE_FLAG[TeachingMode]>, mode: TeachingMode) => t[MODE_FLAG[mode]]

export const userOf = (db: DB, user_id: number) => db.users.find((u) => u.user_id === user_id)

/** fn_enquiry_parties */
export function enquiryParties(db: DB, e: Enquiry) {
  const parentUser = db.parent_profiles.find((p) => p.parent_profile_id === e.parent_profile_id)?.user_id ?? -1
  const tutorUser = db.tutor_profiles.find((t) => t.tutor_id === e.tutor_id)?.user_id ?? -1
  return { parentUser, tutorUser }
}

/**
 * DEMO ONLY. Simulates the server's publication check so the demo admin screen works.
 * In API mode the checklist comes from get_tutor_dashboard().missing_for_publication and must not be recomputed here.
 * Mirrors fn_tutor_profile_guard (v4 wording).
 */
export function demoPublicationMissing(db: DB, t: TutorProfile): string[] {
  const missing: string[] = []
  for (const type of ['identity', 'qualification'] as const) {
    const latest = db.verification_records.filter((v) => v.tutor_id === t.tutor_id && v.verification_type === type).at(-1)
    if (latest?.status !== 'approved') missing.push(`${type} verification`)
  }
  const decision = db.profile_moderation_records.filter((m) => m.tutor_id === t.tutor_id).at(-1)
  if (decision?.decision !== 'approved' || (t.submitted_for_review_at && decision.created_at < t.submitted_for_review_at)) {
    missing.push('admin approval after latest submission')
  }
  if (!db.tutor_teaching_languages.some((x) => x.tutor_id === t.tutor_id)) missing.push('teaching language')
  if (!t.bio?.trim()) missing.push('bio')
  if (!t.qualifications_summary.trim()) missing.push('qualifications summary')
  if (!db.tutor_offerings.some((x) => x.tutor_id === t.tutor_id)) missing.push('teaching offering (board, class, subject)')
  if (!db.tutor_fee_options.some((x) => x.tutor_id === t.tutor_id && x.is_active)) missing.push('active fee option')
  if (t.offers_home_tuition && !db.tutor_service_areas.some((x) => x.tutor_id === t.tutor_id)) missing.push('service area (home tuition)')
  if (t.offers_tutor_home_tuition && !t.tutor_home_area) missing.push('service area (tutor home tuition)')
  return missing
}

/** Profile items a tutor controls (the gate minus admin-only steps), for the completeness checklist. */
export function tutorChecklist(db: DB, t: TutorProfile) {
  const has = <K extends keyof DB>(table: K) => (db[table] as { tutor_id: number }[]).some((x) => x.tutor_id === t.tutor_id)
  const latest = (type: 'identity' | 'qualification') => db.verification_records.filter((v) => v.tutor_id === t.tutor_id && v.verification_type === type).at(-1)?.status ?? null
  return [
    { key: 'bio', label: 'Bio', done: !!t.bio?.trim() },
    { key: 'qualifications', label: 'Qualifications summary', done: !!t.qualifications_summary.trim() },
    { key: 'offerings', label: 'At least one board, class and subject', done: has('tutor_offerings') },
    { key: 'languages', label: 'At least one teaching language', done: has('tutor_teaching_languages') },
    { key: 'fees', label: 'An active fee option', done: db.tutor_fee_options.some((f) => f.tutor_id === t.tutor_id && f.is_active) },
    { key: 'areas', label: 'Service area (needed for home tuition)', done: !t.offers_home_tuition || has('tutor_service_areas') },
    { key: 'tutorHome', label: 'Your home Service Area (needed to teach at your place)', done: !t.offers_tutor_home_tuition || !!t.tutor_home_area },
    { key: 'availability', label: 'Weekly availability', done: db.tutor_availability.some((a) => a.tutor_id === t.tutor_id && a.is_active) },
    { key: 'identity', label: 'Identity document approved', done: latest('identity') === 'approved', status: latest('identity') },
    { key: 'qualification', label: 'Qualification document approved', done: latest('qualification') === 'approved', status: latest('qualification') },
  ]
}

/** fn_enquiry_guard (INSERT) + uq_enquiry_active_pair + fn_enquiry_subject_check */
export function canCreateEnquiry(db: DB, parent_profile_id: number, tutor_id: number, student_id: number, subject_ids: number[], message: string): string | null {
  const pp = db.parent_profiles.find((p) => p.parent_profile_id === parent_profile_id)
  if (!pp || userOf(db, pp.user_id)?.account_status !== 'active') return 'Parent account is not active; enquiry not allowed.'
  const t = db.tutor_profiles.find((x) => x.tutor_id === tutor_id)
  if (t?.profile_status !== 'published') return 'This tutor is not published.'
  if (userOf(db, t.user_id)?.account_status !== 'active') return 'This tutor’s account is not active.'
  if (!db.student_profiles.some((s) => s.student_id === student_id && s.parent_profile_id === parent_profile_id)) return 'Choose one of your students.'
  if (db.enquiries.some((e) => e.parent_profile_id === parent_profile_id && e.tutor_id === tutor_id && (e.status === 'Pending' || e.status === 'Accepted'))) {
    return 'You already have an open enquiry with this tutor.'
  }
  if (!subject_ids.length) return 'Choose at least one subject.'
  const taught = new Set(db.tutor_offerings.filter((o) => o.tutor_id === tutor_id).map((o) => o.subject_id)) // fn_enquiry_subject_check: any offering row with the subject
  if (subject_ids.some((s) => !taught.has(s))) return 'A chosen subject is not taught by this tutor.'
  if (!message.trim()) return 'Write a message to the tutor.'
  return null
}

/** fn_enquiry_guard (UPDATE) — allowed status transitions. */
export const ENQUIRY_TRANSITIONS: Record<EnquiryStatus, EnquiryStatus[]> = {
  Pending: ['Accepted', 'Declined', 'Cancelled'],
  Accepted: ['Closed', 'Cancelled'],
  Declined: [], Cancelled: [], Closed: [],
}

/** fn_enquiry_response_check */
export function canRespond(db: DB, e: Enquiry, user_id: number, type: 'Accepted' | 'Declined' | 'Message'): string | null {
  const { parentUser, tutorUser } = enquiryParties(db, e)
  if (user_id !== parentUser && user_id !== tutorUser) return 'Only the parent or tutor of this enquiry can respond.'
  if (type !== 'Message') {
    if (user_id !== tutorUser) return 'Only the tutor can accept or decline an enquiry.'
    if (e.status !== 'Pending') return 'Only a pending enquiry can be accepted or declined.'
  } else if (e.status !== 'Pending' && e.status !== 'Accepted') return 'Messages are allowed only on active enquiries.'
  return null
}

/** fn_cancel_request_guard (INSERT) + uq_cancel_one_pending */
export function canRequestCancellation(db: DB, e: Enquiry, user_id: number): string | null {
  const { parentUser, tutorUser } = enquiryParties(db, e)
  if (e.status !== 'Accepted') return 'Only an accepted enquiry can have a cancellation request.'
  if (user_id !== parentUser && user_id !== tutorUser) return 'Only the parent or tutor can request cancellation.'
  if (db.enquiry_cancellation_requests.some((c) => c.enquiry_id === e.enquiry_id && c.status === 'Pending')) return 'A cancellation request is already waiting for a response.'
  return null
}

/** fn_interaction_guard (INSERT) */
export function canReportInteraction(db: DB, e: Enquiry, user_id: number): string | null {
  const { parentUser, tutorUser } = enquiryParties(db, e)
  if (e.status !== 'Accepted' && e.status !== 'Closed') return 'Lessons can be reported only on accepted or closed enquiries.'
  if (user_id !== parentUser && user_id !== tutorUser) return 'Only the parent or tutor can report a lesson.'
  return null
}

export const statusesFor = (type: InteractionType): InteractionStatus[] => (type === 'TRIAL_LESSON' ? TRIAL_STATUSES : ONGOING_STATUSES)

/** fn_interaction_guard (UPDATE): confirmation must come from the other party. */
export function canConfirm(db: DB, i: TuitionInteraction, user_id: number): string | null {
  const e = db.enquiries.find((x) => x.enquiry_id === i.enquiry_id)!
  const { parentUser, tutorUser } = enquiryParties(db, e)
  if (i.confirmed_by_user_id) return 'Already confirmed.'
  if (user_id === i.reported_by_user_id) return 'The other party must confirm this report.'
  if (user_id !== parentUser && user_id !== tutorUser) return 'Only the parent or tutor can confirm.'
  return null
}

/** fn_review_guard (INSERT) + reviews_interaction_id_key (one review per interaction). */
export function reviewBlocker(db: DB, i: TuitionInteraction): string | null {
  if (db.reviews.some((r) => r.interaction_id === i.interaction_id)) return 'Already reviewed.'
  if (!i.confirmed_by_user_id || i.dispute_status === 'Disputed') return 'Only confirmed, undisputed lessons can be reviewed.'
  const ok = (i.interaction_type === 'TRIAL_LESSON' && i.interaction_status === 'Completed')
    || (i.interaction_type === 'ONGOING_TUITION' && (i.interaction_status === 'Active' || i.interaction_status === 'Completed'))
  return ok ? null : `A lesson marked “${i.interaction_status}” cannot be reviewed yet.`
}

/** fn_fee_option_check */
export function feeOptionBlocker(db: DB, tutor_id: number, subject_id: number, mode: TeachingMode, amount: number): string | null {
  const t = db.tutor_profiles.find((x) => x.tutor_id === tutor_id)!
  if (!(amount > 0)) return 'Fee must be more than ₹0.'
  if (!db.tutor_offerings.some((o) => o.tutor_id === tutor_id && o.subject_id === subject_id)) return 'Add this subject to your teaching offerings first.'
  if (!offersMode(t, mode)) return `Turn on ${MODE_LABEL[mode].toLowerCase()} lessons first.`
  return null
}

/** chk_availability_range + ex_availability_no_overlap */
export function availabilityBlocker(db: DB, tutor_id: number, day: number, start: string, end: string): string | null {
  if (!(end > start)) return 'End time must be after start time.'
  const clash = db.tutor_availability.find((a) => a.tutor_id === tutor_id && a.is_active && a.day_of_week === day && start < a.end_time && a.start_time < end)
  return clash ? `Overlaps an existing slot (${clash.start_time}–${clash.end_time}).` : null
}

/** Profile edits that send a published profile back to review (fn_tutor_profile_guard). */
export const IMPORTANT_FIELDS = ['bio', 'qualifications_summary', 'experience_years', 'photo_url', 'offers_home_tuition', 'offers_online_tuition', 'offers_tutor_home_tuition', 'tutor_home_area'] as const

// ---------- offerings (add_tutor_offerings / remove_tutor_offerings / fn_offering_level_check / fn_offering_delete_guard) ----------
export interface OfferingChange { board_id: number; from_grade_id: number; to_grade_id: number; subject_ids: number[] }

/**
 * Validates a change like add_tutor_offerings does and returns the rows it covers, or an error message.
 * One education level at a time; every subject must be taught at that level.
 */
export function expandOfferingChange(db: DB, tutor_id: number, c: OfferingChange): { error: string } | { rows: TutorOffering[] } {
  if (!c.subject_ids.length) return { error: 'Select at least one subject.' }
  if (!db.tutor_profiles.some((t) => t.tutor_id === tutor_id)) return { error: 'Unknown tutor.' }
  if (!db.education_boards.some((b) => b.board_id === c.board_id)) return { error: 'Choose a board.' }
  const from = db.grades.find((g) => g.grade_id === c.from_grade_id)
  const to = db.grades.find((g) => g.grade_id === c.to_grade_id)
  if (!from || !to) return { error: 'Choose the first and last class.' }
  if (from.sort_order > to.sort_order) return { error: 'From class must not be higher than To class.' }
  const grades = db.grades.filter((g) => g.sort_order >= from.sort_order && g.sort_order <= to.sort_order)
  if (new Set(grades.map((g) => g.education_level)).size > 1) return { error: 'Choose classes from one education level at a time (Schooling or Junior College).' }
  const level = from.education_level
  const bad = c.subject_ids.find((s) => !db.subject_levels.some((sl) => sl.subject_id === s && sl.education_level === level))
  if (bad !== undefined) return { error: `${db.subjects.find((s) => s.subject_id === bad)?.subject_name ?? 'This subject'} is not taught at the ${level} level.` }
  const rows = grades.flatMap((g) => [...new Set(c.subject_ids)].map((subject_id) => ({ tutor_id, board_id: c.board_id, grade_id: g.grade_id, subject_id })))
  return { rows }
}

/** Removing rows is blocked while an active fee would be left with no offering for its subject. */
export function removeOfferingBlocker(db: DB, tutor_id: number, remove: TutorOffering[]): string | null {
  const gone = new Set(remove.map((o) => `${o.board_id}:${o.grade_id}:${o.subject_id}`))
  const left = db.tutor_offerings.filter((o) => o.tutor_id === tutor_id && !gone.has(`${o.board_id}:${o.grade_id}:${o.subject_id}`))
  const blocked = db.tutor_fee_options.find((f) => f.tutor_id === tutor_id && f.is_active && !left.some((o) => o.subject_id === f.subject_id))
  return blocked ? `Deactivate the fee options for ${db.subjects.find((s) => s.subject_id === blocked.subject_id)?.subject_name} before removing its last offering.` : null
}
