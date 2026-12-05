/**
 * Demo database + actions. Every action mirrors one future API endpoint (see lib/api.ts)
 * and applies the same rules as the PostgreSQL triggers, so the UI behaves like the real system.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ADMIN_USER_ID, buildSeed } from './seed'
import * as R from './rules'
import type {
  CancellationStatus, ContactMethod, DB, InteractionStatus, InteractionType, ModerationDecision, ReviewDecision,
  TeachingMode, FeeUnit, TutorProfile, VerificationType, AccountStatus, DemoArea,
} from './schema'
import { clearDemoData, load, save } from '../lib/storage'
import { useClientState } from '../state/ClientState'

export type { ToastKind } from '../state/ClientState'
export interface Session { parentUserId: number; tutorUserId: number; adminUserId: number }
export type LinkKind = 'languages'

const LINK_TABLE = {
  languages: ['tutor_teaching_languages', 'language_id'],
} as const

/**
 * Saved demo data version. v3 = PostgreSQL v4 model (tutor_offerings, education levels, home_locality_id).
 * Bumping it makes the app ignore data saved under an older key: demo users start again from the seed.
 * Only the old DB key is removed; nothing else in localStorage is touched.
 */
const DB_KEY = 'db:v4'
const OLD_DB_KEYS = ['db:v3', 'db:v2', 'db:v1']
const DEFAULT_SESSION: Session = { parentUserId: 2, tutorUserId: 104, adminUserId: ADMIN_USER_ID }
const now = () => new Date().toISOString()
const nextId = <T,>(rows: T[], key: keyof T) => rows.reduce((m, r) => Math.max(m, Number(r[key])), 0) + 1

/** Saved data is used only when it has the v4 shape; otherwise it is replaced by the seed. */
function isCurrentDb(x: unknown): x is DB {
  const d = x as Partial<DB> | null
  return !!d && Array.isArray(d.tutor_offerings) && Array.isArray(d.subject_levels) && Array.isArray(d.tutor_profiles)
    && d.tutor_profiles.every((t) => 'tutor_home_area' in t) && d.grades?.[0] !== undefined && 'education_level' in d.grades[0]
}
function loadDb(): DB {
  try { OLD_DB_KEYS.forEach((k) => localStorage.removeItem('tutorlink:' + k)) } catch { /* storage unavailable */ }
  const saved = load<unknown>(DB_KEY, null)
  return isCurrentDb(saved) ? saved : buildSeed()
}

export interface NewTutorInput {
  full_name: string; email: string; phone: string; bio: string; qualifications_summary: string; experience_years: number
  offers_home_tuition: boolean; offers_online_tuition: boolean; offers_tutor_home_tuition: boolean; tutor_home_area: DemoArea | null
  offerings: R.OfferingChange[]; student_home_areas: DemoArea[]; language_ids: number[]
  fee: { subject_id: number; teaching_mode: TeachingMode; amount_inr: number; fee_unit: FeeUnit }
  slots: { day_of_week: number; start_time: string; end_time: string }[]
}

