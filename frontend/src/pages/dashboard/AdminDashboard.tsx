import { useState, type ReactNode } from 'react'
import { CheckCircle2, FileCheck2, Info, ShieldAlert, Star } from 'lucide-react'
import { PAGE_SIZE_MAX, apiIsLive, type AdminPendingVerification, type AdminQueueRow, type AdminReviewRow, type Id, type ModerationDecision, type ProfileStatus } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { useAction } from '../../data/useAction'
import type { QueryResult } from '../../data/useApiQuery'
import { usePagedQuery } from '../../data/usePagedQuery'
import { useViewer } from '../../data/useViewer'
import { useClientState } from '../../state/ClientState'
import { DashboardShell, Metric, Panel, ReasonDialog, useTab } from '../../components/dashboard/DashboardShell'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { LoadError, LoadingBlock } from '../../components/ui/QueryState'
import { Avatar, EmptyState, Stars, StatusPill, statusLabel } from '../../components/ui/misc'
import { formatDate, timeAgo } from '../../lib/format'

type Tab = 'overview' | 'profiles' | 'documents' | 'reviews' | 'accounts' | 'enquiries' | 'disputes'
const DECISION: Record<ModerationDecision, { title: string; confirm: string; done: string }> = {
  approved: { title: 'Approve this profile', confirm: 'Approve', done: 'Approved.' },
  changes_requested: { title: 'Request changes', confirm: 'Request changes', done: 'Changes requested from the tutor.' },
  rejected: { title: 'Reject this profile', confirm: 'Reject', done: 'Profile rejected.' },
}

/** Shows a loading block, a retryable error, or the loaded data. A failed load is never shown as an empty list. */
function Gate<T>({ q, title, children }: { q: QueryResult<T>; title: string; children: (data: T) => ReactNode }) {
  if (q.status === 'error') return <LoadError title={title} message={q.error} onRetry={q.refetch} />
  if (q.data === undefined) return <LoadingBlock rows={3} />
  return <>{children(q.data)}</>
}

/** These areas need admin endpoints that are not part of the current API contract. Nothing is simulated in their place. */
function NotInContract({ title, needs }: { title: string; needs: string }) {
  return (
    <EmptyState icon={<Info className="size-6" />} title={title}>
      This section needs a backend endpoint that is not in the current API contract yet: {needs}. It will appear here once the contract includes it.
    </EmptyState>
  )
}

/** "Show more" for a paged list. Renders nothing when the last page was not full. */
function LoadMore({ q, what }: { q: { hasMore: boolean; loadingMore: boolean; moreError: string | null; loadMore: () => void }; what: string }) {
  if (!q.hasMore) return null
  return (
    <div className="mt-4 text-center">
      <Button variant="secondary" loading={q.loadingMore} onClick={q.loadMore}>Show more {what}</Button>
      {q.moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{q.moreError}</p>}
    </div>
  )
}

