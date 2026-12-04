import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Ban, CalendarCheck2, Check, CheckCheck, MessageSquare, Send, X } from 'lucide-react'
import type { EnquiryStatus, Id, InteractionStatus, InteractionType } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { cancelBlocker, confirmBlocker, reportBlocker, reviewBlocker, statusesFor } from '../../data/enquiryRules'
import { useAction } from '../../data/useAction'
import { useApiQuery } from '../../data/useApiQuery'
import { useViewer } from '../../data/useViewer'
import { formatDate, timeAgo } from '../../lib/format'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Dialog } from '../ui/Dialog'
import { SelectField, TextArea } from '../ui/Field'
import { LoadError, LoadingBlock } from '../ui/QueryState'
import { Avatar, StarInput, Stars, StatusPill } from '../ui/misc'
import { EnquiryDisputes } from './EnquiryDisputes'

const TYPE_LABEL: Record<InteractionType, string> = { TRIAL_LESSON: 'Trial lesson', ONGOING_TUITION: 'Ongoing tuition' }
const FLOW: EnquiryStatus[] = ['Pending', 'Accepted', 'Closed']

function Timeline({ status }: { status: EnquiryStatus }) {
  const ended = status === 'Declined' || status === 'Cancelled'
  const idx = ended ? -1 : FLOW.indexOf(status)
  return (
    <ol className="flex items-center gap-1.5" aria-label={`Enquiry status: ${status}`}>
      {(ended ? ['Pending', status] : FLOW).map((s, i) => {
        const done = ended ? true : i <= idx
        return (
          <li key={s} className="flex flex-1 flex-col gap-1">
            <span className="h-1.5 overflow-hidden rounded-full bg-line">
              <span className={`block h-full rounded-full transition-[width] duration-700 ${ended && i === 1 ? 'bg-danger/70' : 'bg-forest'}`} style={{ width: done ? '100%' : '0%' }} />
            </span>
            <span className={`text-[11px] font-bold ${done ? 'text-forest-deep' : 'text-body/60'}`}>{s}</span>
          </li>
        )
      })}
    </ol>
  )
}

