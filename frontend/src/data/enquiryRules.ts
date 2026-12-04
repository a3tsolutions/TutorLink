/**
 * UI hints for enquiry actions, derived ONLY from data the API returned (an EnquiryThread or an InboxRow).
 * They decide which buttons to show and explain why not; the backend enforces the same rules again.
 * Each blocker returns a message, or null when the action looks allowed. Wording mirrors db/rules.ts.
 */
import { ONGOING_STATUSES, TRIAL_STATUSES } from '../api'
import type { EnquiryThread, Id, InboxRow, InteractionStatus, InteractionType, ThreadInteraction } from '../api'

export const statusesFor = (type: InteractionType): readonly InteractionStatus[] => (type === 'TRIAL_LESSON' ? TRIAL_STATUSES : ONGOING_STATUSES)

export function cancelBlocker(t: EnquiryThread): string | null {
  if (t.enquiry.status !== 'Accepted') return 'Only an accepted enquiry can have a cancellation request.'
  if (t.cancellation_requests.some((c) => c.status === 'Pending')) return 'A cancellation request is already waiting for a response.'
  return null
}

export function reportBlocker(t: EnquiryThread): string | null {
  if (t.enquiry.status !== 'Accepted' && t.enquiry.status !== 'Closed') return 'Ongoing tuition can be reported only on accepted or closed enquiries; trial scheduling requires an accepted enquiry.'
  // One interaction per enquiry is preserved. Trial schedules can be replaced in place until confirmation.
  if (t.interactions.length > 0) return 'An interaction already exists for this enquiry. Use its scheduling or outcome actions instead of creating another row.'
  return null
}

/** Final statuses: confirming locks the status for good (fn_interaction_guard), so only these may be confirmed. */
const CONFIRMABLE: Record<InteractionType, readonly InteractionStatus[]> = {
  TRIAL_LESSON: ['Completed', 'Cancelled', 'Not Held'],
  ONGOING_TUITION: ['Active', 'Completed', 'Stopped'],
}

/** Confirmation must come from the other party, and only once the reported status is final. */
export function confirmBlocker(i: ThreadInteraction, viewerUserId: Id): string | null {
  if (i.confirmed_by_user_id) return 'Already confirmed.'
  if (i.reported_by_user_id === viewerUserId) return 'The other party must confirm this report.'
  if (!CONFIRMABLE[i.interaction_type].includes(i.interaction_status)) {
    return `This lesson is still “${i.interaction_status}”. Confirming locks the status, so you can confirm once the reporter updates it (${CONFIRMABLE[i.interaction_type].join(', ')}).`
  }
  return null
}

export function reviewBlocker(t: EnquiryThread, i: ThreadInteraction): string | null {
  if (t.reviews.some((r) => r.interaction_id === i.interaction_id)) return 'Already reviewed.'
  if (!i.confirmed_by_user_id || i.dispute_status === 'Disputed') return 'Only confirmed, undisputed lessons can be reviewed.'
  if (i.interaction_type === 'TRIAL_LESSON' && i.trial_outcome !== 'Completed') return 'A trial can be reviewed only after both participants confirm Completed.'
  const ok = (i.interaction_type === 'TRIAL_LESSON' && i.interaction_status === 'Completed')
    || (i.interaction_type === 'ONGOING_TUITION' && (i.interaction_status === 'Active' || i.interaction_status === 'Completed'))
  return ok ? null : `A lesson marked “${i.interaction_status}” cannot be reviewed yet.`
}

/** Badges for an inbox row. Uses the backend's proposed needs_my_action when present, else only what the row itself shows. */
export function attentionOf(row: InboxRow): string[] {
  if (row.needs_my_action) return row.needs_my_action
  const out: string[] = []
  if (row.my_role === 'tutor' && row.status === 'Pending') out.push('Reply to enquiry')
  if (row.pending_cancellation) out.push('Cancellation pending')
  return out
}

export const isActiveEnquiry = (status: InboxRow['status']) => status === 'Pending' || status === 'Accepted'
