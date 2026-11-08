import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Ban, CalendarCheck2, Check, CheckCheck, MessageSquare, Send, X } from 'lucide-react'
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
              <label className="sr-only" htmlFor="reply">Message</label>
              <textarea id="reply" className="input min-h-20" placeholder={isTutor && e.status === 'Pending' ? 'Add a note with your reply (optional)…' : `Write to ${other}…`} value={msg} onChange={(ev) => setMsg(ev.target.value)} />
              <div className="flex flex-wrap gap-2">
                {isTutor && e.status === 'Pending' && <>
                  <Button size="sm" disabled={pending} onClick={() => void send('Accepted')}><Check className="size-4" />Accept</Button>
                  <Button size="sm" variant="danger" disabled={pending} onClick={() => ask('Decline this enquiry?', `${other} will see that you declined${msg.trim() ? ', with your note' : ''}. The enquiry will be closed to new messages.`, 'Decline enquiry', () => api.enquiries.respond(e.enquiry_id, 'Declined', msg), 'Enquiry declined.')}><X className="size-4" />Decline</Button>
                </>}
                <Button size="sm" variant="secondary" disabled={!msg.trim() || pending} onClick={() => void send('Message')}><Send className="size-4" />Send message</Button>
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
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => ask('Mark the tuition as finished?', 'The enquiry will be closed. Lessons can still be reported and reviewed.', 'Mark finished', () => api.enquiries.close(e.enquiry_id), 'Enquiry closed. Lessons can still be reported and reviewed.', 'primary')}>Mark tuition finished</Button>
              </div>
            ))}
          </section>
        )}

        {(e.status === 'Accepted' || e.status === 'Closed' || t.interactions.length > 0) && (
          <section aria-label="Lessons" className="rounded-xl border border-line bg-white p-4">
            <h3 className="flex items-center gap-2 text-sm font-bold"><CalendarCheck2 className="size-4 text-forest" /> Lessons</h3>
            <p className="mt-1 text-xs">One side reports a lesson; the other confirms it. Only confirmed lessons can be reviewed.</p>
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
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!confirmBlock && <Button size="sm" disabled={pending} onClick={() => void go(() => api.enquiries.confirmInteraction(i.interaction_id), 'Lesson confirmed.')}><Check className="size-4" />Confirm</Button>}
                      {!i.confirmed_by_user_id && i.reported_by_user_id === viewerId && (
                        <label className="flex items-center gap-2 text-xs font-semibold">Update status
                          <select className="input w-auto py-1 text-sm" disabled={pending} value={i.interaction_status} onChange={(ev) => void go(() => api.enquiries.updateInteractionStatus(i.interaction_id, ev.target.value as InteractionStatus), 'Lesson status updated.')}>
                            {statusesFor(i.interaction_type).map((s) => <option key={s}>{s}</option>)}
                          </select>
                        </label>
                      )}
                      {i.dispute_status === 'None' && viewerId && <Button size="sm" variant="ghost" disabled={pending} onClick={() => ask('Raise a dispute?', 'An admin will review this lesson. A disputed lesson may be left out of public reviews until it is resolved.', 'Raise dispute', () => api.enquiries.disputeInteraction(i.interaction_id), 'Dispute raised. An admin will review it.')}><AlertTriangle className="size-4" />Dispute</Button>}
                      {isParent && !review && !reviewBlock && reviewing !== i.interaction_id && <Button size="sm" variant="amber" onClick={() => setReviewing(i.interaction_id)}>Write a review</Button>}
                    </div>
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
            {!reportBlock && viewerId && (
              <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <SelectField label="Report a" value={lessonType} onChange={(ev) => { const ty = ev.target.value as InteractionType; setLessonType(ty); setLessonStatus(statusesFor(ty)[1]) }}>
                  <option value="TRIAL_LESSON">Trial lesson</option><option value="ONGOING_TUITION">Ongoing tuition</option>
                </SelectField>
                <SelectField label="Status" value={lessonStatus} onChange={(ev) => setLessonStatus(ev.target.value as InteractionStatus)}>
                  {statusesFor(lessonType).map((s) => <option key={s}>{s}</option>)}
                </SelectField>
                <Button variant="secondary" disabled={pending} onClick={() => void go(() => api.enquiries.reportInteraction(e.enquiry_id, lessonType, lessonStatus), 'Lesson reported. The other party will be asked to confirm it.')}>Report</Button>
              </div>
            )}
          </section>
        )}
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