export default function AdminDashboard() {
  const api = useApi()
  const act = useAction()
  const { notify } = useClientState()
  const viewer = useViewer()
  const [tab, setTab] = useTab<Tab>('overview', ['overview', 'profiles', 'documents', 'reviews', 'accounts', 'enquiries', 'disputes'])
  const [decide, setDecide] = useState<{ tutor: Id; decision: ModerationDecision } | null>(null)
  const [hide, setHide] = useState<Id | null>(null)
  const [busy, setBusy] = useState<Id | null>(null)
  // Which profiles the queue lists. Decisions are offered only on pending_review rows; the other statuses are read-only here.
  const [queueStatus, setQueueStatus] = useState<ProfileStatus>('pending_review')
  const pendingList = queueStatus === 'pending_review'
  // Decisions that publish, approve or restore ask first. The dialog closes when `run` resolves to anything but false.
  const [confirming, setConfirming] = useState<{ title: string; body: string; confirm: string; tone: 'danger' | 'primary'; run: () => Promise<boolean> } | null>(null)
  const ask = (title: string, body: string, confirm: string, run: () => Promise<boolean>, tone: 'danger' | 'primary' = 'danger') => setConfirming({ title, body, confirm, tone, run })

  // Each list loads PAGE_SIZE_MAX rows at a time; "Show more" fetches the next page.
  const queue = usePagedQuery((a, offset, limit) => a.admin.tutorQueue({ status: queueStatus, limit, offset }), [queueStatus], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.tutor_id })
  const docs = usePagedQuery((a, offset, limit) => a.admin.pendingVerifications({ limit, offset }), [], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.verification_id })
  const reviews = usePagedQuery((a, offset, limit) => a.admin.reviews({ limit, offset }), [], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.review_id })
  const reloadAll = () => { queue.refetch(); docs.refetch(); reviews.refetch() }

  /** One moderation change through the API, then a reload. Returns whether it worked. */
  const run = async (fn: () => Promise<unknown>, success: string) => {
    const r = await act(fn, success)
    reloadAll()
    return r.ok
  }

  const approve = async (t: AdminQueueRow) => {
    setBusy(t.tutor_id)
    const ok = await run(() => api.admin.moderateProfile(t.tutor_id, 'approved'), 'Approval recorded.')
    // In API mode approving and publishing are two operations and the server decides whether publication is allowed.
    // The demo approves and publishes in one step (its store words the outcome), so only the API calls publish separately.
    if (ok && apiIsLive) {
      const published = await run(() => api.admin.publishProfile(t.tutor_id), 'Approved and published.')
      if (!published) notify('The approval was recorded, but the profile is not published yet.', 'info')
    }
    setBusy(null)
    return ok
  }

  const decideVerification = async (v: AdminPendingVerification, status: 'approved' | 'rejected') => {
    setBusy(v.verification_id)
    const ok = await run(() => api.admin.decideVerification(v.verification_id, status), status === 'approved' ? 'Document approved.' : 'Document rejected.')
    setBusy(null)
    return ok
  }

  const reviewList = reviews.data ?? []
  const visible = reviewList.filter((r) => r.moderation_status === 'visible').length
  const hidden = reviewList.length - visible
  const anyError = queue.status === 'error' || docs.status === 'error' || reviews.status === 'error'

  const reviewCard = (r: AdminReviewRow) => (
    <li key={r.review_id} className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="wrap-safe min-w-0 font-bold text-forest-deep">{r.tutor_name} <span className="font-normal text-body">· from {r.parent_name}</span></span>
        <span className="flex flex-wrap items-center gap-2"><Stars value={r.rating} />{r.dispute_status !== 'None' && <StatusPill status={r.dispute_status} />}<StatusPill status={r.moderation_status} /></span>
      </div>
      {r.review_text && <p className="wrap-safe mt-2">“{r.review_text}”</p>}
      <p className="mt-2 text-xs">{formatDate(r.created_at)}{r.last_decision && ` · last decision: ${r.last_decision === 'hide' ? 'hidden' : 'restored'}${r.last_reason ? ` (${r.last_reason})` : ''}`}</p>
      <div className="mt-3">
        {r.moderation_status === 'visible'
          ? <Button size="sm" variant="danger" onClick={() => setHide(r.review_id)}>Hide review</Button>
          : <Button size="sm" variant="secondary" loading={busy === r.review_id} onClick={() => ask('Restore this review?', 'It will show again on the tutor’s public profile and count towards their rating.', 'Restore review', async () => { setBusy(r.review_id); const ok = await run(() => api.admin.moderateReview(r.review_id, 'restore'), 'Review restored.'); setBusy(null); return ok }, 'primary')}>Restore review</Button>}
      </div>
    </li>
  )

  return (
    <DashboardShell title="Admin console" tab={tab} onTab={setTab}
      subtitle={<span className="text-sm">Signed in as {viewer.user?.full_name ?? 'an admin'}{apiIsLive ? '' : ' (sample admin)'}. Every decision is written to an append-only history.</span>}
      tabs={[
        { value: 'overview', label: 'Overview' },
        { value: 'profiles', label: 'Profile reviews', count: pendingList ? queue.data?.length : undefined },
        { value: 'documents', label: 'Documents', count: docs.data?.length },
        { value: 'accounts', label: 'Accounts' },
        { value: 'enquiries', label: 'Enquiries' },
        { value: 'disputes', label: 'Disputes' },
        { value: 'reviews', label: 'Reviews' },
      ]}>

      {tab === 'overview' && <>
        {anyError && <LoadError title="Some figures could not be loaded" message={queue.error ?? docs.error ?? reviews.error} onRetry={reloadAll} />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Awaiting profile review" value={queue.data && pendingList ? `${queue.data.length}${queue.hasMore ? '+' : ''}` : '—'} note={pendingList ? undefined : 'Switch the Profile reviews filter back to Pending review'} onClick={() => setTab('profiles')} />
          <Metric label="Documents to check" value={docs.data ? `${docs.data.length}${docs.hasMore ? '+' : ''}` : '—'} onClick={() => setTab('documents')} />
          <Metric label="Visible reviews" value={reviews.data ? visible : '—'} onClick={() => setTab('reviews')} />
          <Metric label="Hidden reviews" value={reviews.data ? hidden : '—'} onClick={() => setTab('reviews')} />
        </div>
        <p className="text-xs">Figures count the rows loaded so far ({PAGE_SIZE_MAX} at a time; a "+" means more can be loaded in that tab). Account, enquiry and dispute totals need endpoints the API does not have yet.</p>
      </>}

      {tab === 'profiles' && (
        <Panel title="Profile review queue" sub="Approving records your decision and then asks the server to publish the profile. The server refuses if a publication requirement is not met, and says what is missing."
          action={<select aria-label="Show profiles with status" className="input w-auto py-1.5 text-sm" value={queueStatus} onChange={(ev) => setQueueStatus(ev.target.value as ProfileStatus)}>
            {(['pending_review', 'changes_requested', 'rejected', 'published'] as const).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>}>
          <Gate q={queue} title="We couldn’t load the review queue">
            {(rows) => rows.length ? (
              <ul className="stagger grid gap-4">
                {rows.map((t) => {
                  const documents = [
                    { type: 'identity', status: t.identity_status, ref: t.identity_document_reference },
                    { type: 'qualification', status: t.qualification_status, ref: t.qualification_document_reference },
                  ]
                  const unapproved = documents.some((d) => d.status !== 'approved')
                  return (
                    <li key={t.tutor_id} className="card p-5">
                      <div className="flex flex-wrap items-start gap-4">
                        <Avatar name={t.full_name} size={48} />
                        <div className="min-w-0 flex-1">
                          <p className="wrap-safe text-lg font-bold text-forest-deep">{t.full_name} {!pendingList && <StatusPill status={t.profile_status} />}</p>
                          <p className="wrap-safe text-sm">Submitted {t.submitted_for_review_at ? timeAgo(t.submitted_for_review_at) : '—'}{t.latest_decision && ` · last decision: ${statusLabel(t.latest_decision)}`}</p>
                          <div className="mt-3 grid gap-2 rounded-lg bg-ivory p-3 text-sm sm:grid-cols-2">
                            {documents.map((d) => (
                              <div key={d.type} className="min-w-0">
                                <p className="flex flex-wrap items-center gap-2 font-semibold capitalize text-forest-deep">{d.type} document <StatusPill status={d.status ?? 'missing'} /></p>
                                {d.ref && <p className="wrap-safe font-mono text-xs">{d.ref}</p>}
                              </div>
                            ))}
                          </div>
                          {unapproved
                            ? <p className="mt-2 flex items-start gap-2 text-sm text-amber-ink"><ShieldAlert className="mt-0.5 size-4 shrink-0" /><span>A document is not approved yet. Check the Documents tab first; publication needs both approved.</span></p>
                            : <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-forest"><CheckCircle2 className="size-4" />Both documents are approved.</p>}
                        </div>
                      </div>
                      {pendingList ? <div className="mt-4 flex flex-wrap gap-2">
                        <Button size="sm" loading={busy === t.tutor_id} onClick={() => ask('Approve and publish this profile?', unapproved ? 'A document is not approved yet, so the server may refuse to publish. Your approval is still recorded.' : 'Your approval is recorded, then the profile is published and parents can find it.', 'Approve and publish', () => approve(t), 'primary')}>Approve</Button>
                        <Button size="sm" variant="secondary" onClick={() => setDecide({ tutor: t.tutor_id, decision: 'changes_requested' })}>Request changes</Button>
                        <Button size="sm" variant="danger" onClick={() => setDecide({ tutor: t.tutor_id, decision: 'rejected' })}>Reject</Button>
                      </div> : <p className="mt-3 text-xs">Decisions are made on profiles that are pending review. This list is read-only.</p>}
                    </li>
                  )
                })}
              </ul>
            ) : <EmptyState icon={<CheckCircle2 className="size-6" />} title={pendingList ? 'Queue is clear' : `No ${statusLabel(queueStatus).toLowerCase()} profiles`}>{pendingList ? 'No profiles are waiting for review.' : 'Nothing with this status.'}</EmptyState>}
          </Gate>
          <LoadMore q={queue} what="profiles" />
        </Panel>
      )}

      {tab === 'documents' && (
        <Panel title="Documents to check">
          <Gate q={docs} title="We couldn’t load the documents">
            {(rows) => rows.length ? (
              <ul className="stagger grid gap-3 md:grid-cols-2">
                {rows.map((v) => (
                  <li key={v.verification_id} className="card p-5">
                    <div className="flex items-start gap-3">
                      <FileCheck2 className="mt-0.5 size-5 shrink-0 text-forest" />
                      <div className="min-w-0 flex-1">
                        <p className="wrap-safe font-bold capitalize text-forest-deep">{v.verification_type} · {v.tutor_name}</p>
                        <p className="wrap-safe font-mono text-xs">{v.document_reference ?? 'No reference'}</p>
                      </div>
                    </div>
                    <div className="mt-4 flex gap-2">
                      <Button size="sm" loading={busy === v.verification_id} onClick={() => ask(`Approve this ${v.verification_type} document?`, `${v.tutor_name}’s ${v.verification_type} document will be marked approved.`, 'Approve document', () => decideVerification(v, 'approved'), 'primary')}>Approve</Button>
                      <Button size="sm" variant="danger" disabled={busy === v.verification_id} onClick={() => ask(`Reject this ${v.verification_type} document?`, `${v.tutor_name}’s ${v.verification_type} document will be marked rejected.`, 'Reject document', () => decideVerification(v, 'rejected'))}>Reject</Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <EmptyState icon={<FileCheck2 className="size-6" />} title="No documents waiting">New uploads from tutors appear here.</EmptyState>}
          </Gate>
          <LoadMore q={docs} what="documents" />
        </Panel>
      )}

      {tab === 'accounts' && <Panel title="Accounts"><NotInContract title="Account management isn’t available yet" needs="listing users and changing an account’s status (suspend or reactivate)" /></Panel>}
      {tab === 'enquiries' && <Panel title="Enquiry overview"><NotInContract title="Enquiry overview isn’t available yet" needs="an admin listing of enquiries" /></Panel>}
      {tab === 'disputes' && <Panel title="Lesson disputes"><NotInContract title="Dispute handling isn’t available yet" needs="listing disputed lessons and marking a dispute resolved. Reviews on a disputed lesson show a Disputed badge in the Reviews tab" /></Panel>}

      {tab === 'reviews' && (
        <Panel title="Reviews" sub="Hiding needs a reason. Hidden reviews are removed from the public profile and rating.">
          <Gate q={reviews} title="We couldn’t load the reviews">
            {(rows) => rows.length ? <ul className="stagger grid gap-3">{rows.map(reviewCard)}</ul> : <EmptyState icon={<Star className="size-6" />} title="No reviews yet" />}
          </Gate>
          <LoadMore q={reviews} what="reviews" />
        </Panel>
      )}

      {decide && <ReasonDialog open title={DECISION[decide.decision].title} confirm={DECISION[decide.decision].confirm} required={decide.decision !== 'approved'}
        onClose={() => setDecide(null)} onSubmit={(reason) => run(() => api.admin.moderateProfile(decide.tutor, decide.decision, reason.trim() || undefined), DECISION[decide.decision].done)} />}
      {hide != null && <ReasonDialog open title="Hide this review" confirm="Hide review" required onClose={() => setHide(null)}
        onSubmit={(reason) => run(() => api.admin.moderateReview(hide, 'hide', reason.trim()), 'Review hidden.')} />}
      <ConfirmDialog open={confirming !== null} title={confirming?.title ?? ''} confirm={confirming?.confirm ?? 'Confirm'} tone={confirming?.tone} onClose={() => setConfirming(null)} onConfirm={() => (confirming ? confirming.run() : false)}>
        {confirming?.body}
      </ConfirmDialog>
    </DashboardShell>
  )
}
