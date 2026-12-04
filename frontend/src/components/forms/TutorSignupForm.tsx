import { useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Check, CheckCircle2, Circle } from 'lucide-react'
import { apiIsLive, isApiError, userMessage, type FeeUnit, type Id, type OfferingChange, type TeachingMode } from '../../api'
import { useAuth } from '../../auth/AuthProvider'
import { useApi } from '../../data/ApiProvider'
import { DAYS } from '../../data/discovery'
import { useApiQuery } from '../../data/useApiQuery'
import { useReferenceData } from '../../data/useReferenceData'
import { MODES, MODE_LABEL } from '../../db/rules'
import { ModeIcon } from '../ui/Mode'
import { Button, ButtonLink } from '../ui/Button'
import { ChipGroup, SelectField, TextArea, TextField } from '../ui/Field'
import { DemoNote, EmptyState } from '../ui/misc'
import { LoadError, LoadingBlock } from '../ui/QueryState'

const empty = {
  full_name: '', email: '', phone: '', password: '', password2: '',
  qualifications_summary: '', experience_years: '', bio: '',
  home: true, tutor_home: false, online: false, tutorHomeLocality: '' as Id | '', boards: [] as Id[],
  schFrom: '' as Id | '', schTo: '' as Id | '', schSubjects: [] as Id[], jcFrom: '' as Id | '', jcTo: '' as Id | '', jcSubjects: [] as Id[],
  areas: [] as Id[], languages: [] as Id[],
  feeSubject: '' as Id | '', feeMode: 'home' as TeachingMode, feeAmount: '', feeUnit: 'monthly' as FeeUnit,
  days: [] as number[], start: '17:00', end: '19:00',
}
type V = typeof empty
type Errors = Partial<Record<keyof V | 'mode' | 'offerings', string>>
interface Step { key: string; label: string; run: () => Promise<unknown> }

/** One add_tutor_offerings call per education level and board. 'to' defaults to 'from'. */
function offeringChanges(v: V): OfferingChange[] {
  const blocks = [
    { from: v.schFrom, to: v.schTo, subjects: v.schSubjects },
    { from: v.jcFrom, to: v.jcTo, subjects: v.jcSubjects },
  ].filter((b) => b.from && b.subjects.length)
  return v.boards.flatMap((board_id) => blocks.map((b) => ({ board_id, from_grade_id: b.from, to_grade_id: b.to || b.from, subject_ids: b.subjects })))
}
const allSubjects = (v: V) => [...new Set([...v.schSubjects, ...v.jcSubjects])]
const failureText = (e: unknown) => (isApiError(e) ? userMessage(e) : e instanceof Error ? e.message : userMessage(e))

function validate(v: V, o: { account: boolean; password: boolean; order: (id: string) => number }): Errors {
  const e: Errors = {}
  if (o.account) {
    if (v.full_name.trim().length < 3) e.full_name = 'Enter your full name.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) e.email = 'Enter a valid email, for example name@example.com.'
    if (v.phone && !/^(\+91[\s-]?)?[6-9]\d{9}$/.test(v.phone.replace(/\s/g, ''))) e.phone = 'Enter a 10-digit Indian mobile number, or leave it empty.'
    if (o.password) {
      if (v.password.length < 8 || !/\d/.test(v.password) || !/[a-zA-Z]/.test(v.password)) e.password = 'Use at least 8 characters with letters and a number.'
      if (v.password2 !== v.password) e.password2 = 'Passwords do not match.'
    }
  }
  if (!v.qualifications_summary.trim()) e.qualifications_summary = 'List your highest qualification.'
  const exp = Number(v.experience_years)
  if (v.experience_years === '' || exp < 0 || exp > 60) e.experience_years = 'Enter years of experience (0–60, decimals allowed).'
  if (v.bio.trim().length < 50) e.bio = `Write at least 50 characters (${v.bio.trim().length} so far).`
  if (!MODES.some((m) => v[m])) e.mode = 'Choose at least one way of teaching.'
  if (v.tutor_home && !v.tutorHomeLocality) e.tutorHomeLocality = 'Choose the locality of your home.'
  if (!v.boards.length) e.boards = 'Choose at least one board.'
  for (const [from, to, subs, fk, sk] of [[v.schFrom, v.schTo, v.schSubjects, 'schFrom', 'schSubjects'], [v.jcFrom, v.jcTo, v.jcSubjects, 'jcFrom', 'jcSubjects']] as const) {
    if (!from && !to && !subs.length) continue
    if (!from) e[fk] = 'Choose the first class.'
    else if (to && o.order(to) < o.order(from)) e[fk] = '“From” class must not be higher than “to” class.'
    if (!subs.length) e[sk] = 'Choose at least one subject for these classes.'
  }
  if (!offeringChanges(v).length) e.offerings = 'Add the classes and subjects you teach: school (Standards 1–10), junior college (11–12) or both.'
  if (v.home && !v.areas.length) e.areas = 'Home tuition needs at least one area you travel to.'
  if (!v.languages.length) e.languages = 'Choose at least one teaching language.'
  if (!v.feeSubject || !allSubjects(v).includes(v.feeSubject)) e.feeSubject = 'Choose one of your subjects.'
  if (!(Number(v.feeAmount) > 0)) e.feeAmount = 'Enter an amount above ₹0.'
  if (!v[v.feeMode]) e.feeMode = 'Pick a way of teaching you offer.'
  if (!v.days.length) e.days = 'Choose at least one day.'
  if (!(v.end > v.start)) e.end = 'End time must be after start time.'
  return e
}

