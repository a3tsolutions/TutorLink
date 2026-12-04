import { useState, type ReactNode } from 'react'
import { CheckCircle2, FileCheck2, Info, ShieldAlert, Star, UsersRound } from 'lucide-react'
import { PAGE_SIZE_MAX, apiIsLive, type AccountStatus, type AdminAccountRow, type AdminPendingVerification, type AdminQueueRow, type AdminReviewRow, type AdminTutorTrialPair, type EnquiryStatus, type Id, type ModerationDecision, type ProfileStatus, type Role } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { useAction } from '../../data/useAction'
import { useApiQuery, type QueryResult } from '../../data/useApiQuery'
import { usePagedQuery } from '../../data/usePagedQuery'
import { useViewer } from '../../data/useViewer'
import { useClientState } from '../../state/ClientState'
import { DashboardShell, Metric, Panel, ReasonDialog, useTab } from '../../components/dashboard/DashboardShell'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { LoadError, LoadingBlock } from '../../components/ui/QueryState'
import { Avatar, EmptyState, Stars, StatusPill, statusLabel } from '../../components/ui/misc'
import { formatDate, timeAgo } from '../../lib/format'
import AdminDisputesPanel from './AdminDisputesPanel'

export const ADMIN_TAB_VALUES = ['overview', 'profiles', 'documents', 'reviews', 'accounts', 'enquiries', 'disputes', 'tutorPairs'] as const
type Tab = (typeof ADMIN_TAB_VALUES)[number]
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

