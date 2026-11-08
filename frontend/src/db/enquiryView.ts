import type { DB, Enquiry } from './schema'
import { enquiryParties, reviewBlocker } from './rules'

/** Everything needed to show one enquiry: joins across 8 tables. */
export function enquiryDetail(db: DB, enquiry_id: number) {
  const e = db.enquiries.find((x) => x.enquiry_id === enquiry_id)!
  const { parentUser, tutorUser } = enquiryParties(db, e)
  const student = db.student_profiles.find((s) => s.student_id === e.student_id)
  const tutor = db.tutor_profiles.find((t) => t.tutor_id === e.tutor_id)!
  const interactions = db.tuition_interactions.filter((i) => i.enquiry_id === enquiry_id)
  return {
    e, parentUser, tutorUser, student, tutor,
    parentName: db.users.find((u) => u.user_id === parentUser)?.full_name ?? 'Parent',
    tutorName: db.users.find((u) => u.user_id === tutorUser)?.full_name ?? 'Tutor',
    subjects: db.enquiry_subjects.filter((s) => s.enquiry_id === enquiry_id).map((s) => db.subjects.find((x) => x.subject_id === s.subject_id)?.subject_name ?? ''),
    responses: db.enquiry_responses.filter((r) => r.enquiry_id === enquiry_id).sort((a, b) => a.created_at.localeCompare(b.created_at)),
    cancellations: db.enquiry_cancellation_requests.filter((c) => c.enquiry_id === enquiry_id),
    pendingCancellation: db.enquiry_cancellation_requests.find((c) => c.enquiry_id === enquiry_id && c.status === 'Pending'),
    interactions,
    reviews: db.reviews.filter((r) => interactions.some((i) => i.interaction_id === r.interaction_id)),
  }
}

/** Short reasons this enquiry is waiting on `user_id`, used for badges and sorting. */
export function needsAction(db: DB, e: Enquiry, user_id: number): string[] {
  const { parentUser, tutorUser } = enquiryParties(db, e)
  const out: string[] = []
  if (e.status === 'Pending' && user_id === tutorUser) out.push('Reply to enquiry')
  const c = db.enquiry_cancellation_requests.find((x) => x.enquiry_id === e.enquiry_id && x.status === 'Pending')
  if (c && c.requested_by_user_id !== user_id) out.push('Cancellation request')
  const toConfirm = db.tuition_interactions.filter((i) => i.enquiry_id === e.enquiry_id && !i.confirmed_by_user_id && i.reported_by_user_id !== user_id)
  if (toConfirm.length) out.push('Confirm lesson')
  if (user_id === parentUser && db.tuition_interactions.some((i) => i.enquiry_id === e.enquiry_id && !reviewBlocker(db, i))) out.push('Leave a review')
  return out
}