/**
 * Tutor sign-up as a sequence of separate API calls, because they are separate operations:
 *   1 account (api.auth.signUp; skipped when already signed in as a tutor)  2 profile  3 offerings  4 languages and areas  5 fee  6 availability  7 submit (optional).
 * A failed step stops the sequence. Nothing is reported as finished until every step has succeeded; what the person typed stays in the form,
 * finished steps are remembered and not repeated, and "Try again" continues from the failed step.
 * Steps already saved are not changed by later edits to the form: those changes are made from the dashboard.
 */
export function TutorSignupForm() {
  const api = useApi()
  const auth = useAuth()
  const ref = useReferenceData()
  const L = ref.lookups
  const signedInTutor = apiIsLive && auth.user?.role === 'tutor'
  const wrongRole = apiIsLive && !!auth.user && auth.user.role !== 'tutor'
  const existing = useApiQuery((a) => a.tutor.profileForEdit(), [], { enabled: signedInTutor })
  const [v, setV] = useState<V>(empty)
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const [plan, setPlan] = useState<{ key: string; label: string }[]>([])
  const [doneKeys, setDoneKeys] = useState<string[]>([])
  const [failure, setFailure] = useState<{ key: string; label: string; message: string } | null>(null)
  const [lastSubmit, setLastSubmit] = useState(true)
  const [finished, setFinished] = useState<null | 'draft' | 'submitted'>(null)
  const doneRef = useRef(new Set<string>())
  const set = <K extends keyof V>(k: K, val: V[K]) => setV((p) => ({ ...p, [k]: val }))
  const txt = (k: keyof V) => (e: { target: { value: string } }) => set(k, e.target.value as never)
  const accountDone = doneKeys.includes('account')
  const started = plan.length > 0

  if (!L) {
    return ref.status === 'error' ? <LoadError title="We couldn’t load the options" message={ref.error} onRetry={ref.refetch} /> : <LoadingBlock rows={3} />
  }
  if (apiIsLive && !started) {
    if (auth.status === 'loading') return <LoadingBlock rows={2} />
    if (auth.status === 'error') return <LoadError title="We couldn’t check your session" message={auth.error} onRetry={auth.retry} />
    if (wrongRole) return <EmptyState icon={<AlertTriangle className="size-6" />} title="You are signed in with a different account type">Log out first to create a tutor profile with a new tutor account.</EmptyState>
    if (signedInTutor) {
      if (existing.status === 'error' && existing.errorKind !== 'not_found') return <LoadError title="We couldn’t check your profile" message={existing.error} onRetry={existing.refetch} />
      if (existing.status === 'loading' && !existing.data) return <LoadingBlock rows={2} />
      if (existing.data && (existing.data.offering_rows.length || existing.data.fee_options.length)) {
        return <EmptyState icon={<CheckCircle2 className="size-6" />} title="Your tutor profile is already set up" action={<ButtonLink to="/dashboard/tutor">Open my tutor dashboard</ButtonLink>}>Manage what you teach, fees and availability from your dashboard.</EmptyState>
      }
    }
  }

  const order = (id: string) => L.grades.find((g) => g.grade_id === id)?.sort_order ?? 0

  const buildSteps = (submitForReview: boolean): Step[] => {
    const steps: Step[] = []
    if (!signedInTutor) {
      steps.push({
        key: 'account', label: 'Create your account',
        run: () => {
          const input = { full_name: v.full_name.trim(), email: v.email.trim(), phone: v.phone.trim() || undefined, password: v.password, role: 'tutor' as const }
          return apiIsLive
            ? auth.register(input).then(() => auth.login({ email: input.email, password: input.password }))
            : api.auth.signUp(input)
        },
      })
    }
    steps.push({
      key: 'profile', label: 'Save your profile',
      run: () => api.tutor.updateProfile({
        bio: v.bio.trim(), qualifications_summary: v.qualifications_summary.trim(), experience_years: Number(v.experience_years),
        offers_home_tuition: v.home, offers_online_tuition: v.online, offers_tutor_home_tuition: v.tutor_home,
        home_locality_id: v.tutor_home && v.tutorHomeLocality ? v.tutorHomeLocality : null,
      }),
    })
    const changes = offeringChanges(v)
    changes.forEach((c, i) => steps.push({ key: `offering:${i}`, label: changes.length > 1 ? `Add what you teach (${i + 1} of ${changes.length})` : 'Add what you teach', run: () => api.tutor.addOfferings(c) }))
    steps.push({ key: 'languages', label: 'Save teaching languages', run: () => api.tutor.setLanguages(v.languages) })
    if (v.home) steps.push({ key: 'areas', label: 'Save the areas you travel to', run: () => api.tutor.setServiceAreas(v.areas) })
    steps.push({ key: 'fee', label: 'Add your fee', run: () => api.tutor.addFeeOption({ subject_id: v.feeSubject, teaching_mode: v.feeMode, amount_inr: Number(v.feeAmount), fee_unit: v.feeUnit }) })
    for (const d of [...v.days].sort((a, b) => a - b)) {
      steps.push({ key: `slot:${d}`, label: `Add availability: ${DAYS[d - 1]}`, run: () => api.tutor.addSlot({ day_of_week: d, start_time: `${v.start}:00`, end_time: `${v.end}:00` }) })
    }
    if (submitForReview) {
      steps.push({
        key: 'submit', label: 'Submit for review',
        run: async () => {
          const r = await api.tutor.submitForReview()
          if (r.profile_status !== 'pending_review') throw new Error(`The profile was saved but could not be submitted for review (status: ${r.profile_status}).`)
        },
      })
    }
    return steps
  }

  const start = async (submitForReview: boolean) => {
    if (busy) return
    const err = validate(v, { account: !signedInTutor && !doneRef.current.has('account'), password: apiIsLive, order })
    setErrors(err)
    if (Object.keys(err).length) {
      setTimeout(() => document.querySelector('[aria-invalid="true"], fieldset [role="alert"]')?.closest('div, fieldset')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0)
      return
    }
    const steps = buildSteps(submitForReview)
    setLastSubmit(submitForReview)
    setPlan(steps.map(({ key, label }) => ({ key, label })))
    setFailure(null)
    setBusy(true)
    for (const s of steps) {
      if (doneRef.current.has(s.key)) continue
      setCurrent(s.key)
      try {
        await s.run()
        doneRef.current.add(s.key)
        setDoneKeys([...doneRef.current])
        // The account exists now and the account step is never repeated, so the password has no further use: drop it from memory.
        if (s.key === 'account') setV((p) => ({ ...p, password: '', password2: '' }))
      } catch (e) {
        setFailure({ key: s.key, label: s.label, message: failureText(e) })
        setCurrent(null)
        setBusy(false)
        return
      }
    }
    setCurrent(null)
    setBusy(false)
    setFinished(submitForReview ? 'submitted' : 'draft')
  }

  if (finished) {
    return (
      <div className="rise py-6 text-center" role="status">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-sage"><CheckCircle2 className="pop size-9 text-forest" /></span>
        <h3 className="mt-3 text-2xl font-bold">{finished === 'submitted' ? 'Profile submitted for review' : 'Draft profile saved'}</h3>
        <p className="mx-auto mt-2 max-w-md">{apiIsLive ? 'Your tutor profile is set up.' : 'Your demo tutor profile exists in this browser.'} Next, upload your identity and qualification documents from the dashboard. An admin then reviews everything before it is published.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <ButtonLink to="/dashboard/tutor">Open my tutor dashboard</ButtonLink>
          {!apiIsLive && <ButtonLink to="/admin" variant="secondary">See it in the admin queue</ButtonLink>}
        </div>
      </div>
    )
  }

  const gradesOf = (level: 'Schooling' | 'Junior College') => L.gradesForLevel(level)
  const subjectOpts = L.subjects.filter((s) => allSubjects(v).includes(s.subject_id)).map((s) => ({ value: s.subject_id, label: s.subject_name }))
  const lvlSubjects = (level: 'Schooling' | 'Junior College') => L.subjectsForLevel(level).map((s) => ({ value: s.subject_id, label: s.subject_name }))
  const gradeOpts = (level: 'Schooling' | 'Junior College') => gradesOf(level).map((g) => <option key={g.grade_id} value={g.grade_id}>{g.grade_name}</option>)

  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void start(true) }} noValidate className="space-y-8">
      <fieldset className="space-y-4">
        <legend className="mb-2 text-lg font-bold text-forest-deep">About you</legend>
        {signedInTutor ? (
          <p className="rounded-lg bg-ivory-dim px-3 py-2 text-sm">Signed in as <strong>{auth.user?.full_name}</strong>. Your account already exists, so only the profile steps below are needed.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Full name" required value={v.full_name} onChange={txt('full_name')} error={errors.full_name} autoComplete="name" disabled={accountDone} />
            <TextField label="Email" type="email" required value={v.email} onChange={txt('email')} error={errors.email} autoComplete="email" disabled={accountDone} />
            <TextField label="Mobile number" type="tel" value={v.phone} onChange={txt('phone')} error={errors.phone} hint="Optional" autoComplete="tel" disabled={accountDone} />
            {apiIsLive && !accountDone && <>
              <TextField label="Password" type="password" required value={v.password} onChange={txt('password')} error={errors.password} autoComplete="new-password" />
              <TextField label="Confirm password" type="password" required value={v.password2} onChange={txt('password2')} error={errors.password2} autoComplete="new-password" />
            </>}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Years of experience" type="number" step="0.5" min={0} required value={v.experience_years} onChange={txt('experience_years')} error={errors.experience_years} />
        </div>
        <TextField label="Qualifications summary" required value={v.qualifications_summary} onChange={txt('qualifications_summary')} error={errors.qualifications_summary} placeholder="e.g. M.Sc. Mathematics, B.Ed." />
        <TextArea label="Bio" required value={v.bio} onChange={txt('bio')} error={errors.bio} hint="What you teach, how you teach, and who you work best with." />
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-2 text-lg font-bold text-forest-deep">What you teach</legend>
        <div>
          <p className="label">How do you teach? <span className="text-danger">*</span></p>
          <div className="grid gap-2 sm:grid-cols-3">
            {MODES.map((k) => [k, MODE_LABEL[k]] as const).map(([k, label]) => (
              <label key={k} className={`press flex cursor-pointer items-center gap-3 rounded-xl border p-4 font-semibold transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber ${v[k] ? 'border-forest bg-sage/40 text-forest-deep' : 'border-line bg-white'}`}>
                <input type="checkbox" className="size-4 shrink-0 accent-forest" checked={v[k]} onChange={() => set(k, !v[k])} /><ModeIcon mode={k} className="size-5 shrink-0 text-forest" /><span className="min-w-0">{label}</span>
              </label>
            ))}
          </div>
          {errors.mode && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{errors.mode}</p>}
        </div>
        <ChipGroup legend="Boards" required options={L.boards.map((b) => ({ value: b.board_id, label: b.board_name }))} value={v.boards} onChange={(x) => set('boards', x)} error={errors.boards} />
        {errors.offerings && <p role="alert" className="text-xs font-semibold text-danger">{errors.offerings}</p>}
        <div className="space-y-3 rounded-xl border border-line p-4">
          <p className="font-bold text-forest-deep">School (Standards 1–10)</p>
          <div className="grid grid-cols-2 gap-4">
            <SelectField label="Classes from" value={v.schFrom} onChange={txt('schFrom')} error={errors.schFrom}><option value="">None</option>{gradeOpts('Schooling')}</SelectField>
            <SelectField label="Classes to" value={v.schTo} onChange={txt('schTo')}><option value="">Same as from</option>{gradeOpts('Schooling')}</SelectField>
          </div>
          <ChipGroup legend="Subjects for these classes" options={lvlSubjects('Schooling')} value={v.schSubjects} onChange={(x) => set('schSubjects', x)} error={errors.schSubjects} />
        </div>
        <div className="space-y-3 rounded-xl border border-line p-4">
          <p className="font-bold text-forest-deep">Junior college (Standards 11–12)</p>
          <div className="grid grid-cols-2 gap-4">
            <SelectField label="Classes from" value={v.jcFrom} onChange={txt('jcFrom')} error={errors.jcFrom}><option value="">None</option>{gradeOpts('Junior College')}</SelectField>
            <SelectField label="Classes to" value={v.jcTo} onChange={txt('jcTo')}><option value="">Same as from</option>{gradeOpts('Junior College')}</SelectField>
          </div>
          <ChipGroup legend="Subjects for these classes" options={lvlSubjects('Junior College')} value={v.jcSubjects} onChange={(x) => set('jcSubjects', x)} error={errors.jcSubjects} />
        </div>
        {v.tutor_home && (
          <div className="rise max-w-sm">
            <SelectField label="Locality of your home" required hint="Parents nearby see that you teach at your place." value={v.tutorHomeLocality} onChange={txt('tutorHomeLocality')} error={errors.tutorHomeLocality}>
              <option value="">Select</option>{L.localities.map((l) => <option key={l.locality_id} value={l.locality_id}>{l.locality_name}</option>)}
            </SelectField>
          </div>
        )}
        {v.home && <div className="rise"><ChipGroup legend="Areas you travel to" required options={L.localities.map((l) => ({ value: l.locality_id, label: l.locality_name }))} value={v.areas} onChange={(x) => set('areas', x)} error={errors.areas} /></div>}
        <ChipGroup legend="Teaching languages" required options={L.languages.map((l) => ({ value: l.language_id, label: l.language_name }))} value={v.languages} onChange={(x) => set('languages', x)} error={errors.languages} />
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-2 text-lg font-bold text-forest-deep">First fee option</legend>
        <p className="-mt-2 text-sm">You can add more fees per subject and mode later.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Subject" required value={v.feeSubject} onChange={txt('feeSubject')} error={errors.feeSubject}>
            <option value="">Select</option>{subjectOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </SelectField>
          <SelectField label="Mode" value={v.feeMode} onChange={txt('feeMode')} error={errors.feeMode}>{MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</SelectField>
          <TextField label="Amount (₹)" type="number" min={1} required value={v.feeAmount} onChange={txt('feeAmount')} error={errors.feeAmount} />
          <SelectField label="Per" value={v.feeUnit} onChange={txt('feeUnit')}><option value="monthly">Month</option><option value="hourly">Hour</option><option value="per_session">Session</option></SelectField>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-2 text-lg font-bold text-forest-deep">Weekly availability</legend>
        <ChipGroup legend="Days" required options={DAYS.map((d, i) => ({ value: i + 1, label: d }))} value={v.days} onChange={(x) => set('days', x)} error={errors.days} />
        <div className="grid max-w-sm grid-cols-2 gap-3">
          <TextField label="From" type="time" value={v.start} onChange={txt('start')} />
          <TextField label="To" type="time" value={v.end} onChange={txt('end')} error={errors.end} />
        </div>
      </fieldset>

      {plan.length > 0 && (
        <section aria-label="Setup progress" aria-live="polite" className={`rounded-xl border p-4 ${failure ? 'border-danger/40 bg-danger/5' : 'border-line bg-white'}`}>
          <h3 className="font-bold text-forest-deep">{busy ? 'Setting up your profile…' : failure ? 'Setup stopped before it was finished' : 'Setup progress'}</h3>
          <ul className="mt-3 space-y-1.5 text-sm">
            {plan.map((s) => {
              const done = doneKeys.includes(s.key)
              const failed = failure?.key === s.key
              return (
                <li key={s.key} className="flex items-center gap-2">
                  {done ? <Check className="size-4 shrink-0 text-forest" /> : failed ? <AlertTriangle className="size-4 shrink-0 text-danger" /> : <Circle className={`size-4 shrink-0 ${current === s.key ? 'animate-pulse text-forest' : 'text-body/50'}`} />}
                  <span className={failed ? 'font-semibold text-danger' : done ? '' : 'text-body'}>{s.label}</span>
                </li>
              )
            })}
          </ul>
          {failure && (
            <div role="alert" className="mt-4 space-y-3 text-sm">
              <p><strong>{failure.label}</strong> did not work: {failure.message}</p>
              <p>{accountDone || signedInTutor ? 'Your account exists and the ticked steps are saved. ' : 'Nothing has been saved yet. '}What you typed is still in the form. Fix the details if needed and try again, or finish the rest later from your dashboard.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" loading={busy} onClick={() => void start(lastSubmit)}>Try again</Button>
                {(accountDone || signedInTutor) && <ButtonLink to="/dashboard/tutor" size="sm" variant="secondary">Finish in my dashboard</ButtonLink>}
              </div>
            </div>
          )}
        </section>
      )}

      {apiIsLive
        ? <p className="text-xs">Your account and profile are saved in separate steps. If one fails you can try again without retyping anything.</p>
        : <DemoNote>Creates a demo tutor in this browser only. No password is collected or stored; real sign-up needs the backend.</DemoNote>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg" loading={busy}>Submit for review</Button>
        <Button type="button" variant="secondary" size="lg" disabled={busy} onClick={() => void start(false)}>Save as draft</Button>
      </div>
    </form>
  )
}