export function TutorTrialPairsTable({ rows }: { rows: AdminTutorTrialPair[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white">
      <table aria-label="Tutor trial pairs" className="w-full text-left text-sm">
        <thead className="bg-sage/30 text-forest-deep">
          <tr><th scope="col" className="px-5 py-3 font-semibold">Tutor</th><th scope="col" className="px-5 py-3 text-right font-semibold">Scheduled parent–tutor pairs</th></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.tutor_id}>
              <th scope="row" className="px-5 py-3 font-semibold text-forest-deep">{row.tutor_name}</th>
              <td className="px-5 py-3 text-right tabular-nums">{row.distinct_parent_tutor_pairs}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Accounts and the enquiry overview exist only on the real API; the demo makes no request for them. */
function LiveOnly({ title }: { title: string }) {
  return (
    <EmptyState icon={<Info className="size-6" />} title={title}>
      This section works when TutorLink is connected to the API. The demo does not simulate it.
    </EmptyState>
  )
}

/** An approval only applies to the current review cycle when its timestamp is at or after submission. */
function hasApprovalForCurrentSubmission(t: AdminQueueRow): boolean {
  if (t.latest_decision !== 'approved') return false
  if (t.submitted_for_review_at === null) return true
  if (t.latest_decision_at === null) return false
  const submittedAt = Date.parse(t.submitted_for_review_at)
  const decidedAt = Date.parse(t.latest_decision_at)
  return Number.isFinite(submittedAt) && Number.isFinite(decidedAt) && decidedAt >= submittedAt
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
  const [tab, setTab] = useTab<Tab>('overview', ADMIN_TAB_VALUES)
  const [decide, setDecide] = useState<{ tutor: Id; decision: ModerationDecision } | null>(null)
  const [hide, setHide] = useState<Id | null>(null)
  const [busy, setBusy] = useState<Id | null>(null)
  const [documentLinks, setDocumentLinks] = useState<Record<string, { url: string; expiresAt: number }>>({})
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
  const pairCount = useApiQuery((a) => a.admin.trialPairCount(), [])
  const tutorPairs = usePagedQuery((a, offset, limit) => a.admin.tutorTrialPairs({ limit, offset }), [], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.tutor_id })
  // Accounts and enquiries load only when their tab is open, and never in demo mode.
  const [roleFilter, setRoleFilter] = useState<Role | ''>('')
  const [accountFilter, setAccountFilter] = useState<AccountStatus | ''>('')
  const [enquiryFilter, setEnquiryFilter] = useState<EnquiryStatus | ''>('')
  const accounts = usePagedQuery((a, offset, limit) => a.admin.accounts({ role: roleFilter || undefined, account_status: accountFilter || undefined, limit, offset }), [roleFilter, accountFilter], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.user_id, enabled: apiIsLive && tab === 'accounts' })
  const enquiryList = usePagedQuery((a, offset, limit) => a.admin.enquiries({ status: enquiryFilter || undefined, limit, offset }), [enquiryFilter], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.enquiry_id, enabled: apiIsLive && tab === 'enquiries' })
  const reloadAll = () => { queue.refetch(); docs.refetch(); reviews.refetch(); pairCount.refetch(); tutorPairs.refetch() }

  /** One moderation change through the API, then a reload. Returns whether it worked. */
  const run = async (fn: () => Promise<unknown>, success: string) => {
    const r = await act(fn, success)
    reloadAll()
    return r.ok
  }

  const approve = async (t: AdminQueueRow) => {
    setBusy(t.tutor_id)
    // Approval is append-only. If an earlier attempt recorded it but publication was blocked by missing
    // requirements, retry publication directly instead of asking the API to record a duplicate decision.
    const approvalAlreadyRecorded = apiIsLive && hasApprovalForCurrentSubmission(t)
    const ok = approvalAlreadyRecorded || await run(() => api.admin.moderateProfile(t.tutor_id, 'approved'), 'Approval recorded.')
    // In API mode approving and publishing are two operations and the server decides whether publication is allowed.
    // The demo approves and publishes in one step (its store words the outcome), so only the API calls publish separately.
    if (ok && apiIsLive) {
      const published = await run(() => api.admin.publishProfile(t.tutor_id), 'Approved and published.')
      if (!published) notify('The approval is recorded, but the profile is not published yet. Resolve the listed requirements and try again.', 'info')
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

  const prepareDocumentView = async (verificationId: Id) => {
    setBusy(verificationId)
    const result = await act(() => api.admin.verificationDocumentUrl(verificationId))
    setBusy(null)
    if (result.ok) setDocumentLinks((current) => ({ ...current, [String(verificationId)]: { url: result.value.url, expiresAt: Date.now() + result.value.expires_in * 1000 } }))
  }

  const changeAccount = (u: AdminAccountRow) => {
    const suspend = u.account_status === 'active'
    ask(
      suspend ? `Suspend ${u.full_name}?` : `Reactivate ${u.full_name}?`,
      suspend
        ? `This ${u.role} account will not be able to make changes until it is reactivated.${u.role === 'tutor' ? ' The tutor’s public profile will be hidden.' : ''}`
        : `This ${u.role} account will be able to make changes again.`,
      suspend ? 'Suspend account' : 'Reactivate account',
      async () => {
        const r = await act(() => api.admin.setAccountStatus(u.user_id, suspend ? 'suspended' : 'active'), suspend ? 'Account suspended.' : 'Account reactivated.')
        accounts.refetch()
        return r.ok
      },
      suspend ? 'danger' : 'primary',
    )
  }

  const reviewList = reviews.data ?? []
  const visible = reviewList.filter((r) => r.moderation_status === 'visible').length
  const hidden = reviewList.length - visible
  const anyError = queue.status === 'error' || docs.status === 'error' || reviews.status === 'error' || pairCount.status === 'error'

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
      subtitle={<span className="text-sm">Signed in as {viewer.user?.full_name ?? 'an admin'}{apiIsLive ? '' : ' (sample admin)'}. Profile and review moderation have append-only records; account changes do not yet have a durable audit trail.</span>}
      tabs={[
        { value: 'overview', label: 'Overview' },
        { value: 'profiles', label: 'Profile reviews', count: pendingList ? queue.data?.length : undefined },
        { value: 'documents', label: 'Documents', count: docs.data?.length },
        { value: 'accounts', label: 'Accounts' },
        { value: 'enquiries', label: 'Enquiries' },
        { value: 'disputes', label: 'Disputes' },
        { value: 'reviews', label: 'Reviews' },
        { value: 'tutorPairs', label: 'Tutor pairs', count: tutorPairs.data?.length },
      ]}>

      {tab === 'overview' && <>
        {anyError && <LoadError title="Some figures could not be loaded" message={queue.error ?? docs.error ?? reviews.error ?? pairCount.error} onRetry={reloadAll} />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Awaiting profile review" value={queue.data && pendingList ? `${queue.data.length}${queue.hasMore ? '+' : ''}` : '—'} note={pendingList ? undefined : 'Switch the Profile reviews filter back to Pending review'} onClick={() => setTab('profiles')} />
          <Metric label="Documents to check" value={docs.data ? `${docs.data.length}${docs.hasMore ? '+' : ''}` : '—'} onClick={() => setTab('documents')} />
          <Metric label="Visible reviews" value={reviews.data ? visible : '—'} onClick={() => setTab('reviews')} />
          <Metric label="Hidden reviews" value={reviews.data ? hidden : '—'} onClick={() => setTab('reviews')} />
          <Metric label="Parent–tutor pairs ever scheduled" value={pairCount.data?.distinct_parent_tutor_pairs ?? '—'} />
        </div>
        <p className="text-xs">Figures count the rows loaded so far ({PAGE_SIZE_MAX} at a time; a "+" means more can be loaded in that tab). Account, enquiry and dispute totals are not included here.</p>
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
                  const approvalRecorded = apiIsLive && hasApprovalForCurrentSubmission(t)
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
                        <Button size="sm" loading={busy === t.tutor_id} onClick={() => ask(
                          approvalRecorded ? 'Publish this approved profile?' : 'Approve and publish this profile?',
                          approvalRecorded
                            ? unapproved ? 'Your approval is already recorded. A document is not approved yet, so the server may refuse publication.' : 'Your approval is already recorded. The profile will be published if all requirements are met.'
                            : unapproved ? 'A document is not approved yet, so the server may refuse to publish. Your approval will still be recorded.' : 'Your approval will be recorded, then the profile will be published and parents can find it.',
                          approvalRecorded ? 'Publish profile' : 'Approve and publish',
                          () => approve(t), 'primary'
                        )}>{approvalRecorded ? 'Publish' : 'Approve'}</Button>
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
                        {v.document_reference?.startsWith('verifications/') ? <p className="mt-1 text-xs">Private uploaded document</p> : <p className="wrap-safe text-xs">{v.document_reference ?? 'No document attached'}</p>}
                      </div>
                    </div>
                    {v.document_reference?.startsWith('verifications/') && apiIsLive && <div className="mt-3 flex flex-wrap items-center gap-2">
                      {documentLinks[String(v.verification_id)]?.expiresAt > Date.now() ? <a className="text-sm font-semibold text-forest underline" href={documentLinks[String(v.verification_id)].url} target="_blank" rel="noreferrer">Open secure view (expires in 1 minute)</a> : <Button size="sm" variant="secondary" loading={busy === v.verification_id} onClick={() => void prepareDocumentView(v.verification_id)}>Prepare secure view</Button>}
                    </div>}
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

      {tab === 'accounts' && (
        <Panel title="Accounts" sub="Suspend or reactivate an account. You cannot change your own, and the last active admin cannot be suspended."
          action={apiIsLive ? <div className="flex flex-wrap gap-2">
            <select aria-label="Filter accounts by role" className="input w-auto py-1.5 text-sm" value={roleFilter} onChange={(ev) => setRoleFilter(ev.target.value as Role | '')}>
              <option value="">All roles</option>
              {(['parent', 'tutor', 'admin'] as const).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
            <select aria-label="Filter accounts by status" className="input w-auto py-1.5 text-sm" value={accountFilter} onChange={(ev) => setAccountFilter(ev.target.value as AccountStatus | '')}>
              <option value="">All statuses</option>
              {(['active', 'suspended'] as const).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
          </div> : undefined}>
          {!apiIsLive ? <LiveOnly title="Accounts need the live API" /> : <>
            <Gate q={accounts} title="We couldn’t load the accounts">
              {(rows) => rows.length ? (
                <ul className="stagger grid gap-3">
                  {rows.map((u) => (
                    <li key={u.user_id} className="card flex flex-wrap items-center gap-3 p-4">
                      <Avatar name={u.full_name} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="wrap-safe flex flex-wrap items-center gap-2 font-bold text-forest-deep">{u.full_name} <StatusPill status={u.account_status} /></p>
                        <p className="text-xs">{statusLabel(u.role)} · joined {formatDate(u.created_at)}</p>
                      </div>
                      {u.user_id === viewer.user?.user_id
                        ? <span className="text-xs font-semibold">Your account</span>
                        : <Button size="sm" variant={u.account_status === 'active' ? 'danger' : 'secondary'} onClick={() => changeAccount(u)}>{u.account_status === 'active' ? 'Suspend' : 'Reactivate'}</Button>}
                    </li>
                  ))}
                </ul>
              ) : <EmptyState icon={<UsersRound className="size-6" />} title="No accounts found">No accounts match these filters.</EmptyState>}
            </Gate>
            <LoadMore q={accounts} what="accounts" />
          </>}
        </Panel>
      )}

      {tab === 'enquiries' && (
        <Panel title="Enquiry overview" sub="Read-only. Message text, student names and contact details are not shown."
          action={apiIsLive ? <select aria-label="Filter enquiries by status" className="input w-auto py-1.5 text-sm" value={enquiryFilter} onChange={(ev) => setEnquiryFilter(ev.target.value as EnquiryStatus | '')}>
            <option value="">All statuses</option>
            {(['Pending', 'Accepted', 'Declined', 'Cancelled', 'Closed'] as const).map((s) => <option key={s} value={s}>{s}</option>)}
          </select> : undefined}>
          {!apiIsLive ? <LiveOnly title="The enquiry overview needs the live API" /> : <>
            <Gate q={enquiryList} title="We couldn’t load the enquiries">
              {(rows) => rows.length ? (
                <ul className="stagger grid gap-3">
                  {rows.map((e) => (
                    <li key={e.enquiry_id} className="card p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="wrap-safe min-w-0 font-bold text-forest-deep">{e.tutor_name} <span className="font-normal text-body">· from {e.parent_name}</span></span>
                        <span className="flex flex-wrap items-center gap-2"><StatusPill status={e.status} />{e.pending_cancellation && <span className="text-xs font-bold text-amber-ink">Cancellation pending</span>}</span>
                      </div>
                      <p className="wrap-safe mt-1 text-sm">{e.subjects.join(', ') || 'No subjects listed'}</p>
                      <p className="mt-1 text-xs">Sent {formatDate(e.created_at)} · updated {timeAgo(e.updated_at)}</p>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState icon={<Info className="size-6" />} title="No enquiries found">{enquiryFilter ? 'No enquiries have this status.' : 'Enquiries appear here once parents send them.'}</EmptyState>}
            </Gate>
            <LoadMore q={enquiryList} what="enquiries" />
          </>}
        </Panel>
      )}

      {tab === 'disputes' && <Panel title="Disputes" sub="Review both participants’ statements and platform records. Outcomes and reasons are retained in the case history; temporary restrictions are unavailable until the account system supports them safely."><AdminDisputesPanel /></Panel>}

      {tab === 'reviews' && (
        <Panel title="Reviews" sub="Hiding needs a reason. Hidden reviews are removed from the public profile and rating.">
          <Gate q={reviews} title="We couldn’t load the reviews">
            {(rows) => rows.length ? <ul className="stagger grid gap-3">{rows.map(reviewCard)}</ul> : <EmptyState icon={<Star className="size-6" />} title="No reviews yet" />}
          </Gate>
          <LoadMore q={reviews} what="reviews" />
        </Panel>
      )}

      {tab === 'tutorPairs' && (
        <Panel title="Tutor pairs" sub="Counts distinct parents with a scheduled trial for each tutor. Rescheduling the same pair does not increase the count.">
          <Gate q={tutorPairs} title="We couldn’t load tutor pairs">
            {(rows) => rows.length ? <TutorTrialPairsTable rows={rows} /> : <EmptyState icon={<UsersRound className="size-6" />} title="No tutors found">Tutor profiles will appear here with a count of zero or more scheduled parent pairs.</EmptyState>}
          </Gate>
          <LoadMore q={tutorPairs} what="tutors" />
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
