import { useState } from 'react'
import { Check, Circle, Eye, Inbox, Send, Star, UserRound } from 'lucide-react'
import { PAGE_SIZE_MAX, apiIsLive, isApiError, toNumber, type Id, type InboxRow, type TutorDashboard as DashboardData } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { attentionOf, isActiveEnquiry } from '../../data/enquiryRules'
import { tabForMissing, verificationOf, type RunAction, type TutorTab } from '../../data/tutorDashboard'
import { useAction } from '../../data/useAction'
import { useApiQuery } from '../../data/useApiQuery'
import { usePagedQuery } from '../../data/usePagedQuery'
import { useReferenceData } from '../../data/useReferenceData'
import { useViewer } from '../../data/useViewer'
import { UnsavedProvider, useUnsavedRegistry } from '../../data/unsavedChanges'
import { useClientState } from '../../state/ClientState'
import { ActionRow, DashboardShell, Metric, Panel, useTab } from '../../components/dashboard/DashboardShell'
import { EnquiryThreadDrawer } from '../../components/enquiry/EnquiryThreadDrawer'
import { AvailabilityManager, Documents, FeeManager, LinkEditor, OfferingsEditor, ProfileForm } from '../../components/tutor/TutorEditors'
import { TutorPreview } from '../../components/tutor/TutorPreview'
import { Button, ButtonLink } from '../../components/ui/Button'
import { LoadError, LoadingBlock } from '../../components/ui/QueryState'
import { Avatar, EmptyState, Rating, Stars, StatusPill, statusLabel } from '../../components/ui/misc'
import { formatDate, timeAgo } from '../../lib/format'

function StatusBanner({ dash, onSubmit, onPreview, busy }: { dash: DashboardData; onSubmit: () => void; onPreview: () => void; busy: boolean }) {
  const latest = dash.latest_moderation
  const map: Record<DashboardData['profile_status'], { tone: string; title: string; text: string; action?: boolean }> = {
    draft: { tone: 'border-line bg-white', title: 'Your profile is a draft', text: 'Complete the checklist, upload your documents, then submit it for review.', action: true },
    pending_review: { tone: 'border-amber/50 bg-amber/10', title: 'Waiting for admin review', text: `Submitted ${dash.submitted_for_review_at ? timeAgo(dash.submitted_for_review_at) : ''}. Parents can’t see your profile until it is approved and published.` },
    published: { tone: 'border-sage-dim bg-sage/40', title: 'Your profile is live', text: 'Parents can find you in search and send enquiries. Changing your bio, qualifications, experience, photo or teaching modes sends it back to review.' },
    changes_requested: { tone: 'border-amber/50 bg-amber/10', title: 'Changes requested', text: latest?.reason ?? 'An admin asked for changes.', action: true },
    rejected: { tone: 'border-danger/30 bg-danger/5', title: 'Profile not approved', text: latest?.reason ?? 'An admin rejected this profile.', action: true },
  }
  const s = map[dash.profile_status]
  return (
    <div className={`rise flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5 ${s.tone}`}>
      <div className="min-w-[min(100%,18rem)] flex-1">
        <p className="flex flex-wrap items-center gap-2 font-bold text-forest-deep">{s.title} <StatusPill status={dash.profile_status} /></p>
        <p className="wrap-safe mt-1 text-sm">{s.text}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={onPreview}><Eye className="size-4" />Preview profile</Button>
        {s.action && <Button size="sm" loading={busy} onClick={onSubmit}><Send className="size-4" />{dash.profile_status === 'draft' ? 'Submit for review' : 'Resubmit for review'}</Button>}
      </div>
    </div>
  )
}

