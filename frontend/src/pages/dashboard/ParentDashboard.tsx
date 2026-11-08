import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Heart, Inbox, Pencil, Plus, Search, Star, Trash2, UserRound } from 'lucide-react'
import { PAGE_SIZE_MAX, type ContactMethod, type Id, type InboxRow, type StudentRow } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { attentionOf, isActiveEnquiry } from '../../data/enquiryRules'
import { lowestFee } from '../../data/tutorModel'
import { useAction } from '../../data/useAction'
import { useApiQuery } from '../../data/useApiQuery'
import { usePagedQuery } from '../../data/usePagedQuery'
import { useTutorProfiles } from '../../data/useTutorProfiles'
import { useViewer } from '../../data/useViewer'
import { useClientState } from '../../state/ClientState'
import { ActionRow, DashboardShell, Metric, Panel, useTab } from '../../components/dashboard/DashboardShell'
import { EnquiryThreadDrawer } from '../../components/enquiry/EnquiryThreadDrawer'
import { StudentForm } from '../../components/forms/StudentForm'
import { SaveButton } from '../../components/tutor/TutorCard'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { LoadError, LoadingBlock } from '../../components/ui/QueryState'
import { Avatar, EmptyState, Stars, StatusPill } from '../../components/ui/misc'
import { feeText, formatDate, timeAgo } from '../../lib/format'

type Tab = 'overview' | 'enquiries' | 'students' | 'saved' | 'reviews'

