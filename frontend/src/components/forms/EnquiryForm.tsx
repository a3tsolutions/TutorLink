import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, MessageSquare, Plus, UserRound } from 'lucide-react'
import { apiIsLive, PAGE_SIZE_MAX, type Id } from '../../api'
import { useAuth } from '../../auth/AuthProvider'
import { useApi } from '../../data/ApiProvider'
import { isActiveEnquiry } from '../../data/enquiryRules'
import type { TutorModel } from '../../data/tutorModel'
import { useAction } from '../../data/useAction'
import { useApiQuery } from '../../data/useApiQuery'
import { useViewer } from '../../data/useViewer'
import { Button } from '../ui/Button'
import { ChipGroup, TextArea } from '../ui/Field'
import { LoadError, LoadingBlock } from '../ui/QueryState'
import { DemoNote } from '../ui/misc'
import { StudentForm } from './StudentForm'

/**
 * Sends an enquiry through api.enquiries.create (fn_enquiry_guard, one open enquiry per tutor, subjects the tutor teaches).
 * Parents only. In API mode a visitor who is not signed in as a parent is pointed to login instead of being shown a form.
 */
export function EnquiryForm({ tutor, onOpenEnquiry }: { tutor: TutorModel; onOpenEnquiry: (id: Id) => void }) {
  const api = useApi()
  const act = useAction()
  const { user: authUser } = useAuth()
  const viewer = useViewer()
  const isParent = apiIsLive ? authUser?.role === 'parent' : true
  const students = useApiQuery((a) => a.parent.students(), [], { enabled: isParent })
  // The parent's own enquiries (latest 100) tell us whether one with this tutor is already open.
  const inbox = useApiQuery((a) => a.enquiries.inbox({ limit: PAGE_SIZE_MAX }), [], { enabled: isParent })
  const [chosenStudent, setChosenStudent] = useState<Id | null>(null)
  const [addingOverride, setAddingOverride] = useState<boolean | null>(null)
  const [chosenSubjects, setChosenSubjects] = useState<Id[] | null>(null)
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<{ student?: string; subjects?: string; message?: string }>({})
  const [busy, setBusy] = useState(false)
  const [sentId, setSentId] = useState<Id | null>(null)

  if (!isParent) {
    return authUser
      ? <p className="text-sm">Enquiries are sent from parent accounts. You are signed in as {authUser.role === 'tutor' ? 'a tutor' : 'an admin'}.</p>
      : <p className="text-sm"><Link to="/login" className="font-bold text-forest underline">Log in</Link> or <Link to="/register" className="font-bold text-forest underline">create a parent account</Link> to send an enquiry.</p>
  }
  if (!apiIsLive && students.status === 'error') return <p className="text-sm">Choose a parent account from the Demo menu to send enquiries.</p>
  if (students.status === 'error' || inbox.status === 'error') {
    return <LoadError title="We couldn’t load your details" message={students.error ?? inbox.error} onRetry={() => { students.refetch(); inbox.refetch() }} />
  }
  if (!students.data || !inbox.data) return <LoadingBlock rows={2} />

  const list = students.data
  const studentId = chosenStudent ?? list[0]?.student_id ?? null
  const adding = addingOverride ?? list.length === 0
  const taughtIds = new Set(tutor.subjects.map((s) => s.subject_id))
  const needed = (sid: Id | null) => (list.find((s) => s.student_id === sid)?.required_subject_ids ?? []).filter((id) => taughtIds.has(id))
  const subjects = chosenSubjects ?? needed(studentId)
  const open = inbox.data.find((e) => e.tutor_id === tutor.tutor_id && isActiveEnquiry(e.status))
  const first = tutor.full_name.split(' ')[0]

  if (sentId) {
    return (
      <div className="rise text-center" role="status">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-sage"><CheckCircle2 className="pop size-8 text-forest" aria-hidden /></span>
        <h3 className="mt-3 text-lg font-bold">Enquiry sent</h3>
        <p className="mt-1 text-sm">{first} can now accept, decline or message you.{!apiIsLive && ' This is demo data stored in your browser only.'}</p>
        <Button className="mt-5 w-full" onClick={() => onOpenEnquiry(sentId)}><MessageSquare className="size-4" />Open conversation</Button>
      </div>
    )
  }
  if (open) {
    return (
      <div className="space-y-3 text-sm">
        <p>You already have an <strong>{open.status.toLowerCase()}</strong> enquiry with {first}. One open enquiry per tutor keeps conversations in one place.</p>
        <Button className="w-full" variant="secondary" onClick={() => onOpenEnquiry(open.enquiry_id)}><MessageSquare className="size-4" />View conversation</Button>
      </div>
    )
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const err: typeof errors = {}
    // While the add-student form is open no existing student shows as selected, so never send for the hidden default one.
    if (!studentId || adding) err.student = adding && list.length > 0 ? 'Finish adding the student, or choose one of your students above.' : 'Choose or add a student.'
    if (!subjects.length) err.subjects = 'Choose at least one subject.'
    if (message.trim().length < 20) err.message = 'Add a little detail (at least 20 characters) so the tutor can prepare.'
    setErrors(err)
    if (Object.keys(err).length || !studentId) return
    setBusy(true)
    const r = await act(async () => (await api.enquiries.create({ tutor_id: tutor.tutor_id, student_id: studentId, subject_ids: subjects, message: message.trim() })).enquiry_id, 'Enquiry sent.')
    setBusy(false)
    if (r.ok) { inbox.refetch(); setSentId(r.value) }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
      <fieldset>
        <legend className="label">For which student? <span className="text-danger" aria-hidden>*</span></legend>
        <div className="grid gap-2">
          {list.map((s) => (
            <label key={s.student_id} className={`press flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber ${studentId === s.student_id && !adding ? 'border-forest bg-sage/40' : 'border-line bg-white hover:border-forest/40'}`}>
              <input type="radio" name="student" className="sr-only" checked={studentId === s.student_id && !adding} onChange={() => { setChosenStudent(s.student_id); setAddingOverride(false); setChosenSubjects(null) }} />
              <UserRound className="size-4 shrink-0 text-forest" aria-hidden />
              <span className="wrap-safe"><strong className="text-forest-deep">{s.student_name ?? 'Student'}</strong> · {s.board_name}, {s.grade_name}</span>
            </label>
          ))}
          {!adding && <button type="button" onClick={() => setAddingOverride(true)} className="press inline-flex items-center gap-1.5 self-start rounded-lg px-2 py-1.5 text-sm font-bold text-forest hover:bg-sage/50"><Plus className="size-4" />Add another student</button>}
        </div>
        {errors.student && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{errors.student}</p>}
      </fieldset>
      {adding && (
        <div className="rise rounded-xl border border-line bg-ivory p-4">
          <StudentForm compact onDone={(id) => { setChosenStudent(id); setAddingOverride(false); setChosenSubjects(null); students.refetch() }} />
        </div>
      )}
      <ChipGroup legend="Subjects" required options={tutor.subjects.map((s) => ({ value: s.subject_id, label: s.subject_name }))} value={subjects} onChange={setChosenSubjects} error={errors.subjects} />
      <TextArea label="Message" required value={message} onChange={(e) => setMessage(e.target.value)} error={errors.message} placeholder="Topics that need help, upcoming exams, preferred days and times…" />
      <Button type="submit" className="w-full" loading={busy}>Send enquiry</Button>
      {!apiIsLive && <DemoNote>Sending as {viewer.user?.full_name ?? 'the sample parent'} (sample parent). Stored in this browser only.</DemoNote>}
    </form>
  )
}