function Bubble({ mine, name, time, children, tone }: { mine: boolean; name: string; time: string; children: ReactNode; tone?: 'good' | 'bad' }) {
  const color = tone === 'good' ? 'bg-sage text-forest-deep' : tone === 'bad' ? 'bg-danger/10 text-forest-deep' : mine ? 'bg-forest text-ivory' : 'bg-white text-forest-deep border border-line'
  return (
    <li className={`rise flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      <span className="mb-1 text-[11px] font-semibold text-body">{name} · {timeAgo(time)}</span>
      <div className={`wrap-safe max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${mine ? 'rounded-br-md' : 'rounded-bl-md'} ${color}`}>{children}</div>
    </li>
  )
}

function ReviewForm({ onSubmit }: { onSubmit: (rating: number, text: string) => Promise<boolean> }) {
  const [rating, setRating] = useState(0)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="rise mt-3 space-y-3 rounded-xl border border-amber/40 bg-amber/5 p-4">
      <StarInput value={rating} onChange={setRating} />
      <TextArea label="Your review (optional)" hint={`${text.length}/500 characters. Reviews are public; don’t include phone numbers.`} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      <Button size="sm" disabled={!rating} loading={busy} onClick={async () => { setBusy(true); await onSubmit(rating, text); setBusy(false) }}>Publish review</Button>
    </div>
  )
}

/**
 * One enquiry conversation, for the parent or the tutor, through api.enquiries.*.
 * Buttons are shown from the thread data (see data/enquiryRules.ts); the backend enforces every rule again and its message is shown on failure.
 * `onChanged` lets the page that opened the drawer reload its list after a change.
 */
export function EnquiryThreadDrawer({ enquiryId, onClose, onChanged }: { enquiryId: Id; onClose: () => void; onChanged?: () => void }) {
  const api = useApi()
  const act = useAction()
  const { user: me } = useViewer()
  const thread = useApiQuery((a) => a.enquiries.thread(enquiryId), [enquiryId])
  const [msg, setMsg] = useState('')
  const [reason, setReason] = useState('')
  const [asking, setAsking] = useState(false)
  const [lessonType, setLessonType] = useState<InteractionType>('TRIAL_LESSON')
  const [lessonStatus, setLessonStatus] = useState<InteractionStatus>('Scheduled')
  const [trialDateTime, setTrialDateTime] = useState('')
  const [trialOutcomeChoice, setTrialOutcomeChoice] = useState<'Completed' | 'Cancelled' | 'Not Held'>('Completed')
  const [reviewing, setReviewing] = useState<Id | null>(null)
  // One change at a time: a second click while a request is running is ignored (the ref covers clicks before React re-renders).
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  // Sensitive changes ask first (see `ask`).
  const [confirming, setConfirming] = useState<{ title: string; body: string; confirm: string; tone: 'danger' | 'primary'; run: () => Promise<boolean> } | null>(null)
  // Asks before closing the drawer over unsent text (see `requestClose`).
  const [discarding, setDiscarding] = useState(false)
  const t = thread.data

  if (!t) {
    return (
      <Dialog open onClose={onClose} title="Enquiry" side="right">
        {thread.status === 'error' ? <LoadError title="We couldn’t load this enquiry" message={thread.error} onRetry={thread.refetch} /> : <LoadingBlock rows={4} />}
      </Dialog>
    )
  }

  const e = t.enquiry
  const isTutor = e.my_role === 'tutor'
  const isParent = e.my_role === 'parent'
  const viewerId = me?.user_id ?? null
  const other = isTutor ? e.parent_name : e.tutor_name
  const nameOf = (uid: Id) => (uid === viewerId ? me?.full_name ?? 'You' : other)
  const active = e.status === 'Pending' || e.status === 'Accepted'
  const cancelBlock = cancelBlocker(t)
  const reportBlock = reportBlocker(t)

  /** Runs one change; on success reloads the thread and tells the opener. */
  const go = async (fn: () => Promise<unknown>, success: string): Promise<boolean> => {
    if (inFlight.current) return false
    inFlight.current = true; setPending(true)
    try {
      const r = await act(fn, success)
      if (r.ok) { thread.refetch(); onChanged?.() }
      return r.ok
    } finally { inFlight.current = false; setPending(false) }
  }
  /** Asks before a change that ends or disputes something. The dialog closes when the change succeeds and stays open (with the error toast) when it fails. */
  const ask = (title: string, body: string, confirm: string, fn: () => Promise<unknown>, success: string, tone: 'danger' | 'primary' = 'danger') =>
    setConfirming({ title, body, confirm, tone, run: () => go(fn, success) })
  /** Closing the drawer drops a typed message that was not sent, so ask first (styled dialog, same as the other confirmations). A request that is running keeps the drawer open. */
  const requestClose = () => {
    if (inFlight.current) return
    if (msg.trim() || (asking && reason.trim())) setDiscarding(true)
    else onClose()
  }
  const send = async (type: 'Accepted' | 'Declined' | 'Message') => {
    const ok = await go(() => api.enquiries.respond(e.enquiry_id, type, msg), type === 'Message' ? 'Message sent.' : `Enquiry ${type.toLowerCase()}.`)
    if (ok) setMsg('')
  }

  return (
    <>
    <Dialog open onClose={requestClose} title={`Enquiry with ${other}`} side="right">
      <div className="space-y-6">
        <div className="rounded-xl border border-line bg-white p-4">
          <div className="flex min-w-0 items-start gap-3">
            <Avatar name={other} size={44} />
            <div className="min-w-0 flex-1">
              <p className="wrap-safe font-bold text-forest-deep">{other}</p>
              <p className="wrap-safe text-sm">For {e.student_name ?? 'student'} · {t.subjects.map((s) => s.subject_name).join(', ')} · sent {formatDate(e.created_at)}</p>
              {isParent && <Link to={`/tutors/${e.tutor_id}`} className="text-xs font-bold text-forest underline">View tutor profile</Link>}
            </div>
            <StatusPill status={e.status} />
          </div>
          <div className="mt-4"><Timeline status={e.status} /></div>
        </div>

        <section aria-label="Conversation">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold"><MessageSquare className="size-4 text-forest" /> Conversation</h3>
          <ul className="space-y-3">
            <Bubble mine={isParent} name={e.parent_name} time={e.created_at}>{e.message}</Bubble>
            {t.responses.map((r) => (
              <Bubble key={r.response_id} mine={r.responder_user_id === viewerId} name={r.responder_name} time={r.created_at}
                tone={r.response_type === 'Accepted' ? 'good' : r.response_type === 'Declined' ? 'bad' : undefined}>
                {r.response_type !== 'Message' && <strong className="mb-0.5 flex items-center gap-1">{r.response_type === 'Accepted' ? <Check className="size-4" /> : <X className="size-4" />}{r.response_type} the enquiry</strong>}
                {r.response_text}
              </Bubble>
            ))}
          </ul>
          {active ? (
            <div className="mt-4 space-y-2">
              {(e.status === 'Accepted' || (isTutor && e.status === 'Pending')) ? <>
                <label className="sr-only" htmlFor="reply">Message</label>
                <textarea id="reply" className="input min-h-20" placeholder={isTutor && e.status === 'Pending' ? 'Add a note with your reply (optional)…' : `Write to ${other}…`} value={msg} onChange={(ev) => setMsg(ev.target.value)} />
              </> : <p className="rounded-lg bg-ivory-dim px-3 py-2 text-sm">Waiting for {other} to accept. Messaging opens once the tutor accepts your enquiry.</p>}
              <div className="flex flex-wrap gap-2">
                {isTutor && e.status === 'Pending' && <>
                  <Button size="sm" disabled={pending} onClick={() => void send('Accepted')}><Check className="size-4" />Accept</Button>
                  <Button size="sm" variant="danger" disabled={pending} onClick={() => ask('Decline this enquiry?', `${other} will see that you declined${msg.trim() ? ', with your note' : ''}. The enquiry will be closed to new messages.`, 'Decline enquiry', () => api.enquiries.respond(e.enquiry_id, 'Declined', msg), 'Enquiry declined.')}><X className="size-4" />Decline</Button>
                </>}
                {e.status === 'Accepted' && <Button size="sm" variant="secondary" disabled={!msg.trim() || pending} onClick={() => void send('Message')}><Send className="size-4" />Send message</Button>}
                {isParent && e.status === 'Pending' && <Button size="sm" variant="ghost" disabled={pending} onClick={() => ask('Withdraw this enquiry?', 'The enquiry will be cancelled and closed to new messages.', 'Withdraw enquiry', () => api.enquiries.withdraw(e.enquiry_id), 'Enquiry withdrawn.')}>Withdraw enquiry</Button>}
              </div>
            </div>
          ) : <p className="mt-4 rounded-lg bg-ivory-dim px-3 py-2 text-sm">This enquiry is {e.status.toLowerCase()}, so new messages are closed.</p>}
        </section>

        {(e.status === 'Accepted' || t.cancellation_requests.length > 0) && (
          <section aria-label="Cancellation" className="rounded-xl border border-line bg-white p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold"><Ban className="size-4 text-forest" /> Cancellation</h3>
            <p className="mt-1 text-xs">An accepted enquiry is cancelled only when both sides agree.</p>
            {t.cancellation_requests.map((c) => (
              <div key={c.cancellation_request_id} className="mt-3 rounded-lg bg-ivory p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-forest-deep">Requested by {nameOf(c.requested_by_user_id)} · {timeAgo(c.requested_at)}</span>
                  <StatusPill status={c.status} />
                </div>
                {c.reason && <p className="wrap-safe mt-1">“{c.reason}”</p>}
                {c.status === 'Pending' && (c.requested_by_user_id === viewerId
                  ? <p className="mt-2 text-xs font-semibold">Waiting for {other} to respond.</p>
                  : viewerId && <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" variant="danger" disabled={pending} onClick={() => ask('Confirm the cancellation?', 'The enquiry will be cancelled for both sides and closed to new messages.', 'Confirm cancellation', () => api.enquiries.decideCancellation(c.cancellation_request_id, 'Confirmed'), 'Cancellation confirmed. The enquiry is now cancelled.')}>Confirm cancellation</Button>
                      <Button size="sm" variant="secondary" disabled={pending} onClick={() => void go(() => api.enquiries.decideCancellation(c.cancellation_request_id, 'Rejected'), 'Cancellation request rejected.')}>Keep the tuition</Button>
                    </div>)}
              </div>
            ))}
            {e.status === 'Accepted' && !cancelBlock && viewerId && (asking ? (
              <div className="rise mt-3 space-y-2">
                <TextArea label="Reason (optional)" value={reason} onChange={(ev) => setReason(ev.target.value)} />
                <div className="flex gap-2">
                  <Button size="sm" variant="danger" disabled={pending} onClick={async () => { if (await go(() => api.enquiries.requestCancellation(e.enquiry_id, reason.trim() || undefined), 'Cancellation requested. The other party needs to confirm it.')) { setAsking(false); setReason('') } }}>Send request</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Back</Button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" disabled={pending} onClick={() => setAsking(true)}>Request cancellation</Button>
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => ask('Close this enquiry?', 'This closes the enquiry. It does not mark a trial as completed.', 'Close enquiry', () => api.enquiries.close(e.enquiry_id), 'Enquiry closed.', 'primary')}>Close enquiry</Button>
              </div>
            ))}
          </section>
        )}

        {(e.status === 'Accepted' || e.status === 'Closed' || t.interactions.length > 0) && (
          <section aria-label="Lessons" className="rounded-xl border border-line bg-white p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold"><CalendarCheck2 className="size-4 text-forest" /> Lessons</h3>
            <p className="mt-1 text-xs">Trials are scheduled first. The other participant confirms the date and time; trial outcomes require a separate two-person confirmation.</p>
            <ul className="mt-3 space-y-3">
              {t.interactions.map((i) => {
                const review = t.reviews.find((r) => r.interaction_id === i.interaction_id)
                const reviewBlock = reviewBlocker(t, i)
                const confirmBlock = viewerId ? confirmBlocker(i, viewerId) : 'Not signed in.'
                return (
                  <li key={i.interaction_id} className="rounded-lg bg-ivory p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-forest-deep">{TYPE_LABEL[i.interaction_type]}</span>
                      <span className="flex flex-wrap gap-1.5"><StatusPill status={i.interaction_status} />{i.dispute_status !== 'None' && <StatusPill status={i.dispute_status} />}</span>
                    </div>
                    <p className="mt-1 text-xs">Reported by {nameOf(i.reported_by_user_id)} {timeAgo(i.reported_at)} · {i.confirmed_by_user_id
                      ? <span className="inline-flex items-center gap-0.5 font-semibold text-forest"><CheckCheck className="size-3.5" />Confirmed by {nameOf(i.confirmed_by_user_id)}</span>
                      : 'Not confirmed yet'}</p>
                    {i.interaction_type === 'TRIAL_LESSON' && (
                      <div className="mt-3 space-y-2 rounded-lg border border-line bg-white p-3">
                        <p className="text-sm"><strong>Proposed trial:</strong> {i.trial_scheduled_at ? new Date(i.trial_scheduled_at).toLocaleString() : 'No date set'} · proposed by {i.trial_schedule_proposed_by_user_id ? nameOf(i.trial_schedule_proposed_by_user_id) : '—'}</p>
                        {!i.trial_scheduled_at && <p className="text-xs">This older trial record has no saved schedule date. It needs a reviewed data mapping before it can use the new scheduling workflow.</p>}
                        {i.trial_scheduled_at && (i.trial_schedule_confirmed_at ? <p className="text-xs font-semibold text-forest">Schedule confirmed by {i.trial_schedule_confirmed_by_user_id ? nameOf(i.trial_schedule_confirmed_by_user_id) : other}.</p> : <>
                          {viewerId && <div className="flex flex-wrap items-end gap-2">
                            {i.trial_schedule_proposed_by_user_id === viewerId && <><input aria-label="New trial date and time" type="datetime-local" className="input w-auto" value={trialDateTime} onChange={(ev) => setTrialDateTime(ev.target.value)} /><Button size="sm" variant="secondary" disabled={pending || !trialDateTime} onClick={() => void go(() => api.enquiries.replaceTrialSchedule(i.interaction_id, new Date(trialDateTime).toISOString()), 'Trial time updated. The other participant must confirm it.')}>Change time</Button></>}
                            {i.trial_schedule_proposed_by_user_id !== viewerId && <Button size="sm" disabled={pending} onClick={() => void go(() => api.enquiries.confirmTrialSchedule(i.interaction_id), 'Trial schedule confirmed.')}>Confirm trial time</Button>}
                          </div>}
                          <p className="text-xs">{i.trial_schedule_proposed_by_user_id === viewerId ? `Waiting for ${other} to confirm or suggest a new time.` : `${other} may confirm this time or propose a replacement.`}</p>
                        </>)}
                        {i.trial_schedule_confirmed_at && <div className="flex flex-wrap items-end gap-2">
                          <SelectField label={i.trial_outcome_proposed ? `Outcome proposal: ${i.trial_outcome_proposed}` : 'Trial outcome'} value={trialOutcomeChoice} onChange={(ev) => setTrialOutcomeChoice(ev.target.value as typeof trialOutcomeChoice)}>
                            <option>Completed</option><option>Cancelled</option><option>Not Held</option>
                          </SelectField>
                          {!i.trial_outcome && (!i.trial_outcome_proposed || i.trial_outcome_confirmer_user_id === viewerId) && <Button size="sm" variant="secondary" disabled={pending} onClick={() => void go(() => api.enquiries.recordTrialOutcome(i.interaction_id, trialOutcomeChoice), i.trial_outcome_proposed ? (trialOutcomeChoice === i.trial_outcome_proposed ? 'Trial outcome confirmed.' : 'Your change was sent back for confirmation.') : 'Outcome proposed; the other participant must confirm it.')}>{i.trial_outcome_proposed ? (trialOutcomeChoice === i.trial_outcome_proposed ? 'Confirm outcome' : 'Suggest change') : 'Propose outcome'}</Button>}
                          {i.trial_outcome && <p className="text-sm font-semibold text-forest">Agreed outcome: {i.trial_outcome}</p>}
                          {!i.trial_outcome && i.trial_outcome_proposed && i.trial_outcome_confirmer_user_id !== viewerId && <p className="text-xs">Waiting for {nameOf(i.trial_outcome_confirmer_user_id!)} to confirm or suggest a change.</p>}
                        </div>}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {i.interaction_type !== 'TRIAL_LESSON' && !confirmBlock && <Button size="sm" disabled={pending} onClick={() => ask('Confirm this lesson?', `Confirming locks this lesson at “${i.interaction_status}”. Its status cannot be changed afterwards.`, 'Confirm lesson', () => api.enquiries.confirmInteraction(i.interaction_id), 'Lesson confirmed.', 'primary')}><Check className="size-4" />Confirm</Button>}
                      {i.interaction_type !== 'TRIAL_LESSON' && !i.confirmed_by_user_id && i.reported_by_user_id === viewerId && (
                        <label className="flex items-center gap-2 text-xs font-semibold">Update status
                          <select className="input w-auto py-1 text-sm" disabled={pending} value={i.interaction_status} onChange={(ev) => void go(() => api.enquiries.updateInteractionStatus(i.interaction_id, ev.target.value as InteractionStatus), 'Lesson status updated.')}>
                            {statusesFor(i.interaction_type).map((s) => <option key={s}>{s}</option>)}
                          </select>
                        </label>
                      )}
                      {isParent && !review && !reviewBlock && reviewing !== i.interaction_id && <Button size="sm" variant="amber" onClick={() => setReviewing(i.interaction_id)}>Write a review</Button>}
                    </div>
                    {i.interaction_type !== 'TRIAL_LESSON' && !i.confirmed_by_user_id && i.reported_by_user_id !== viewerId && (
                      <p className="mt-2 text-xs">{confirmBlock ?? `Only ${nameOf(i.reported_by_user_id)} can change this status until you confirm it.`}</p>
                    )}
                    {i.interaction_type !== 'TRIAL_LESSON' && i.confirmed_by_user_id && <p className="mt-2 text-xs">Confirmed lessons keep their status; it can no longer be changed.</p>}
                    {reviewing === i.interaction_id && !review && (
                      <ReviewForm onSubmit={async (rating, text) => {
                        const ok = await go(() => api.enquiries.writeReview(i.interaction_id, rating, text.trim() || undefined), 'Thanks — your review is published.')
                        if (ok) setReviewing(null)
                        return ok
                      }} />
                    )}
                    {review && (
                      <div className="mt-3 rounded-lg border border-line bg-white p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2"><Stars value={review.rating} />{review.moderation_status === 'hidden' && <StatusPill status="hidden" />}</div>
                        {review.review_text && <p className="wrap-safe mt-1 text-sm">“{review.review_text}”</p>}
                      </div>
                    )}
                  </li>
                )
              })}
              {!t.interactions.length && <li className="text-sm">No lessons reported yet.</li>}
            </ul>
            {reportBlock && t.interactions.length > 0 && <p className="mt-3 text-xs">{reportBlock}</p>}
            {!reportBlock && viewerId && e.status === 'Accepted' && (
              <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                {lessonType === 'TRIAL_LESSON' ? <>
                  <label className="grid gap-1 text-sm font-semibold">Propose a trial date and time<input aria-label="Trial date and time" type="datetime-local" className="input" value={trialDateTime} onChange={(ev) => setTrialDateTime(ev.target.value)} /></label>
                  <Button variant="secondary" disabled={pending || !trialDateTime} onClick={() => void go(() => api.enquiries.proposeTrialSchedule(e.enquiry_id, new Date(trialDateTime).toISOString()), 'Trial time proposed. The other participant must confirm it.')}>Propose trial time</Button>
                </> : <>
                  <SelectField label="Report a" value={lessonType} onChange={(ev) => { const ty = ev.target.value as InteractionType; setLessonType(ty); setLessonStatus(statusesFor(ty)[1]) }}><option value="TRIAL_LESSON">Trial lesson</option><option value="ONGOING_TUITION">Ongoing tuition</option></SelectField>
                  <SelectField label="Status" value={lessonStatus} onChange={(ev) => setLessonStatus(ev.target.value as InteractionStatus)}>{statusesFor(lessonType).map((s) => <option key={s}>{s}</option>)}</SelectField>
                  <Button variant="secondary" disabled={pending} onClick={() => void go(() => api.enquiries.reportInteraction(e.enquiry_id, lessonType, lessonStatus), 'Ongoing tuition reported.')}>Report</Button>
                </>}
                {lessonType === 'TRIAL_LESSON' && <SelectField label="Or report" value={lessonType} onChange={(ev) => setLessonType(ev.target.value as InteractionType)}><option value="TRIAL_LESSON">Trial lesson</option><option value="ONGOING_TUITION">Ongoing tuition</option></SelectField>}
              </div>
            )}
          </section>
        )}
        <EnquiryDisputes enquiryId={e.enquiry_id} interactions={t.interactions} />
      </div>
    </Dialog>
    <ConfirmDialog open={confirming !== null} title={confirming?.title ?? ''} confirm={confirming?.confirm ?? 'Confirm'} tone={confirming?.tone} onClose={() => setConfirming(null)} onConfirm={() => (confirming ? confirming.run() : false)}>
      {confirming?.body}
    </ConfirmDialog>
    <ConfirmDialog open={discarding} title="Discard unsent text?" confirm="Discard and close" onClose={() => setDiscarding(false)} onConfirm={() => { onClose() }}>
      You have text that has not been sent. If you close this enquiry now, it will be lost.
    </ConfirmDialog>
    </>
  )
}