export default function ParentDashboard() {
  const api = useApi()
  const act = useAction()
  const viewer = useViewer()
  const { saved, compare, toggleCompare } = useClientState()
  const [tab, setTab] = useTab<Tab>('overview', ['overview', 'enquiries', 'students', 'saved', 'reviews'])
  const [openId, setOpenId] = useState<Id | null>(null)
  const [editing, setEditing] = useState<StudentRow | 'new' | null>(null)
  const [past, setPast] = useState(false)
  const [contact, setContact] = useState<ContactMethod | '' | null>(null)
  // Removing a student is permanent, so it asks first; `removeBusy` also stops a second click sending a second delete.
  const [removing, setRemoving] = useState<StudentRow | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [contactBusy, setContactBusy] = useState(false)

  const students = useApiQuery((a) => a.parent.students(), [])
  // Enquiries load PAGE_SIZE_MAX at a time; "Show older enquiries" fetches the next page. Lists and counts cover what is loaded.
  const inbox = usePagedQuery((a, offset, limit) => a.enquiries.inbox({ limit, offset }), [], { pageSize: PAGE_SIZE_MAX, idOf: (r) => r.enquiry_id })
  // Saved tutors and written reviews load only when their tab is opened.
  const savedTutors = useTutorProfiles(saved, tab === 'saved')
  const reviews = useApiQuery((a) => a.parent.myReviews(), [], { enabled: tab === 'reviews' })

  const user = viewer.user
  if (!user) {
    return (
      <div className="container-page py-16">
        {viewer.loading
          ? <LoadingBlock rows={3} />
          : <EmptyState icon={<UserRound className="size-6" />} title="No parent selected">Choose a sample parent from the Demo menu.</EmptyState>}
      </div>
    )
  }
  if (students.status === 'error' || inbox.status === 'error') {
    return (
      <div className="container-page py-16">
        <LoadError title="We couldn’t load your dashboard" message={students.error ?? inbox.error} onRetry={() => { students.refetch(); inbox.refetch() }} />
      </div>
    )
  }
  if (!students.data || !inbox.data) return <div className="container-page py-16"><LoadingBlock rows={4} /></div>

  const studentList = students.data
  const enquiries = [...inbox.data].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const activeEnq = enquiries.filter((e) => isActiveEnquiry(e.status))
  const pastEnq = enquiries.filter((e) => !isActiveEnquiry(e.status))
  const attention = enquiries.filter((e) => attentionOf(e).length)
  const contactKnown = user.preferred_contact_method !== undefined
  const contactValue = contact ?? user.preferred_contact_method ?? ''

  const enquiryRow = (e: InboxRow) => (
    <ActionRow key={e.enquiry_id} onClick={() => setOpenId(e.enquiry_id)}
      title={<span className="flex flex-wrap items-center gap-2">{e.tutor_name} <StatusPill status={e.status} /></span>}
      meta={`For ${e.student_name ?? 'Student'} · ${e.subjects.join(', ')} · updated ${timeAgo(e.updated_at)}`}
      badges={attentionOf(e)} right={<Avatar name={e.tutor_name} size={36} />} />
  )

  const removeStudent = async () => {
    if (!removing || removeBusy) return
    setRemoveBusy(true)
    const r = await act(() => api.parent.deleteStudent(removing.student_id), 'Student removed.')
    setRemoveBusy(false)
    if (r.ok) { setRemoving(null); students.refetch() }
  }
  const changeContact = async (value: string) => {
    if (contactBusy) return
    const method = (value || null) as ContactMethod | null
    setContactBusy(true)
    const r = await act(() => api.parent.setContactMethod(method), 'Contact preference saved.')
    setContactBusy(false)
    if (r.ok) setContact(method ?? '')
  }

  return (
    <DashboardShell title={`Welcome, ${user.full_name.split(' ')[0]}`} tab={tab} onTab={setTab}
      subtitle={<span className="flex flex-wrap items-center gap-2 text-sm">Parent account <StatusPill status={user.account_status} /></span>}
      aside={
        <label className="flex items-center gap-2 text-sm font-semibold">Contact me by
          <select className="input w-auto py-1.5 text-sm" disabled={contactBusy} value={contactValue} onChange={(e) => void changeContact(e.target.value)}>
            <option value="">{contactKnown ? 'No preference' : 'Choose…'}</option><option value="email">Email</option><option value="phone">Phone</option>
          </select>
        </label>
      }
      tabs={[
        { value: 'overview', label: 'Overview' },
        { value: 'enquiries', label: 'Enquiries', count: activeEnq.length },
        { value: 'students', label: 'Students', count: studentList.length },
        { value: 'saved', label: 'Saved', count: saved.length },
        { value: 'reviews', label: 'My reviews', count: reviews.data?.length },
      ]}>

      {tab === 'overview' && <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Open enquiries" value={activeEnq.length} onClick={() => setTab('enquiries')} />
          <Metric label="Tutors teaching" value={enquiries.filter((e) => e.status === 'Accepted').length} onClick={() => setTab('enquiries')} />
          <Metric label="Students" value={studentList.length} onClick={() => setTab('students')} />
          <Metric label="Saved tutors" value={saved.length} onClick={() => setTab('saved')} />
        </div>
        <Panel title="Needs your attention" sub="Replies, lessons to confirm and reviews you can write.">
          {attention.length ? <ul className="stagger grid gap-3">{attention.map((e) => enquiryRow(e))}</ul>
            : <EmptyState icon={<Inbox className="size-6" />} title="You’re all caught up">Nothing is waiting on you right now.</EmptyState>}
        </Panel>
        <Panel title="Find tutors for your children">
          <ul className="grid gap-3 md:grid-cols-2">
            {studentList.map((s) => (
              <li key={s.student_id}>
                <Link to={`/tutors?mode=online&board_id=${s.board_id}&grade_id=${s.grade_id}${s.required_subject_ids[0] ? `&subject_id=${s.required_subject_ids[0]}` : ''}`} className="card-hover flex items-center gap-3 rounded-xl border border-line bg-white p-4">
                  <Search className="size-5 shrink-0 text-forest" aria-hidden />
                  <span className="min-w-0"><span className="block font-bold text-forest-deep">{s.student_name ?? 'Student'}</span><span className="wrap-safe text-sm">{s.board_name}, {s.grade_name} · {s.required_subjects.join(', ') || 'any subject'}</span></span>
                </Link>
              </li>
            ))}
            <li><Link to="/match" className="card-hover flex h-full items-center gap-3 rounded-xl border border-dashed border-sage-dim p-4 font-bold text-forest"><Plus className="size-5" />Build a new requirement</Link></li>
          </ul>
        </Panel>
      </>}

      {tab === 'enquiries' && (
        <Panel title={past ? 'Past enquiries' : 'Active enquiries'} action={<Button size="sm" variant="ghost" onClick={() => setPast(!past)}>{past ? `Show active (${activeEnq.length})` : `Show past (${pastEnq.length})`}</Button>}>
          {(past ? pastEnq : activeEnq).length
            ? <ul key={String(past)} className="stagger grid gap-3">{(past ? pastEnq : activeEnq).map(enquiryRow)}</ul>
            : <EmptyState icon={<Inbox className="size-6" />} title={past ? 'No past enquiries' : 'No active enquiries'} action={<ButtonLink to="/tutors">Find a tutor</ButtonLink>}>Enquiries you send to tutors appear here with their replies.</EmptyState>}
          {inbox.hasMore && (
            <div className="mt-4 text-center">
              <Button size="sm" variant="secondary" loading={inbox.loadingMore} onClick={inbox.loadMore}>Show older enquiries</Button>
              {inbox.moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{inbox.moreError}</p>}
            </div>
          )}
        </Panel>
      )}

      {tab === 'students' && (
        <Panel title="Students" sub="Each enquiry is sent for one of your students." action={<Button size="sm" onClick={() => setEditing('new')}><Plus className="size-4" />Add student</Button>}>
          {studentList.length ? (
            <ul className="stagger grid gap-3 md:grid-cols-2">
              {studentList.map((s) => (
                <li key={s.student_id} className="card p-5">
                  <div className="flex items-start gap-3">
                    <Avatar name={s.student_name ?? 'Student'} size={44} />
                    <div className="min-w-0 flex-1">
                      <p className="wrap-safe font-bold text-forest-deep">{s.student_name ?? 'Unnamed student'}</p>
                      <p className="text-sm">{s.board_name} · {s.grade_name}</p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button onClick={() => setEditing(s)} className="press rounded-lg p-2 text-forest hover:bg-sage/50" aria-label={`Edit ${s.student_name ?? 'student'}`}><Pencil className="size-4" /></button>
                      <button onClick={() => setRemoving(s)} className="press rounded-lg p-2 text-danger hover:bg-danger/10" aria-label={`Remove ${s.student_name ?? 'student'}`}><Trash2 className="size-4" /></button>
                    </div>
                  </div>
                  <ul className="mt-3 flex flex-wrap gap-1.5">{s.required_subjects.map((name, i) => <li key={s.required_subject_ids[i] ?? name} className="chip">{name}</li>)}</ul>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={<UserRound className="size-6" />} title="No students yet" action={<Button onClick={() => setEditing('new')}>Add student</Button>}>Add your child’s board, class and subjects to send enquiries and see match scores.</EmptyState>}
        </Panel>
      )}

      {tab === 'saved' && (
        <Panel title="Saved tutors">
          {saved.length === 0 ? (
            <EmptyState icon={<Heart className="size-6" />} title="Your shortlist is empty" action={<ButtonLink to="/tutors">Browse tutors</ButtonLink>}>Tap the heart on any tutor to save them here.</EmptyState>
          ) : savedTutors.status === 'error' ? (
            <LoadError title="We couldn’t load your saved tutors" message={savedTutors.error} onRetry={savedTutors.refetch} />
          ) : !savedTutors.tutors ? <LoadingBlock rows={2} />
          : savedTutors.tutors.length ? (
            <ul className="stagger grid gap-3 md:grid-cols-2">
              {savedTutors.tutors.map((t) => {
                const fee = lowestFee(t)
                return (
                  <li key={t.tutor_id} className="card card-hover flex flex-wrap items-center gap-3 p-4">
                    <Avatar name={t.full_name} size={44} src={t.photo_url} />
                    <div className="min-w-0 flex-1">
                      <Link to={`/tutors/${t.tutor_id}`} className="wrap-safe font-bold text-forest-deep hover:underline">{t.full_name}</Link>
                      <p className="wrap-safe text-sm">{t.subjects.slice(0, 2).map((s) => s.subject_name).join(', ')}{fee && ` · ${feeText(fee)}`}</p>
                    </div>
                    <label className="flex items-center gap-1 text-xs font-semibold text-forest"><input type="checkbox" className="accent-forest" checked={compare.includes(t.tutor_id)} onChange={() => toggleCompare(t.tutor_id)} />Compare</label>
                    <SaveButton id={t.tutor_id} name={t.full_name} />
                  </li>
                )
              })}
            </ul>
          ) : <EmptyState icon={<Heart className="size-6" />} title="Your saved tutors aren’t available" action={<ButtonLink to="/tutors">Browse tutors</ButtonLink>}>They may have been unpublished. You can save others from the tutor list.</EmptyState>}
          {savedTutors.unavailable > 0 && <p className="mt-3 text-xs">{savedTutors.unavailable} saved {savedTutors.unavailable === 1 ? 'tutor is' : 'tutors are'} no longer public and not shown.</p>}
          <p className="mt-3 text-xs">Saved tutors are kept in this browser. They are not part of the database schema yet.</p>
        </Panel>
      )}

      {tab === 'reviews' && (
        <Panel title="My reviews" sub="You can review a lesson once you and the tutor have both confirmed it.">
          {reviews.status === 'error' ? (
            <LoadError title="We couldn’t load your reviews" onRetry={reviews.refetch}
              message={reviews.errorKind === 'not_found' ? 'Listing your reviews needs a backend endpoint (GET /me/reviews) that is not available yet.' : reviews.error} />
          ) : !reviews.data ? <LoadingBlock rows={2} />
          : reviews.data.length ? (
            <ul className="stagger grid gap-3">
              {reviews.data.map((r) => (
                <li key={r.review_id} className="card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link to={`/tutors/${r.tutor_id}`} className="font-bold text-forest-deep hover:underline">{r.tutor_name}</Link>
                    <span className="flex items-center gap-2"><Stars value={r.rating} /><StatusPill status={r.moderation_status} /></span>
                  </div>
                  {r.review_text && <p className="wrap-safe mt-2">“{r.review_text}”</p>}
                  <p className="mt-2 text-xs">{formatDate(r.created_at)}{r.moderation_status === 'hidden' && ' · hidden by an admin, so it is not shown publicly'}</p>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={<Star className="size-6" />} title="No reviews yet">Open an enquiry with a confirmed lesson to write one.</EmptyState>}
        </Panel>
      )}

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add a student' : 'Edit student'}>
        {editing !== null && <StudentForm student={editing === 'new' ? undefined : editing} onDone={() => { setEditing(null); students.refetch() }} />}
      </Dialog>
      <Dialog open={removing !== null} onClose={() => { if (!removeBusy) setRemoving(null) }} title="Remove this student?">
        {removing && (
          <div className="space-y-4 text-sm">
            <p>Remove <strong className="wrap-safe">{removing.student_name ?? 'this student'}</strong> ({removing.board_name}, {removing.grade_name}) from your account? This cannot be undone.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" loading={removeBusy} onClick={() => void removeStudent()}>Remove student</Button>
              <Button variant="ghost" disabled={removeBusy} onClick={() => setRemoving(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </Dialog>
      {openId != null && <EnquiryThreadDrawer enquiryId={openId} onClose={() => setOpenId(null)} onChanged={inbox.refetch} />}
    </DashboardShell>
  )
}