function useStoreValue() {
  const [db, setDb] = useState<DB>(loadDb)
  /** Always the latest committed DB, updated synchronously by run(). Lets non-React callers (the demo API adapter) chain calls without reading a stale render. */
  const dbRef = useRef<DB>(db)
  const lastErrorRef = useRef<string | null>(null)
  const [session, setSessionState] = useState<Session>(() => load('session', DEFAULT_SESSION))
  /** The latest session, updated synchronously, so the demo API adapter never acts as a stale account right after a change (for example after registering). */
  const sessionRef = useRef<Session>(session)
  const setSession = useCallback((next: Session | ((s: Session) => Session)) => {
    const value = typeof next === 'function' ? next(sessionRef.current) : next
    sessionRef.current = value
    setSessionState(value)
  }, [])
  const { notify, resetClientState } = useClientState()
  const [loading, setLoading] = useState(true)

  useEffect(() => { const t = setTimeout(() => setLoading(false), 450); return () => clearTimeout(t) }, []) // simulated API latency
  useEffect(() => save(DB_KEY, db), [db])
  useEffect(() => save('session', session), [session])

  /** Runs a mutation on a copy of the DB. Returning a string aborts with that error message. */
  const run = useCallback((fn: (d: DB) => string | void, success?: string): boolean => {
    const draft = structuredClone(dbRef.current)
    const error = fn(draft)
    if (error) { lastErrorRef.current = error; notify(error, 'error'); return false }
    lastErrorRef.current = null
    dbRef.current = draft
    setDb(draft)
    if (success) notify(success)
    return true
  }, [notify])
  /** The message of the most recent failed action (also shown as a toast). Reading it clears it. */
  const takeLastError = () => { const e = lastErrorRef.current; lastErrorRef.current = null; return e }

  const enquiryOf = (d: DB, id: number) => d.enquiries.find((e) => e.enquiry_id === id)!
  const touch = (d: DB, id: number) => { enquiryOf(d, id).updated_at = now() }
  const parentProfile = db.parent_profiles.find((p) => p.user_id === session.parentUserId)
  const tutorProfile = db.tutor_profiles.find((t) => t.user_id === session.tutorUserId)

  const actions = {
    // ---------- parent ----------
    setContactMethod: (pp: number, method: ContactMethod | null) => run((d) => { d.parent_profiles.find((p) => p.parent_profile_id === pp)!.preferred_contact_method = method }, 'Contact preference saved.'),

    saveStudent: (s: { student_id?: number; parent_profile_id: number; student_name: string; board_id: number; grade_id: number; subject_ids: number[] }) => {
      let newId = s.student_id ?? 0
      const ok = run((d) => {
        if (!s.board_id || !s.grade_id) return 'Choose a board and a class.'
        const level = d.grades.find((g) => g.grade_id === s.grade_id)?.education_level
        const wrong = s.subject_ids.find((sid) => !level || !d.subject_levels.some((sl) => sl.subject_id === sid && sl.education_level === level))
        if (wrong !== undefined) return `${d.subjects.find((x) => x.subject_id === wrong)?.subject_name} is not taught at the ${level} level.`
        const student_id = s.student_id ?? nextId(d.student_profiles, 'student_id')
        newId = student_id
        const row = { student_id, parent_profile_id: s.parent_profile_id, student_name: s.student_name.trim() || null, board_id: s.board_id, grade_id: s.grade_id }
        const i = d.student_profiles.findIndex((x) => x.student_id === student_id)
        if (i >= 0) d.student_profiles[i] = row; else d.student_profiles.push(row)
        d.student_required_subjects = d.student_required_subjects.filter((x) => x.student_id !== student_id)
          .concat(s.subject_ids.map((subject_id) => ({ student_id, subject_id })))
      }, s.student_id ? 'Student updated.' : 'Student added.')
      return ok ? newId : null
    },

    deleteStudent: (student_id: number) => run((d) => {
      if (d.enquiries.some((e) => e.student_id === student_id)) return 'This student has enquiries, so the profile is kept for their history.'
      d.student_profiles = d.student_profiles.filter((s) => s.student_id !== student_id)
      d.student_required_subjects = d.student_required_subjects.filter((s) => s.student_id !== student_id)
    }, 'Student removed.'),

    createEnquiry: (p: { parent_profile_id: number; student_id: number; tutor_id: number; message: string; subject_ids: number[] }) => {
      let id = 0
      const ok = run((d) => {
        const err = R.canCreateEnquiry(d, p.parent_profile_id, p.tutor_id, p.student_id, p.subject_ids, p.message)
        if (err) return err
        id = nextId(d.enquiries, 'enquiry_id')
        d.enquiries.push({ enquiry_id: id, parent_profile_id: p.parent_profile_id, student_id: p.student_id, tutor_id: p.tutor_id, message: p.message.trim(), status: 'Pending', created_at: now(), updated_at: now() })
        p.subject_ids.forEach((subject_id) => d.enquiry_subjects.push({ enquiry_id: id, subject_id }))
      })
      return ok ? id : null
    },

    // ---------- enquiry lifecycle (both parties) ----------
    respond: (enquiry_id: number, user_id: number, type: 'Accepted' | 'Declined' | 'Message', text: string) => run((d) => {
      const e = enquiryOf(d, enquiry_id)
      const err = R.canRespond(d, e, user_id, type)
      if (err) return err
      if (type === 'Message' && !text.trim()) return 'Write a message first.'
      d.enquiry_responses.push({ response_id: nextId(d.enquiry_responses, 'response_id'), enquiry_id, responder_user_id: user_id, response_type: type, response_text: text.trim() || null, created_at: now() })
      if (type !== 'Message') e.status = type // fn_sync_enquiry_status
      touch(d, enquiry_id)
    }, type === 'Message' ? 'Message sent.' : `Enquiry ${type.toLowerCase()}.`),

    withdrawEnquiry: (enquiry_id: number) => run((d) => {
      const e = enquiryOf(d, enquiry_id)
      if (e.status !== 'Pending') return 'Only a pending enquiry can be withdrawn. Accepted enquiries need a cancellation request.'
      e.status = 'Cancelled'; touch(d, enquiry_id)
    }, 'Enquiry withdrawn.'),

    closeEnquiry: (enquiry_id: number) => run((d) => {
      const e = enquiryOf(d, enquiry_id)
      if (!R.ENQUIRY_TRANSITIONS[e.status].includes('Closed')) return `An enquiry that is ${e.status} cannot be closed.`
      e.status = 'Closed'; touch(d, enquiry_id)
    }, 'Enquiry closed. Lessons can still be reported and reviewed.'),

    requestCancellation: (enquiry_id: number, user_id: number, reason: string) => run((d) => {
      const err = R.canRequestCancellation(d, enquiryOf(d, enquiry_id), user_id)
      if (err) return err
      d.enquiry_cancellation_requests.push({ cancellation_request_id: nextId(d.enquiry_cancellation_requests, 'cancellation_request_id'), enquiry_id, requested_by_user_id: user_id,
        responded_by_user_id: null, reason: reason.trim() || null, status: 'Pending', requested_at: now(), responded_at: null })
    }, 'Cancellation requested. The other party needs to confirm it.'),

    respondCancellation: (id: number, user_id: number, decision: Exclude<CancellationStatus, 'Pending'>) => run((d) => {
      const c = d.enquiry_cancellation_requests.find((x) => x.cancellation_request_id === id)!
      const e = enquiryOf(d, c.enquiry_id)
      const { parentUser, tutorUser } = R.enquiryParties(d, e)
      if (c.status !== 'Pending') return 'This request has already been decided.'
      if (e.status !== 'Accepted') return 'The enquiry is no longer accepted.'
      if (user_id === c.requested_by_user_id || (user_id !== parentUser && user_id !== tutorUser)) return 'The response must come from the other party.'
      Object.assign(c, { status: decision, responded_by_user_id: user_id, responded_at: now() })
      if (decision === 'Confirmed') { e.status = 'Cancelled'; touch(d, e.enquiry_id) } // fn_cancel_request_apply
    }, decision === 'Confirmed' ? 'Cancellation confirmed. The enquiry is now cancelled.' : 'Cancellation request rejected.'),

    reportInteraction: (enquiry_id: number, user_id: number, type: InteractionType, status: InteractionStatus) => run((d) => {
      const err = R.canReportInteraction(d, enquiryOf(d, enquiry_id), user_id)
      if (err) return err
      if (!R.statusesFor(type).includes(status)) return 'That status is not valid for this lesson type.'
      d.tuition_interactions.push({ interaction_id: nextId(d.tuition_interactions, 'interaction_id'), enquiry_id, interaction_type: type, interaction_status: status,
        reported_by_user_id: user_id, reported_at: now(), confirmed_by_user_id: null, confirmed_at: null, dispute_status: 'None',
        trial_scheduled_at: null, trial_schedule_proposed_by_user_id: null, trial_schedule_confirmed_by_user_id: null, trial_schedule_confirmed_at: null,
        trial_outcome: null, trial_outcome_proposed: null, trial_outcome_proposed_by_user_id: null, trial_outcome_confirmer_user_id: null, trial_outcome_confirmed_at: null })
    }, 'Lesson reported. The other party will be asked to confirm it.'),

    proposeTrialSchedule: (enquiry_id: number, user_id: number, scheduled_at: string) => run((d) => {
      const e = enquiryOf(d, enquiry_id)
      const parties = R.enquiryParties(d, e)
      if (e.status !== 'Accepted') return 'A trial can be scheduled only after the tutor accepts the enquiry.'
      if (user_id !== parties.parentUser && user_id !== parties.tutorUser) return 'That enquiry was not found.'
      if (d.tuition_interactions.some((i) => i.enquiry_id === enquiry_id)) return 'An interaction has already been reported for this enquiry.'
      d.tuition_interactions.push({ interaction_id: nextId(d.tuition_interactions, 'interaction_id'), enquiry_id, interaction_type: 'TRIAL_LESSON', interaction_status: 'Scheduled',
        reported_by_user_id: user_id, reported_at: now(), confirmed_by_user_id: null, confirmed_at: null, dispute_status: 'None',
        trial_scheduled_at: scheduled_at, trial_schedule_proposed_by_user_id: user_id, trial_schedule_confirmed_by_user_id: null, trial_schedule_confirmed_at: null,
        trial_outcome: null, trial_outcome_proposed: null, trial_outcome_proposed_by_user_id: null, trial_outcome_confirmer_user_id: null, trial_outcome_confirmed_at: null })
    }, 'Trial time proposed.'),

    replaceTrialSchedule: (id: number, user_id: number, scheduled_at: string) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === id)!
      const e = enquiryOf(d, i.enquiry_id)
      const parties = R.enquiryParties(d, e)
      if (i.interaction_type !== 'TRIAL_LESSON' || e.status !== 'Accepted' || i.trial_schedule_confirmed_at) return 'A confirmed or unavailable schedule cannot be changed.'
      if (user_id !== parties.parentUser && user_id !== parties.tutorUser) return 'That interaction was not found.'
      i.trial_scheduled_at = scheduled_at; i.trial_schedule_proposed_by_user_id = user_id
    }, 'Trial time updated.'),

    confirmTrialSchedule: (id: number, user_id: number) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === id)!
      const e = enquiryOf(d, i.enquiry_id)
      const parties = R.enquiryParties(d, e)
      if (i.trial_schedule_confirmed_at) return 'This trial schedule is already confirmed.'
      if (user_id === i.trial_schedule_proposed_by_user_id) return 'The other participant must confirm the latest schedule.'
      if (user_id !== parties.parentUser && user_id !== parties.tutorUser) return 'That interaction was not found.'
      i.trial_schedule_confirmed_by_user_id = user_id; i.trial_schedule_confirmed_at = now(); i.confirmed_by_user_id = user_id; i.confirmed_at = i.trial_schedule_confirmed_at
    }, 'Trial schedule confirmed.'),

    recordTrialOutcome: (id: number, user_id: number, outcome: 'Completed' | 'Cancelled' | 'Not Held') => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === id)!
      const e = enquiryOf(d, i.enquiry_id)
      const parties = R.enquiryParties(d, e)
      if (!i.trial_schedule_confirmed_at) return 'A trial outcome can be recorded only after its schedule is confirmed.'
      if (i.trial_outcome) return 'The trial outcome has been confirmed and is final.'
      if (user_id !== parties.parentUser && user_id !== parties.tutorUser) return 'That interaction was not found.'
      if (!i.trial_outcome_proposed) {
        i.trial_outcome_proposed = outcome; i.trial_outcome_proposed_by_user_id = user_id
        i.trial_outcome_confirmer_user_id = user_id === parties.parentUser ? parties.tutorUser : parties.parentUser
      } else {
        if (user_id !== i.trial_outcome_confirmer_user_id) return 'Only the other participant may confirm or replace the pending outcome.'
        if (outcome === i.trial_outcome_proposed) {
          i.trial_outcome = outcome; i.trial_outcome_confirmed_at = now(); i.interaction_status = outcome
        } else {
          i.trial_outcome_confirmer_user_id = i.trial_outcome_proposed_by_user_id
          i.trial_outcome_proposed_by_user_id = user_id; i.trial_outcome_proposed = outcome
        }
      }
    }, 'Trial outcome updated.'),

    updateInteractionStatus: (id: number, user_id: number, status: InteractionStatus) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === id)!
      if (i.confirmed_by_user_id) return 'A confirmed lesson can only change its dispute status.'
      if (i.reported_by_user_id !== user_id) return 'Only the person who reported this lesson can update it.'
      i.interaction_status = status
    }, 'Lesson status updated.'),

    confirmInteraction: (id: number, user_id: number) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === id)!
      const err = R.canConfirm(d, i, user_id)
      if (err) return err
      i.confirmed_by_user_id = user_id; i.confirmed_at = now()
    }, 'Lesson confirmed.'),

    disputeInteraction: (id: number) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === id)!
      if (i.dispute_status !== 'None') return 'This lesson has already been disputed.'
      i.dispute_status = 'Disputed'
    }, 'Dispute raised. An admin will review it.'),

    writeReview: (interaction_id: number, parent_profile_id: number, rating: number, text: string) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === interaction_id)!
      const e = enquiryOf(d, i.enquiry_id)
      if (e.parent_profile_id !== parent_profile_id) return 'Only the parent of this enquiry can review it.'
      const err = R.reviewBlocker(d, i)
      if (err) return err
      if (rating < 1 || rating > 5) return 'Choose a rating from 1 to 5 stars.'
      if (text.length > 500) return 'Keep the review under 500 characters.'
      d.reviews.push({ review_id: nextId(d.reviews, 'review_id'), interaction_id, parent_profile_id, tutor_id: e.tutor_id, rating, review_text: text.trim() || null, moderation_status: 'visible', created_at: now() })
    }, 'Thanks — your review is published.'),

    // ---------- tutor ----------
    updateTutor: (tutor_id: number, input: Partial<Pick<TutorProfile, typeof R.IMPORTANT_FIELDS[number]>> & { student_home_areas?: DemoArea[] }) => {
      const { student_home_areas, ...patch } = input
      let sentBack = false
      const ok = run((d) => {
        const t = d.tutor_profiles.find((x) => x.tutor_id === tutor_id)!
        const next = { ...t, ...patch }
        if (!R.MODES.some((m) => R.offersMode(next, m))) return 'Offer at least one way of teaching: student’s home, your home or online.'
        if (next.offers_tutor_home_tuition && !next.tutor_home_area) return 'Choose the Service Area of your home to teach there.'
        const areas = [...(student_home_areas ?? []), ...(patch.tutor_home_area ? [patch.tutor_home_area] : [])]
        if (areas.some((a) => a.locality_id !== null && !d.localities.some((l) => l.locality_id === a.locality_id && l.city === a.service_area && l.is_listed))) return 'Choose a Locality within its Service Area.'
        if (!next.qualifications_summary.trim()) return 'Qualifications summary cannot be empty.'
        if (next.experience_years < 0) return 'Experience cannot be negative.'
        for (const mode of R.MODES) {
          if (R.offersMode(t, mode) && !R.offersMode(next, mode) && d.tutor_fee_options.some((f) => f.tutor_id === tutor_id && f.teaching_mode === mode && f.is_active)) {
            return `Turn off your “${R.MODE_LABEL[mode]}” fee options before turning off that way of teaching.`
          }
        }
        const place = (a: DemoArea | null) => JSON.stringify(a && [a.service_area, a.locality_id])
        const changed = R.IMPORTANT_FIELDS.some((k) => (k === 'tutor_home_area' ? next.offers_tutor_home_tuition && place(next[k]) !== place(t[k]) : next[k] !== t[k]))
        if (t.profile_status === 'published' && changed) { next.profile_status = 'pending_review'; next.submitted_for_review_at = now(); sentBack = true }
        Object.assign(t, next)
        if (student_home_areas) d.tutor_service_areas = [...d.tutor_service_areas.filter((a) => a.tutor_id !== tutor_id), ...student_home_areas.map((a) => ({ tutor_id, ...a }))]
      })
      if (ok) notify(sentBack ? 'Saved. Important changes send a published profile back to review, so it is hidden until approved.' : 'Profile saved.', sentBack ? 'info' : 'success')
      return ok
    },

    setTutorLinks: (tutor_id: number, kind: LinkKind, ids: number[]) => run((d) => {
      const [table, key] = LINK_TABLE[kind]
      const rows = d[table] as unknown as Record<string, number>[]
      if (kind === 'languages' && !ids.length && d.tutor_profiles.find((t) => t.tutor_id === tutor_id)?.profile_status === 'published') {
        return 'A published tutor must keep at least one teaching language.'
      }
      const kept = rows.filter((r) => r.tutor_id !== tutor_id)
      ;(d as unknown as Record<string, unknown>)[table] = [...kept, ...ids.map((v) => ({ tutor_id, [key]: v }))]
    }, 'Saved.'),

    /** add_tutor_offerings: one board, a class range inside one level, and subjects. Existing rows are kept. */
    addOfferings: (tutor_id: number, change: R.OfferingChange) => {
      let added = 0, sentBack = false
      const ok = run((d) => {
        const res = R.expandOfferingChange(d, tutor_id, change)
        if ('error' in res) return res.error
        const have = new Set(d.tutor_offerings.filter((o) => o.tutor_id === tutor_id).map((o) => `${o.board_id}:${o.grade_id}:${o.subject_id}`))
        const fresh = res.rows.filter((o) => !have.has(`${o.board_id}:${o.grade_id}:${o.subject_id}`))
        d.tutor_offerings.push(...fresh)
        added = fresh.length
        const t = d.tutor_profiles.find((x) => x.tutor_id === tutor_id)!
        if (added && t.profile_status === 'published') { t.profile_status = 'pending_review'; t.submitted_for_review_at = now(); sentBack = true } // fn_offering_review_insert
      })
      if (ok) notify(added ? (sentBack ? `${added} added. Changing what you teach sends a published profile back to review.` : `${added} offering${added === 1 ? '' : 's'} added.`) : 'Those offerings already exist.', sentBack || !added ? 'info' : 'success')
      return ok ? added : null
    },

    /** remove_tutor_offerings: blocked while an active fee uses the last offering of a subject. */
    removeOfferings: (tutor_id: number, change: R.OfferingChange) => {
      let removed = 0, sentBack = false
      const ok = run((d) => {
        const res = R.expandOfferingChange(d, tutor_id, change)
        if ('error' in res) return res.error
        const gone = new Set(res.rows.map((o) => `${o.board_id}:${o.grade_id}:${o.subject_id}`))
        const hit = d.tutor_offerings.filter((o) => o.tutor_id === tutor_id && gone.has(`${o.board_id}:${o.grade_id}:${o.subject_id}`))
        if (!hit.length) return 'None of those offerings exist.'
        const err = R.removeOfferingBlocker(d, tutor_id, hit)
        if (err) return err
        d.tutor_offerings = d.tutor_offerings.filter((o) => !(o.tutor_id === tutor_id && gone.has(`${o.board_id}:${o.grade_id}:${o.subject_id}`)))
        removed = hit.length
        const t = d.tutor_profiles.find((x) => x.tutor_id === tutor_id)!
        if (t.profile_status === 'published') {
          if (!d.tutor_offerings.some((o) => o.tutor_id === tutor_id)) return 'A published tutor must keep at least one offering.'
          t.profile_status = 'pending_review'; t.submitted_for_review_at = now(); sentBack = true // fn_offering_review_delete
        }
      })
      if (ok) notify(sentBack ? `${removed} removed. Changing what you teach sends a published profile back to review.` : `${removed} offering${removed === 1 ? '' : 's'} removed.`, sentBack ? 'info' : 'success')
      return ok ? removed : null
    },

    addFeeOption: (tutor_id: number, f: { subject_id: number; teaching_mode: TeachingMode; amount_inr: number; fee_unit: FeeUnit }) => run((d) => {
      const err = R.feeOptionBlocker(d, tutor_id, f.subject_id, f.teaching_mode, f.amount_inr)
      if (err) return err
      d.tutor_fee_options.push({ fee_option_id: nextId(d.tutor_fee_options, 'fee_option_id'), tutor_id, ...f, is_active: true })
    }, 'Fee option added.'),

    setFeeOptionActive: (fee_option_id: number, active: boolean) => run((d) => {
      const f = d.tutor_fee_options.find((x) => x.fee_option_id === fee_option_id)!
      if (active) { const err = R.feeOptionBlocker(d, f.tutor_id, f.subject_id, f.teaching_mode, f.amount_inr); if (err) return err }
      f.is_active = active
    }, active ? 'Fee option turned on.' : 'Fee option turned off.'),

    addAvailability: (tutor_id: number, day: number, start: string, end: string) => run((d) => {
      const err = R.availabilityBlocker(d, tutor_id, day, start, end)
      if (err) return err
      d.tutor_availability.push({ availability_id: nextId(d.tutor_availability, 'availability_id'), tutor_id, day_of_week: day, start_time: start, end_time: end, is_active: true })
    }, 'Time slot added.'),

    removeAvailability: (availability_id: number) => run((d) => { d.tutor_availability.find((a) => a.availability_id === availability_id)!.is_active = false }, 'Time slot removed.'),

    submitVerification: (tutor_id: number, type: VerificationType, reference: string) => run((d) => {
      const latest = d.verification_records.filter((v) => v.tutor_id === tutor_id && v.verification_type === type).at(-1)
      if (latest?.status === 'pending') return 'A document of this type is already waiting for review.'
      if (latest?.status === 'approved') return 'This document is already approved.'
      if (!reference.trim()) return 'Add a document reference.'
      d.verification_records.push({ verification_id: nextId(d.verification_records, 'verification_id'), tutor_id, verification_type: type, status: 'pending', reviewed_by_admin_id: null, reviewed_at: null, document_reference: reference.trim() })
    }, 'Document submitted for review.'),

    submitForReview: (tutor_id: number) => run((d) => {
      const t = d.tutor_profiles.find((x) => x.tutor_id === tutor_id)!
      if (t.profile_status === 'pending_review') return 'Your profile is already waiting for review.'
      if (t.profile_status === 'published') return 'Your profile is already published.'
      t.profile_status = 'pending_review'; t.submitted_for_review_at = now()
    }, 'Submitted for review.'),

    // ---------- admin ----------
    moderateProfile: (tutor_id: number, decision: ModerationDecision, reason: string) => {
      let message = ''
      const ok = run((d) => {
        if (decision !== 'approved' && !reason.trim()) return 'A reason is required when rejecting or requesting changes.'
        const t = d.tutor_profiles.find((x) => x.tutor_id === tutor_id)!
        d.profile_moderation_records.push({ moderation_id: nextId(d.profile_moderation_records, 'moderation_id'), tutor_id, admin_user_id: session.adminUserId, decision, reason: reason.trim() || null, created_at: now() })
        if (decision !== 'approved') {
          if (t.profile_status === 'pending_review' || t.profile_status === 'published') t.profile_status = decision // fn_profile_moderation_sync
          message = decision === 'rejected' ? 'Profile rejected.' : 'Changes requested from the tutor.'
          return
        }
        if (t.profile_status !== 'pending_review') { message = 'Approval recorded.'; return }
        const missing = R.demoPublicationMissing(d, t)
        if (missing.length) message = `Approved, but it can’t be published yet. Missing: ${missing.join(', ')}.`
        else { t.profile_status = 'published'; message = 'Approved and published.' }
      })
      if (ok) notify(message, message.startsWith('Approved, but') ? 'info' : 'success')
      return ok
    },

    reviewVerification: (verification_id: number, status: 'approved' | 'rejected') => run((d) => {
      const v = d.verification_records.find((x) => x.verification_id === verification_id)!
      if (v.status !== 'pending') return 'A decided verification record cannot change.'
      Object.assign(v, { status, reviewed_by_admin_id: session.adminUserId, reviewed_at: now() })
    }, status === 'approved' ? 'Document approved.' : 'Document rejected.'),

    setAccountStatus: (user_id: number, status: AccountStatus) => run((d) => { d.users.find((u) => u.user_id === user_id)!.account_status = status },
      status === 'suspended' ? 'Account suspended. Their profile is hidden from search.' : 'Account reactivated.'),

    resolveDispute: (interaction_id: number) => run((d) => {
      const i = d.tuition_interactions.find((x) => x.interaction_id === interaction_id)!
      if (i.dispute_status !== 'Disputed') return 'Only a disputed lesson can be resolved.'
      i.dispute_status = 'Resolved'
    }, 'Dispute marked resolved.'),

    moderateReview: (review_id: number, decision: ReviewDecision, reason: string) => run((d) => {
      if (decision === 'hide' && !reason.trim()) return 'A reason is required to hide a review.'
      d.review_moderation_records.push({ review_moderation_id: nextId(d.review_moderation_records, 'review_moderation_id'), review_id, admin_user_id: session.adminUserId, decision, reason: reason.trim() || null, created_at: now() })
      d.reviews.find((r) => r.review_id === review_id)!.moderation_status = decision === 'hide' ? 'hidden' : 'visible' // fn_review_moderation_sync
    }, decision === 'hide' ? 'Review hidden.' : 'Review restored.'),

    // ---------- registration (demo) ----------
    /** Step 1 of tutor sign-up: the account and an empty draft profile, like the backend's register call. Everything else is added through the tutor actions. */
    registerTutorAccount: (f: { full_name: string; email: string; phone: string }) => {
      let userId = 0
      const ok = run((d) => {
        if (f.full_name.trim().length < 3) return 'Enter your full name.'
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return 'Enter a valid email address.'
        if (d.users.some((u) => u.email.toLowerCase() === f.email.trim().toLowerCase())) return 'An account with this email already exists.'
        userId = nextId(d.users, 'user_id')
        d.users.push({ user_id: userId, full_name: f.full_name.trim(), email: f.email.trim(), phone: f.phone.trim() || null, password_hash: '', role: 'tutor', account_status: 'active', created_at: now() })
        d.tutor_profiles.push({ tutor_id: nextId(d.tutor_profiles, 'tutor_id'), user_id: userId, bio: null, qualifications_summary: '', experience_years: 0, photo_url: null,
          offers_home_tuition: false, offers_online_tuition: false, offers_tutor_home_tuition: false, tutor_home_area: null, profile_status: 'draft', time_zone: 'Asia/Kolkata', submitted_for_review_at: null })
      }, 'Account created.')
      if (ok) setSession((s) => ({ ...s, tutorUserId: userId }))
      return ok ? userId : null
    },

    createTutorAccount: (f: NewTutorInput, submit: boolean) => {
      let tutorId = 0
      const ok = run((d) => {
        if (d.users.some((u) => u.email.toLowerCase() === f.email.toLowerCase())) return 'An account with this email already exists.'
        const user_id = nextId(d.users, 'user_id')
        tutorId = nextId(d.tutor_profiles, 'tutor_id')
        d.users.push({ user_id, full_name: f.full_name.trim(), email: f.email.trim(), phone: f.phone.trim() || null, password_hash: '', role: 'tutor', account_status: 'active', created_at: now() })
        d.tutor_profiles.push({ tutor_id: tutorId, user_id, bio: f.bio.trim(), qualifications_summary: f.qualifications_summary.trim(), experience_years: f.experience_years, photo_url: null,
          offers_home_tuition: f.offers_home_tuition, offers_online_tuition: f.offers_online_tuition,
          offers_tutor_home_tuition: f.offers_tutor_home_tuition, tutor_home_area: f.offers_tutor_home_tuition ? f.tutor_home_area : null, profile_status: submit ? 'pending_review' : 'draft', time_zone: 'Asia/Kolkata', submitted_for_review_at: submit ? now() : null })
        for (const c of f.offerings) {
          const res = R.expandOfferingChange(d, tutorId, c)
          if ('error' in res) return res.error
          d.tutor_offerings.push(...res.rows.filter((o) => !d.tutor_offerings.some((x) => x.tutor_id === o.tutor_id && x.board_id === o.board_id && x.grade_id === o.grade_id && x.subject_id === o.subject_id)))
        }
        f.student_home_areas.forEach((a) => d.tutor_service_areas.push({ tutor_id: tutorId, ...a }))
        f.language_ids.forEach((v) => d.tutor_teaching_languages.push({ tutor_id: tutorId, language_id: v }))
        d.tutor_fee_options.push({ fee_option_id: nextId(d.tutor_fee_options, 'fee_option_id'), tutor_id: tutorId, ...f.fee, is_active: true })
        f.slots.forEach((s) => d.tutor_availability.push({ availability_id: nextId(d.tutor_availability, 'availability_id'), tutor_id: tutorId, ...s, is_active: true }))
        setSession((s) => ({ ...s, tutorUserId: user_id }))
      })
      return ok ? tutorId : null
    },
  }

  const resetDemo = () => {
    clearDemoData()
    const seed = buildSeed(); dbRef.current = seed; setDb(seed); setSession(DEFAULT_SESSION); resetClientState()
    notify('Demo data reset to the original sample state.', 'info')
  }

  return {
    db, loading, session, sessionRef, setSession, parentProfile, tutorProfile,
    notify, resetDemo, dbRef, takeLastError, ...actions,
  }
}

export type Store = ReturnType<typeof useStoreValue>
const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const value = useStoreValue()
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useStore must be used inside StoreProvider')
  return c
}

/** Convenience lookups used across pages. */
export function useLookups() {
  const { db } = useStore()
  return useMemo(() => ({
    subjects: db.subjects.filter((s) => s.is_active),
    boards: db.education_boards.filter((b) => b.is_active),
    grades: [...db.grades].sort((a, b) => a.sort_order - b.sort_order),
    localities: db.localities.filter((l) => l.is_active),
    languages: db.languages,
    subjectName: (id: number) => db.subjects.find((s) => s.subject_id === id)?.subject_name ?? '—',
    boardName: (id: number) => db.education_boards.find((b) => b.board_id === id)?.board_name ?? '—',
    gradeName: (id: number) => db.grades.find((g) => g.grade_id === id)?.grade_name ?? '—',
    localityName: (id: number) => db.localities.find((l) => l.locality_id === id)?.locality_name ?? '—',
    userName: (id: number | null) => (id ? db.users.find((u) => u.user_id === id)?.full_name ?? '—' : '—'),
  }), [db])
}