export default function TutorDashboard() {
  const api = useApi()
  const act = useAction()
  const { notify } = useClientState()
  const viewer = useViewer()
  const ref = useReferenceData()
  const L = ref.lookups
  const [tab, setTabRaw] = useTab<TutorTab>('overview', ['overview', 'enquiries', 'profile', 'fees', 'availability', 'documents', 'reviews'])
  const unsaved = useUnsavedRegistry()
  // Leaving a tab unmounts its editors, so ask first when one holds typed changes that are not saved.
  const setTab = (t: TutorTab) => { if (t !== tab && !unsaved.confirmLeave()) return; setTabRaw(t) }
  const [openId, setOpenId] = useState<Id | null>(null)
  const [filter, setFilter] = useState<'active' | 'all'>('active')
  const [preview, setPreview] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const dash = useApiQuery((a) => a.tutor.dashboard(), [])
  const edit = useApiQuery((a) => a.tutor.profileForEdit(), [])
  // Enquiries load PAGE_SIZE_MAX at a time; "Show older enquiries" fetches the next page. Lists and counts cover what is loaded.
  const inbox = usePagedQuery((a, offset, limit) => a.enquiries.inbox({ limit, offset }), [], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.enquiry_id })
  // Rating and public reviews exist only for a published profile; the dashboard contract has no rating of its own.
  const tutorId = dash.data?.tutor_id ?? null
  const isPublished = dash.data?.profile_status === 'published'
  const pub = useApiQuery(async (a) => {
    if (!tutorId) return null
    try { return await a.discovery.profile(tutorId) } catch (e) {
      if (isApiError(e) && e.kind === 'not_found') return null
      throw e
    }
  }, [tutorId], { enabled: isPublished && !!tutorId })

  const reload = () => { dash.refetch(); edit.refetch() }
  const run: RunAction = async (fn, success) => {
    const r = await act(() => fn(api), success)
    if (r.ok) reload()
    return r
  }

  const user = viewer.user
  const noProfile = dash.errorKind === 'not_found' || edit.errorKind === 'not_found'
  if (noProfile) {
    return <div className="container-page py-16"><EmptyState icon={<UserRound className="size-6" />} title="No tutor profile yet" action={<ButtonLink to="/become-a-tutor">Create a tutor profile</ButtonLink>}>{apiIsLive ? 'This account has no tutor profile.' : 'Choose a sample tutor from the Demo menu, or create a profile.'}</EmptyState></div>
  }
  if (dash.status === 'error' || edit.status === 'error' || inbox.status === 'error') {
    return (
      <div className="container-page py-16">
        <LoadError title="We couldn’t load your dashboard" message={dash.error ?? edit.error ?? inbox.error} onRetry={() => { dash.refetch(); edit.refetch(); inbox.refetch() }} />
      </div>
    )
  }
  if (ref.status === 'error' && !L) return <div className="container-page py-16"><LoadError title="We couldn’t load the options" message={ref.error} onRetry={ref.refetch} /></div>
  if (!dash.data || !edit.data || !inbox.data || !L) return <div className="container-page py-16"><LoadingBlock rows={4} /></div>

  const d = dash.data
  const e = edit.data
  const name = user?.full_name ?? 'Tutor'
  const enquiries = [...inbox.data].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const shown = filter === 'active' ? enquiries.filter((x) => isActiveEnquiry(x.status)) : enquiries
  const attention = enquiries.filter((x) => attentionOf(x).length)
  const missing = d.missing_for_publication
  const profile = pub.data ?? null
  const avg = profile ? toNumber(profile.avg_rating) : null
  const activeFees = e.fee_options.filter((f) => f.is_active).length

  const submitForReview = async () => {
    setSubmitting(true)
    const r = await run((a) => a.tutor.submitForReview())
    setSubmitting(false)
    if (!r.ok || !apiIsLive) return // the demo store words its own message
    // The database decides the status; say what it decided rather than assuming "pending review".
    if (r.value.profile_status === 'pending_review') notify('Submitted for review.', 'success')
    else notify(`Your profile status is now “${statusLabel(r.value.profile_status)}”.`, 'info')
  }

  const row = (x: InboxRow) => (
    <ActionRow key={x.enquiry_id} onClick={() => setOpenId(x.enquiry_id)} badges={attentionOf(x)} right={<Avatar name={x.parent_name} size={36} />}
      title={<span className="flex flex-wrap items-center gap-2">{x.parent_name} <StatusPill status={x.status} /></span>}
      meta={`${x.student_name ?? 'Student'} · ${x.board_name}, ${x.grade_name} · ${x.subjects.join(', ')} · ${timeAgo(x.updated_at)}`} />
  )

  return (
    <UnsavedProvider registry={unsaved.registry}>
    <DashboardShell title={`Hello, ${name.split(' ')[0]}`} tab={tab} onTab={setTab}
      subtitle={<span className="flex flex-wrap items-center gap-2 text-sm">Tutor account {user && <StatusPill status={user.account_status} />}{user?.account_status === 'suspended' && 'Your account is suspended, so your profile is hidden.'}</span>}
      aside={profile ? <div className="flex items-center gap-3"><Rating avg={avg} count={profile.review_count} /></div> : undefined}
      banner={<StatusBanner dash={d} busy={submitting} onSubmit={() => void submitForReview()} onPreview={() => setPreview(true)} />}
      tabs={[
        { value: 'overview', label: 'Overview' },
        { value: 'enquiries', label: 'Enquiries', count: attention.length || undefined },
        { value: 'profile', label: 'Profile' },
        { value: 'fees', label: 'Fees', count: activeFees },
        { value: 'availability', label: 'Availability' },
        { value: 'documents', label: 'Documents' },
        { value: 'reviews', label: 'Reviews', count: profile?.recent_reviews.length },
      ]}>

      {tab === 'overview' && <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Still needed to publish" value={missing.length} note={missing.length ? 'See the checklist below' : 'Nothing missing'} onClick={() => setTab('profile')} />
          <Metric label="New enquiries" value={d.enquiry_counts.pending} onClick={() => setTab('enquiries')} />
          <Metric label="Students you teach" value={d.enquiry_counts.accepted} onClick={() => setTab('enquiries')} />
          <Metric label="Average rating" value={avg !== null ? avg.toFixed(1) : '—'} note={profile ? `${profile.review_count} public reviews` : 'Shown once your profile is published'} onClick={() => setTab('reviews')} />
        </div>
        <div className="grid gap-8 lg:grid-cols-2">
          <Panel title="Before your profile can be published" sub="This list shows The documents needed for verifying and publishing your profile.">
            <div className="rounded-xl border border-line bg-white p-5">
              {missing.length ? (
                <ul className="divide-y divide-line">
                  {missing.map((m) => {
                    const target = tabForMissing(m)
                    const type = verificationOf(m)
                    const pending = type !== null && d.verifications.some((v) => v.verification_type === type && v.status === 'pending')
                    return (
                      <li key={m} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                        <span className="flex min-w-0 items-center gap-2.5"><Circle className="size-4 shrink-0 text-amber-ink" /><span className="wrap-safe font-semibold text-forest-deep">{statusLabel(m)}</span></span>
                        {pending ? <StatusPill status="pending" /> : target ? <Button size="sm" variant="ghost" onClick={() => setTab(target)}>Fix</Button> : <StatusPill status="pending" />}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="flex items-center gap-2 text-sm"><Check className="size-4 text-forest" />
                  {d.profile_status === 'published' ? 'Your profile is live.' : d.profile_status === 'pending_review' ? 'Nothing is missing. Your profile is waiting for admin review.' : 'Nothing is missing. You can submit your profile for review.'}
                </p>
              )}
            </div>
          </Panel>
          <Panel title="Needs your attention">
            {attention.length ? <ul className="stagger grid gap-3">{attention.map((x) => row(x))}</ul>
              : <EmptyState icon={<Inbox className="size-6" />} title="You’re all caught up">New enquiries and lessons to confirm appear here.</EmptyState>}
          </Panel>
        </div>
      </>}

      {tab === 'enquiries' && (
        <Panel title="Enquiry inbox" action={<select aria-label="Filter enquiries" className="input w-auto py-1.5 text-sm" value={filter} onChange={(ev) => setFilter(ev.target.value as 'active' | 'all')}><option value="active">Active</option><option value="all">All</option></select>}>
          {shown.length ? <ul key={filter} className="stagger grid gap-3">{shown.map(row)}</ul>
            : <EmptyState icon={<Inbox className="size-6" />} title="No enquiries here">{d.profile_status === 'published' ? 'Enquiries from parents will appear here.' : 'Parents can enquire once your profile is published.'}</EmptyState>}
          {inbox.hasMore && (
            <div className="mt-4 text-center">
              <Button size="sm" variant="secondary" loading={inbox.loadingMore} onClick={inbox.loadMore}>Show older enquiries</Button>
              {inbox.moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{inbox.moreError}</p>}
            </div>
          )}
        </Panel>
      )}

      {tab === 'profile' && <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="About you"><ProfileForm key={e.tutor_id} edit={e} L={L} run={run} /></Panel>
        <Panel title="What you teach" sub="Changing boards, classes or subjects sends a published profile back to review.">
          <div className="space-y-4" key={e.tutor_id}>
            <OfferingsEditor edit={e} L={L} run={run} />
            {e.offers_home_tuition && (
              <LinkEditor legend="Service areas" options={L.localities.map((l) => ({ value: l.locality_id, label: l.locality_name }))} current={e.service_area_locality_ids}
                onSave={async (ids) => (await run((a) => a.tutor.setServiceAreas(ids), 'Saved.')).ok} />
            )}
            <LinkEditor legend="Teaching languages" options={L.languages.map((l) => ({ value: l.language_id, label: l.language_name }))} current={e.language_ids}
              onSave={async (ids) => (await run((a) => a.tutor.setLanguages(ids), 'Saved.')).ok} />
          </div>
        </Panel>
      </div>}

      {tab === 'fees' && <Panel title="Fee options" sub="Set a price for each subject and teaching mode."><FeeManager key={e.tutor_id} edit={e} L={L} run={run} /></Panel>}
      {tab === 'availability' && <Panel title="Weekly availability" sub="Parents see these slots on your profile."><AvailabilityManager edit={e} run={run} /></Panel>}
      {tab === 'documents' && <Panel title="Verification documents" sub="Both must be approved before your profile can be published. Decided records can’t be changed; upload a new one if rejected."><Documents key={e.tutor_id} dash={d} run={run} /></Panel>}

      {tab === 'reviews' && <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Reviews from parents" sub="Public reviews only. Reviews hidden by an admin are not listed here.">
          {!isPublished ? <EmptyState icon={<Star className="size-6" />} title="Reviews appear once you are published">Parents can review after you both confirm a lesson.</EmptyState>
            : pub.status === 'error' ? <LoadError title="We couldn’t load your reviews" message={pub.error} onRetry={pub.refetch} />
            : !profile ? <LoadingBlock rows={2} />
            : profile.recent_reviews.length ? (
              <ul className="stagger grid gap-3">
                {profile.recent_reviews.map((r) => (
                  <li key={r.review_id} className="card p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2"><Stars value={r.rating} /><span className="text-xs">{formatDate(r.created_at)}</span></div>
                    {r.review_text && <p className="wrap-safe mt-2">“{r.review_text}”</p>}
                  </li>
                ))}
              </ul>
            ) : <EmptyState icon={<Star className="size-6" />} title="No reviews yet">Parents can review after you both confirm a lesson.</EmptyState>}
          {profile && profile.review_count > profile.recent_reviews.length && <p className="mt-3 text-xs">Showing the latest {profile.recent_reviews.length} of {profile.review_count} reviews.</p>}
        </Panel>
        <Panel title="Latest moderation decision">
          {d.latest_moderation ? (
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-forest-deep"><StatusPill status={d.latest_moderation.decision} />{formatDate(d.latest_moderation.created_at)}</p>
              {d.latest_moderation.reason && <p className="wrap-safe mt-2 text-sm">{d.latest_moderation.reason}</p>}
            </div>
          ) : <p className="text-sm">No decisions yet.</p>}
          <button onClick={() => setPreview(true)} className="mt-4 inline-block text-sm font-bold text-forest underline">See your profile as parents do</button>
        </Panel>
      </div>}

      <TutorPreview open={preview} onClose={() => setPreview(false)} name={name} edit={e} L={L} />
      {openId != null && <EnquiryThreadDrawer enquiryId={openId} onClose={() => setOpenId(null)} onChanged={() => { inbox.refetch(); dash.refetch() }} />}
    </DashboardShell>
    </UnsavedProvider>
  )
}
