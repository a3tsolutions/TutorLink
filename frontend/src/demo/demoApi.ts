/**
 * DEMO ADAPTER: implements TutorLinkApi on top of the existing demo store (src/db/store.tsx).
 *
 * - The store is the ONLY data source. Nothing is copied or cached here.
 * - Never used in API mode and never a fallback for it: callers choose it only when DATA_MODE === 'demo'.
 * - No React hooks. The caller passes getters, so the adapter always sees the latest store and acting role:
 *       const api = createDemoApi(() => storeRef.current, () => role)
 * - Dependency direction: src/demo -> src/api (types, errors, ids) and src/db. Neither imports src/demo.
 * - ids are numbers inside the store and strings at this boundary.
 * - Demo-only behaviour is marked DEMO. Methods the demo cannot honestly support throw ApiError code 'demo_unsupported'
 *   instead of returning fake success.
 */
import type { Store } from '../db/store'
import type * as D from '../db/schema'
import * as Q from '../db/queries'
import * as R from '../db/rules'
import { SERVICE_AREAS } from '../db/demoLocalities'
import { needsAction } from '../db/enquiryView'
import { ApiError, type ApiErrorKind } from '../api/errors'
import { hhmm, toId, type Id } from '../api/ids'
import type { TutorLinkApi } from '../api/services'
import type {
  AdminPendingVerification, AdminQueueRow, AdminReviewRow, AdminTutorTrialPair, EditableFeeOption, EditableSlot, EnquiryThread, InboxRow, MyReviewRow, OfferingRow,
  Page, PublicLocation, PublicTutorProfile, ReferenceData, Role, SessionUser, StudentRow, TutorDashboard, TutorProfileForEdit, TutorSearchRow,
} from '../api/types'
import type { LocationArea } from '../data/locationAreas'

const s = (n: number): Id => toId(n)
const fail = (kind: ApiErrorKind, status: number, message: string, code?: string) => new ApiError({ kind, status, message, serverMessage: message, code })
const num = (id: Id | null | undefined, label = 'id'): number => {
  if (typeof id !== 'string' || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) throw fail('validation', 400, `Invalid ${label}.`)
  return Number(id)
}
const unsupported = (what: string) => fail('unknown', 501, `${what} is not available in demo mode.`, 'demo_unsupported')
const notFound = () => fail('not_found', 404, 'We could not find that. It may have been removed or is not available to you.')
const forbidden = (m = 'You do not have permission to do that.') => fail('forbidden', 403, m)

function paged<T>(rows: T[], q?: Page, dflt?: number): T[] {
  const limit = q?.limit ?? dflt
  const offset = q?.offset ?? 0
  return limit === undefined ? rows.slice(offset) : rows.slice(offset, offset + Math.min(Math.max(limit, 1), 100))
}

export function createDemoApi(getStore: () => Store, getActor: () => Role): TutorLinkApi {
  const S = () => getStore()
  const db = (): D.DB => S().dbRef.current
  /** Actions return false/null after recording the real reason via takeLastError(). Never report false success. */
  const must = <T,>(v: T | null | false): T => {
    if (v === null || v === false) throw fail('validation', 422, S().takeLastError() ?? 'The change could not be saved.')
    return v as T
  }
  const userName = (id: number | null | undefined) => db().users.find((u) => u.user_id === id)?.full_name ?? ''
  const gradeName = (id: number) => db().grades.find((g) => g.grade_id === id)?.grade_name ?? ''
  const boardName = (id: number) => db().education_boards.find((b) => b.board_id === id)?.board_name ?? ''
  const subjectName = (id: number) => db().subjects.find((x) => x.subject_id === id)?.subject_name ?? ''

  // ---------- acting user (the demo's sample-account switcher stands in for the session) ----------
  const needRole = (role: Role) => { if (getActor() !== role) throw forbidden(`This needs a ${role} account.`) }
  const parent = () => {
    needRole('parent')
    const p = db().parent_profiles.find((x) => x.user_id === S().sessionRef.current.parentUserId)
    if (!p) throw notFound()
    return p
  }
  const tutor = () => {
    needRole('tutor')
    const t = db().tutor_profiles.find((x) => x.user_id === S().sessionRef.current.tutorUserId)
    if (!t) throw notFound()
    return t
  }
  const actorUserId = () => { const cur = S().sessionRef.current; return getActor() === 'parent' ? cur.parentUserId : getActor() === 'tutor' ? cur.tutorUserId : cur.adminUserId }
  const admin = () => needRole('admin')

  /** An enquiry the acting user is a party to, else not_found (like row-level visibility). */
  const myEnquiry = (id: Id) => {
    const e = db().enquiries.find((x) => x.enquiry_id === num(id, 'enquiry id'))
    if (!e) throw notFound()
    const { parentUser, tutorUser } = R.enquiryParties(db(), e)
    const uid = actorUserId()
    if (getActor() === 'admin' || (uid !== parentUser && uid !== tutorUser)) throw notFound()
    return e
  }
  const myInteraction = (id: Id) => {
    const i = db().tuition_interactions.find((x) => x.interaction_id === num(id, 'interaction id'))
    if (!i) throw notFound()
    myEnquiry(s(i.enquiry_id))
    return i
  }

  // ---------- shapers ----------
  const publicArea = (a: Q.AreaView) => ({ locality_id: a.locality_id === null ? null : s(a.locality_id), locality_name: a.locality_name, city: a.city })
  const publicLocation = (a: Q.AreaView): PublicLocation => ({
    service_area: a.city, locality_id: a.locality_id === null ? null : s(a.locality_id), locality_name: a.locality_id === null ? null : a.locality_name, specific_area: a.specific_area,
  })
  const editArea = (a: D.DemoArea) => ({ service_area: a.service_area, locality_id: a.locality_id === null ? null : s(a.locality_id), specific_area: a.specific_area })
  const demoArea = (a: LocationArea): D.DemoArea => ({ service_area: a.service_area, locality_id: a.locality_id === null ? null : num(a.locality_id, 'locality'), specific_area: a.specific_area })
  const searchRow = (t: Q.TutorView, mode?: D.TeachingMode): TutorSearchRow => ({
    tutor_id: s(t.tutor_id), full_name: t.full_name, bio: t.bio, qualifications_summary: t.qualifications_summary, experience_years: t.experience_years,
    photo_url: t.photo_url, offers_home_tuition: t.offers_home_tuition, offers_online_tuition: t.offers_online_tuition, time_zone: t.time_zone,
    review_count: t.review_count, avg_rating: t.avg_rating, offers_tutor_home_tuition: t.offers_tutor_home_tuition,
    home_locality_id: t.offers_tutor_home_tuition && t.home_locality ? publicArea(t.home_locality).locality_id : null,
    home_locality_name: t.offers_tutor_home_tuition ? t.home_locality?.locality_name ?? null : null,
    // DEMO: tutor_home matches the same locality only (no coordinates), so 0 means "same locality", not a measured distance.
    distance_km: mode === 'tutor_home' ? 0 : null,
    // PROPOSED summary fields (see TutorSearchSummary): the demo supplies them so the cards work; a real backend must implement them.
    offerings: offeringRows(t.offerings),
    fee_options: t.fee_options.map((f) => ({ fee_option_id: s(f.fee_option_id), tutor_id: s(f.tutor_id), subject_id: s(f.subject_id), subject_name: f.subject_name, teaching_mode: f.teaching_mode, amount_inr: f.amount_inr, fee_unit: f.fee_unit })),
    service_areas: t.offers_home_tuition ? t.localities.map(publicArea) : [],
    tutor_home_area: t.offers_tutor_home_tuition && t.home_locality ? publicLocation(t.home_locality) : null,
    student_home_areas: t.offers_home_tuition ? t.localities.map(publicLocation) : [],
    available_days: [...new Set(t.availability.map((a) => a.day_of_week))].sort((a, b) => a - b),
    identity_status: t.identity_status,
    qualification_status: t.qualification_status,
  })
  const offeringRows = (rows: D.TutorOffering[]): OfferingRow[] => Q.groupOfferings(db(), rows).map((g) => ({
    board_id: s(g.board_id), board_name: boardName(g.board_id), from_class: gradeName(g.from_grade_id), to_class: gradeName(g.to_grade_id), subjects: g.subject_ids.map(subjectName),
  }))
  const feeRow = (f: D.TutorFeeOption): EditableFeeOption => ({ fee_option_id: s(f.fee_option_id), subject_id: s(f.subject_id), subject_name: subjectName(f.subject_id), teaching_mode: f.teaching_mode, amount_inr: f.amount_inr, fee_unit: f.fee_unit, is_active: f.is_active })
  const slotRow = (a: D.TutorAvailability): EditableSlot => ({ availability_id: s(a.availability_id), day_of_week: a.day_of_week, start_time: `${a.start_time}:00`, end_time: `${a.end_time}:00`, is_active: a.is_active })
  const sessionUser = (): SessionUser => {
    const role = getActor()
    const uid = actorUserId()
    const u = db().users.find((x) => x.user_id === uid)
    if (!u) throw fail('unauthenticated', 401, 'No sample account selected.')
    const pp = role === 'parent' ? db().parent_profiles.find((p) => p.user_id === uid) : undefined
    const tp = role === 'tutor' ? db().tutor_profiles.find((t) => t.user_id === uid) : undefined
    return { user_id: s(u.user_id), full_name: u.full_name, role, account_status: u.account_status, parent_profile_id: pp ? s(pp.parent_profile_id) : null, tutor_id: tp ? s(tp.tutor_id) : null, ...(pp ? { preferred_contact_method: pp.preferred_contact_method ?? null } : {}) }
  }
  const inboxRow = (e: D.Enquiry, role: 'parent' | 'tutor'): InboxRow => {
    const d = db()
    const st = d.student_profiles.find((x) => x.student_id === e.student_id)
    const { parentUser, tutorUser } = R.enquiryParties(d, e)
    const last = d.enquiry_responses.filter((r) => r.enquiry_id === e.enquiry_id).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1)
    return {
      enquiry_id: s(e.enquiry_id), my_role: role, status: e.status, message: e.message, created_at: e.created_at, updated_at: e.updated_at,
      student_id: s(e.student_id), student_name: st?.student_name ?? null, board_name: st ? boardName(st.board_id) : '', grade_name: st ? gradeName(st.grade_id) : '',
      tutor_id: s(e.tutor_id), tutor_name: userName(tutorUser), parent_name: userName(parentUser), other_party_name: userName(role === 'parent' ? tutorUser : parentUser),
      subjects: d.enquiry_subjects.filter((x) => x.enquiry_id === e.enquiry_id).map((x) => subjectName(x.subject_id)),
      last_response_type: last?.response_type ?? null, last_response_text: last?.response_text ?? null, last_response_at: last?.created_at ?? null,
      pending_cancellation: d.enquiry_cancellation_requests.some((c) => c.enquiry_id === e.enquiry_id && c.status === 'Pending'),
      // PROPOSED field (see InboxRow.needs_my_action): the demo computes it; a real backend must implement it.
      needs_my_action: needsAction(d, e, actorUserId()),
    }
  }
  const studentRow = (st: D.StudentProfile): StudentRow => {
    const ids = db().student_required_subjects.filter((x) => x.student_id === st.student_id).map((x) => x.subject_id)
    return {
      student_id: s(st.student_id), student_name: st.student_name, board_id: s(st.board_id), board_name: boardName(st.board_id), grade_id: s(st.grade_id), grade_name: gradeName(st.grade_id),
      education_level: Q.levelOfGrade(db(), st.grade_id)!, required_subject_ids: ids.map(s), required_subjects: ids.map(subjectName),
    }
  }
  const latestVerification = (tutor_id: number, type: D.VerificationType) => db().verification_records.filter((v) => v.tutor_id === tutor_id && v.verification_type === type).at(-1)

  return {
    auth: {
      // DEMO: there is no password login. The Demo menu picks a sample account; currentUser reports that sample account.
      // DEMO: only tutor registration is supported: it creates the account and an empty draft profile, like the backend's register call,
      // and makes it the acting tutor. Nobody is really logged in, and no password is stored.
      signUp: async (input) => {
        if (input.role !== 'tutor') throw unsupported('Parent sign-up')
        must(S().registerTutorAccount({ full_name: input.full_name, email: input.email, phone: input.phone ?? '' }))
        return { message: 'Your demo tutor account has been created.' }
      },
      requestPasswordReset: async () => { throw unsupported('Password reset') },
      completePasswordReset: async () => { throw unsupported('Password reset') },
      verifyEmail: async () => { throw unsupported('Email verification') },
      resendVerificationEmail: async () => { throw unsupported('Email verification') },
      login: async () => { throw unsupported('Login') },
      logout: async () => { throw unsupported('Logout') },
      currentUser: async () => sessionUser(),
    },
    reference: {
      get: async (): Promise<ReferenceData> => {
        const d = db()
        return {
          boards: d.education_boards.filter((b) => b.is_active).map((b) => ({ board_id: s(b.board_id), board_name: b.board_name })),
          grades: [...d.grades].sort((a, b) => a.sort_order - b.sort_order).map((g) => ({ grade_id: s(g.grade_id), grade_name: g.grade_name, education_level: g.education_level, sort_order: g.sort_order })),
          subjects: d.subjects.filter((x) => x.is_active).map((x) => ({ subject_id: s(x.subject_id), subject_name: x.subject_name, levels: d.subject_levels.filter((l) => l.subject_id === x.subject_id).map((l) => l.education_level) })),
          languages: d.languages.map((l) => ({ language_id: s(l.language_id), language_name: l.language_name })),
          localities: d.localities.filter((l) => l.is_active).map((l) => ({ locality_id: s(l.locality_id), locality_name: l.locality_name, city: l.city, is_listed: !!l.is_listed })),
          service_areas: SERVICE_AREAS,
        }
      },
      subjectsForLevel: async (level) => Q.subjectsForLevel(db(), level).map((x) => ({ subject_id: s(x.subject_id), subject_name: x.subject_name })),
    },
    discovery: {
      search: async (p) => {
        let rows: Q.TutorView[]
        try {
          rows = Q.searchTutors(db(), {
            mode: p.mode, locality_id: p.locality_id ? num(p.locality_id) : null, subject_id: p.subject_id ? num(p.subject_id) : null,
            board_id: p.board_id ? num(p.board_id) : null, grade_id: p.grade_id ? num(p.grade_id) : null, language_id: p.language_id ? num(p.language_id) : null,
          })
        } catch (e) {
          if (e instanceof ApiError) throw e
          throw fail('validation', 422, e instanceof Error ? e.message : 'Invalid search.')
        }
        return paged(rows, p).map((t) => searchRow(t, p.mode)) // max_distance_km is ignored in demo (exact-locality matching only)
      },
      profile: async (id): Promise<PublicTutorProfile> => {
        const t = Q.tutorView(db(), num(id, 'tutor id'))
        if (!t || !t.is_public) throw notFound()
        const { distance_km: _omit, ...base } = searchRow(t)
        void _omit
        return {
          ...base,
          languages: t.languages.map((l) => l.language_name),
          offerings: offeringRows(t.offerings),
          fee_options: t.fee_options.map((f) => ({ fee_option_id: s(f.fee_option_id), tutor_id: s(f.tutor_id), subject_id: s(f.subject_id), subject_name: f.subject_name, teaching_mode: f.teaching_mode, amount_inr: f.amount_inr, fee_unit: f.fee_unit })),
          service_areas: t.offers_home_tuition ? t.localities.map(publicArea) : [],
          availability: t.availability.map((a) => ({ day_of_week: a.day_of_week, start_time: `${a.start_time}:00`, end_time: `${a.end_time}:00` })),
          recent_reviews: Q.publicReviews(db(), t.tutor_id).slice(0, 10).map((r) => ({ review_id: s(r.review_id), rating: r.rating, review_text: r.review_text, created_at: r.created_at })),
        }
      },
    },
    parent: {
      students: async () => { const pp = parent(); return db().student_profiles.filter((x) => x.parent_profile_id === pp.parent_profile_id).map(studentRow) },
      createStudent: async (input) => {
        const pp = parent()
        const id = must(S().saveStudent({ parent_profile_id: pp.parent_profile_id, student_name: input.student_name ?? '', board_id: num(input.board_id, 'board'), grade_id: num(input.grade_id, 'class'), subject_ids: input.required_subject_ids.map((x) => num(x, 'subject')) }))
        return { student_id: s(id) }
      },
      updateStudent: async (id, input) => {
        const pp = parent()
        const sid = num(id, 'student id')
        if (!db().student_profiles.some((x) => x.student_id === sid && x.parent_profile_id === pp.parent_profile_id)) throw notFound()
        must(S().saveStudent({ student_id: sid, parent_profile_id: pp.parent_profile_id, student_name: input.student_name ?? '', board_id: num(input.board_id, 'board'), grade_id: num(input.grade_id, 'class'), subject_ids: input.required_subject_ids.map((x) => num(x, 'subject')) }))
      },
      deleteStudent: async (id) => {
        const pp = parent()
        const sid = num(id, 'student id')
        if (!db().student_profiles.some((x) => x.student_id === sid && x.parent_profile_id === pp.parent_profile_id)) throw notFound()
        must(S().deleteStudent(sid))
      },
      setContactMethod: async (method) => { must(S().setContactMethod(parent().parent_profile_id, method)) },
      // PROPOSED endpoint (see MyReviewRow). The demo reads the parent's own reviews.
      myReviews: async (): Promise<MyReviewRow[]> => {
        const pp = parent()
        return db().reviews.filter((r) => r.parent_profile_id === pp.parent_profile_id).sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((r) => ({ review_id: s(r.review_id), tutor_id: s(r.tutor_id), tutor_name: userName(db().tutor_profiles.find((t) => t.tutor_id === r.tutor_id)?.user_id), rating: r.rating, review_text: r.review_text, moderation_status: r.moderation_status, created_at: r.created_at }))
      },
    },
    enquiries: {
      inbox: async (q) => {
        const role = getActor()
        if (role !== 'parent' && role !== 'tutor') throw forbidden()
        const mine = role === 'parent' ? parent() : tutor()
        const rows = db().enquiries
          .filter((e) => (role === 'parent' ? e.parent_profile_id === (mine as D.ParentProfile).parent_profile_id : e.tutor_id === (mine as D.TutorProfile).tutor_id) && (!q?.status || e.status === q.status))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        return paged(rows, q, 20).map((e) => inboxRow(e, role))
      },
      thread: async (id): Promise<EnquiryThread> => {
        const e = myEnquiry(id)
        const d = db()
        const role = getActor() as 'parent' | 'tutor'
        const row = inboxRow(e, role)
        const interactions = d.tuition_interactions.filter((i) => i.enquiry_id === e.enquiry_id)
        return {
          enquiry: { enquiry_id: row.enquiry_id, status: row.status, message: row.message, created_at: row.created_at, updated_at: row.updated_at, student_id: row.student_id, student_name: row.student_name, board_name: row.board_name, grade_name: row.grade_name, tutor_id: row.tutor_id, tutor_name: row.tutor_name, parent_name: row.parent_name, my_role: role },
          subjects: d.enquiry_subjects.filter((x) => x.enquiry_id === e.enquiry_id).map((x) => ({ subject_id: s(x.subject_id), subject_name: subjectName(x.subject_id) })),
          responses: d.enquiry_responses.filter((r) => r.enquiry_id === e.enquiry_id).sort((a, b) => a.created_at.localeCompare(b.created_at))
            .map((r) => ({ response_id: s(r.response_id), responder_user_id: s(r.responder_user_id), responder_name: userName(r.responder_user_id), response_type: r.response_type, response_text: r.response_text, created_at: r.created_at })),
          cancellation_requests: d.enquiry_cancellation_requests.filter((c) => c.enquiry_id === e.enquiry_id)
            .map((c) => ({ cancellation_request_id: s(c.cancellation_request_id), requested_by_user_id: s(c.requested_by_user_id), status: c.status, reason: c.reason, requested_at: c.requested_at, responded_by_user_id: c.responded_by_user_id === null ? null : s(c.responded_by_user_id), responded_at: c.responded_at })),
          interactions: interactions.map((i) => ({ interaction_id: s(i.interaction_id), interaction_type: i.interaction_type, interaction_status: i.interaction_status, reported_by_user_id: s(i.reported_by_user_id), reported_at: i.reported_at, confirmed_by_user_id: i.confirmed_by_user_id === null ? null : s(i.confirmed_by_user_id), confirmed_at: i.confirmed_at, dispute_status: i.dispute_status,
            trial_scheduled_at: i.trial_scheduled_at, trial_schedule_proposed_by_user_id: i.trial_schedule_proposed_by_user_id === null ? null : s(i.trial_schedule_proposed_by_user_id), trial_schedule_confirmed_by_user_id: i.trial_schedule_confirmed_by_user_id === null ? null : s(i.trial_schedule_confirmed_by_user_id), trial_schedule_confirmed_at: i.trial_schedule_confirmed_at,
            trial_outcome: i.trial_outcome, trial_outcome_proposed: i.trial_outcome_proposed, trial_outcome_proposed_by_user_id: i.trial_outcome_proposed_by_user_id === null ? null : s(i.trial_outcome_proposed_by_user_id), trial_outcome_confirmer_user_id: i.trial_outcome_confirmer_user_id === null ? null : s(i.trial_outcome_confirmer_user_id), trial_outcome_confirmed_at: i.trial_outcome_confirmed_at })),
          // Hidden reviews are visible only to the parent who wrote them.
          reviews: d.reviews.filter((r) => interactions.some((i) => i.interaction_id === r.interaction_id) && (r.moderation_status === 'visible' || role === 'parent'))
            .map((r) => ({ review_id: s(r.review_id), interaction_id: s(r.interaction_id), rating: r.rating, review_text: r.review_text, moderation_status: r.moderation_status, created_at: r.created_at })),
        }
      },
      create: async (input) => {
        const pp = parent()
        const id = must(S().createEnquiry({ parent_profile_id: pp.parent_profile_id, student_id: num(input.student_id, 'student'), tutor_id: num(input.tutor_id, 'tutor'), message: input.message, subject_ids: input.subject_ids.map((x) => num(x, 'subject')) }))
        return { enquiry_id: s(id) }
      },
      respond: async (id, type, text) => { const e = myEnquiry(id); must(S().respond(e.enquiry_id, actorUserId(), type, text ?? '')) },
      withdraw: async (id) => { const e = myEnquiry(id); if (getActor() !== 'parent') throw forbidden('Only the parent can withdraw an enquiry.'); must(S().withdrawEnquiry(e.enquiry_id)) },
      close: async (id) => { const e = myEnquiry(id); must(S().closeEnquiry(e.enquiry_id)) },
      requestCancellation: async (id, reason) => { const e = myEnquiry(id); must(S().requestCancellation(e.enquiry_id, actorUserId(), reason ?? '')) },
      decideCancellation: async (rid, decision) => {
        const c = db().enquiry_cancellation_requests.find((x) => x.cancellation_request_id === num(rid, 'request id'))
        if (!c) throw notFound()
        myEnquiry(s(c.enquiry_id))
        must(S().respondCancellation(c.cancellation_request_id, actorUserId(), decision))
      },
      reportInteraction: async (id, type, status) => {
        if (type === 'TRIAL_LESSON') throw new Error('Choose a trial date and time to schedule a trial.')
        const e = myEnquiry(id)
        must(S().reportInteraction(e.enquiry_id, actorUserId(), type, status))
        return { interaction_id: s(db().tuition_interactions.at(-1)!.interaction_id) }
      },
      updateInteractionStatus: async (id, status) => { const i = myInteraction(id); must(S().updateInteractionStatus(i.interaction_id, actorUserId(), status)) },
      confirmInteraction: async (id) => { const i = myInteraction(id); must(S().confirmInteraction(i.interaction_id, actorUserId())) },
      proposeTrialSchedule: async (id, at) => { const e = myEnquiry(id); must(S().proposeTrialSchedule(e.enquiry_id, actorUserId(), at)); return { interaction_id: s(db().tuition_interactions.at(-1)!.interaction_id) } },
      replaceTrialSchedule: async (id, at) => { const i = myInteraction(id); must(S().replaceTrialSchedule(i.interaction_id, actorUserId(), at)) },
      confirmTrialSchedule: async (id) => { const i = myInteraction(id); must(S().confirmTrialSchedule(i.interaction_id, actorUserId())) },
      recordTrialOutcome: async (id, outcome) => { const i = myInteraction(id); must(S().recordTrialOutcome(i.interaction_id, actorUserId(), outcome)) },
      // Disputes require durable DB history and server authorization, so the in-memory demo does not simulate them.
      disputeInteraction: async () => { throw unsupported('Dispute case workflow') },
      disputes: async () => { throw unsupported('Dispute case workflow') },
      createDispute: async () => { throw unsupported('Dispute case workflow') },
      respondToDispute: async () => { throw unsupported('Dispute case workflow') },
      appealDispute: async () => { throw unsupported('Dispute case workflow') },
      withdrawDispute: async () => { throw unsupported('Dispute case workflow') },
      writeReview: async (id, rating, text) => {
        const i = myInteraction(id)
        const pp = parent()
        must(S().writeReview(i.interaction_id, pp.parent_profile_id, rating, text ?? ''))
        return { review_id: s(db().reviews.at(-1)!.review_id) }
      },
    },
    tutor: {
      dashboard: async (): Promise<TutorDashboard> => {
        const t = tutor()
        const d = db()
        const mod = d.profile_moderation_records.filter((m) => m.tutor_id === t.tutor_id).at(-1)
        const enq = d.enquiries.filter((e) => e.tutor_id === t.tutor_id)
        return {
          tutor_id: s(t.tutor_id), profile_status: t.profile_status, submitted_for_review_at: t.submitted_for_review_at,
          missing_for_publication: R.demoPublicationMissing(d, t), // DEMO: simulated. Production reads the server's own list.
          latest_moderation: mod ? { decision: mod.decision, reason: mod.reason, created_at: mod.created_at } : null,
          verifications: (['identity', 'qualification'] as const).flatMap((type) => { const v = latestVerification(t.tutor_id, type); return v ? [{ verification_type: type, status: v.status, reviewed_at: v.reviewed_at }] : [] }),
          enquiry_counts: { pending: enq.filter((e) => e.status === 'Pending').length, accepted: enq.filter((e) => e.status === 'Accepted').length },
          offering_rows: d.tutor_offerings.filter((o) => o.tutor_id === t.tutor_id).length,
          active_fee_options: d.tutor_fee_options.filter((f) => f.tutor_id === t.tutor_id && f.is_active).length,
        }
      },
      profileForEdit: async (): Promise<TutorProfileForEdit> => {
        const t = tutor()
        const d = db()
        return {
          tutor_id: s(t.tutor_id), bio: t.bio, qualifications_summary: t.qualifications_summary, experience_years: t.experience_years, photo_url: t.photo_url,
          offers_home_tuition: t.offers_home_tuition, offers_online_tuition: t.offers_online_tuition, offers_tutor_home_tuition: t.offers_tutor_home_tuition,
          tutor_home_area: t.tutor_home_area ? editArea(t.tutor_home_area) : null, time_zone: t.time_zone, profile_status: t.profile_status,
          language_ids: d.tutor_teaching_languages.filter((x) => x.tutor_id === t.tutor_id).map((x) => s(x.language_id)),
          student_home_areas: d.tutor_service_areas.filter((x) => x.tutor_id === t.tutor_id).map(editArea),
          fee_options: d.tutor_fee_options.filter((f) => f.tutor_id === t.tutor_id).map(feeRow),
          availability: d.tutor_availability.filter((a) => a.tutor_id === t.tutor_id).map(slotRow),
          offering_rows: offeringRows(d.tutor_offerings.filter((o) => o.tutor_id === t.tutor_id)),
        }
      },
      updateProfile: async (patch) => {
        const t = tutor()
        const { tutor_home_area, student_home_areas, experience_years, ...rest } = patch
        const next: Parameters<Store['updateTutor']>[1] = { ...rest }
        if (tutor_home_area !== undefined) next.tutor_home_area = tutor_home_area && demoArea(tutor_home_area)
        if (student_home_areas !== undefined) next.student_home_areas = student_home_areas.map(demoArea)
        if (experience_years !== undefined) next.experience_years = Number(experience_years)
        must(S().updateTutor(t.tutor_id, next))
        return { profile_status: db().tutor_profiles.find((x) => x.tutor_id === t.tutor_id)!.profile_status }
      },
      uploadProfilePhoto: async () => { throw unsupported('Profile photo upload') },
      deleteProfilePhoto: async () => { throw unsupported('Profile photo removal') },
      submitForReview: async () => {
        const t = tutor()
        must(S().submitForReview(t.tutor_id))
        return { profile_status: db().tutor_profiles.find((x) => x.tutor_id === t.tutor_id)!.profile_status }
      },
      offeringRows: async () => offeringRows(db().tutor_offerings.filter((o) => o.tutor_id === tutor().tutor_id)),
      addOfferings: async (c) => ({ rows_changed: must(S().addOfferings(tutor().tutor_id, { board_id: num(c.board_id, 'board'), from_grade_id: num(c.from_grade_id, 'class'), to_grade_id: num(c.to_grade_id, 'class'), subject_ids: c.subject_ids.map((x) => num(x, 'subject')) })) }),
      removeOfferings: async (c) => ({ rows_changed: must(S().removeOfferings(tutor().tutor_id, { board_id: num(c.board_id, 'board'), from_grade_id: num(c.from_grade_id, 'class'), to_grade_id: num(c.to_grade_id, 'class'), subject_ids: c.subject_ids.map((x) => num(x, 'subject')) })) }),
      setLanguages: async (ids) => { must(S().setTutorLinks(tutor().tutor_id, 'languages', ids.map((x) => num(x, 'language')))) },
      addFeeOption: async (input) => {
        const t = tutor()
        must(S().addFeeOption(t.tutor_id, { subject_id: num(input.subject_id, 'subject'), teaching_mode: input.teaching_mode, amount_inr: input.amount_inr, fee_unit: input.fee_unit }))
        return feeRow(db().tutor_fee_options.filter((f) => f.tutor_id === t.tutor_id).at(-1)!)
      },
      setFeeOptionActive: async (id, active) => {
        const t = tutor()
        const f = db().tutor_fee_options.find((x) => x.fee_option_id === num(id, 'fee option id'))
        if (!f || f.tutor_id !== t.tutor_id) throw notFound()
        must(S().setFeeOptionActive(f.fee_option_id, active))
      },
      addSlot: async (input) => {
        const t = tutor()
        must(S().addAvailability(t.tutor_id, input.day_of_week, hhmm(input.start_time), hhmm(input.end_time)))
        return slotRow(db().tutor_availability.filter((a) => a.tutor_id === t.tutor_id).at(-1)!)
      },
      retireSlot: async (id) => {
        const t = tutor()
        const a = db().tutor_availability.find((x) => x.availability_id === num(id, 'slot id'))
        if (!a || a.tutor_id !== t.tutor_id) throw notFound()
        must(S().removeAvailability(a.availability_id))
      },
      submitVerification: async (input) => { must(S().submitVerification(tutor().tutor_id, input.verification_type, input.document_reference)) },
      uploadVerification: async () => { throw new Error('File uploads are available when the local API is enabled.') },
    },
    admin: {
      tutorQueue: async (q): Promise<AdminQueueRow[]> => {
        admin()
        const d = db()
        const rows = d.tutor_profiles.filter((t) => !q?.status || t.profile_status === q.status).map((t): AdminQueueRow => {
          const idv = latestVerification(t.tutor_id, 'identity')
          const qv = latestVerification(t.tutor_id, 'qualification')
          const mod = d.profile_moderation_records.filter((m) => m.tutor_id === t.tutor_id).at(-1)
          return {
            tutor_id: s(t.tutor_id), full_name: userName(t.user_id), profile_status: t.profile_status, submitted_for_review_at: t.submitted_for_review_at,
            identity_status: idv?.status ?? null, identity_document_reference: idv?.document_reference ?? null,
            qualification_status: qv?.status ?? null, qualification_document_reference: qv?.document_reference ?? null,
            latest_decision: mod?.decision ?? null, latest_decision_at: mod?.created_at ?? null,
          }
        })
        return paged(rows, q, 20)
      },
      pendingVerifications: async (page): Promise<AdminPendingVerification[]> => {
        admin()
        const rows = db().verification_records.filter((v) => v.status === 'pending').map((v) => ({
          verification_id: s(v.verification_id), tutor_id: s(v.tutor_id), tutor_name: userName(db().tutor_profiles.find((t) => t.tutor_id === v.tutor_id)?.user_id), verification_type: v.verification_type, document_reference: v.document_reference,
        }))
        return paged(rows, page, 20)
      },
      reviews: async (q): Promise<AdminReviewRow[]> => {
        admin()
        const d = db()
        const rows = d.reviews.filter((r) => !q?.moderation_status || r.moderation_status === q.moderation_status).map((r): AdminReviewRow => {
          const last = d.review_moderation_records.filter((m) => m.review_id === r.review_id).at(-1)
          return {
            review_id: s(r.review_id), tutor_id: s(r.tutor_id), tutor_name: userName(d.tutor_profiles.find((t) => t.tutor_id === r.tutor_id)?.user_id),
            parent_name: userName(d.parent_profiles.find((p) => p.parent_profile_id === r.parent_profile_id)?.user_id), rating: r.rating, review_text: r.review_text,
            moderation_status: r.moderation_status, created_at: r.created_at, dispute_status: d.tuition_interactions.find((i) => i.interaction_id === r.interaction_id)?.dispute_status ?? 'None',
            last_decision: last?.decision ?? null, last_reason: last?.reason ?? null,
          }
        })
        return paged(rows, q, 20)
      },
      trialPairCount: async () => {
        admin()
        const d = db()
        const pairs = new Set(d.tuition_interactions.filter((i) => i.interaction_type === 'TRIAL_LESSON' && i.trial_scheduled_at)
          .map((i) => { const e = d.enquiries.find((x) => x.enquiry_id === i.enquiry_id); return e ? `${e.parent_profile_id}:${e.tutor_id}` : '' }).filter(Boolean))
        return { distinct_parent_tutor_pairs: pairs.size }
      },
      tutorTrialPairs: async (page): Promise<AdminTutorTrialPair[]> => {
        admin()
        const d = db()
        const parentsByTutor = new Map<number, Set<number>>(d.tutor_profiles.map((t) => [t.tutor_id, new Set<number>()]))
        for (const interaction of d.tuition_interactions) {
          if (interaction.interaction_type !== 'TRIAL_LESSON' || !interaction.trial_scheduled_at) continue
          const enquiry = d.enquiries.find((e) => e.enquiry_id === interaction.enquiry_id)
          if (enquiry) parentsByTutor.get(enquiry.tutor_id)?.add(enquiry.parent_profile_id)
        }
        const rows = d.tutor_profiles.map((t): AdminTutorTrialPair => ({
          tutor_id: s(t.tutor_id),
          tutor_name: userName(t.user_id),
          distinct_parent_tutor_pairs: parentsByTutor.get(t.tutor_id)?.size ?? 0,
        })).sort((a, b) => b.distinct_parent_tutor_pairs - a.distinct_parent_tutor_pairs || a.tutor_name.localeCompare(b.tutor_name) || a.tutor_id.localeCompare(b.tutor_id))
        return paged(rows, page, 20)
      },
      decideVerification: async (id, status) => { admin(); must(S().reviewVerification(num(id, 'verification id'), status)) },
      verificationDocumentUrl: async () => { throw new Error('Private document viewing is available when the local API is enabled.') },
      moderateProfile: async (id, decision, reason) => { admin(); must(S().moderateProfile(num(id, 'tutor id'), decision, reason ?? '')) },
      // DEMO: approving a profile publishes it in the same step, so there is no separate publish action to call.
      publishProfile: async () => { throw unsupported('A separate publish step') },
      moderateReview: async (id, decision, reason) => { admin(); must(S().moderateReview(num(id, 'review id'), decision, reason ?? '')) },
      // DEMO: account, enquiry-overview and dispute administration exist only on the real API. Nothing is simulated.
      accounts: async () => { admin(); throw unsupported('Account management') },
      setAccountStatus: async () => { admin(); throw unsupported('Account management') },
      enquiries: async () => { admin(); throw unsupported('The enquiry overview') },
      disputes: async () => { admin(); throw unsupported('The dispute list') },
      disputeCases: async () => { admin(); throw unsupported('Dispute case workflow') },
      disputeCase: async () => { admin(); throw unsupported('Dispute case workflow') },
      startDisputeReview: async () => { admin(); throw unsupported('Dispute case workflow') },
      decideDispute: async () => { admin(); throw unsupported('Dispute case workflow') },
      decideDisputeAppeal: async () => { admin(); throw unsupported('Dispute case workflow') },
      createDisputeFromReport: async () => { admin(); throw unsupported('Dispute case workflow') },
    },
  }
}
