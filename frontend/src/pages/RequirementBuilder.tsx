import { useMemo, useRef, useState } from 'react'
import { Check, RotateCcw, Sparkles } from 'lucide-react'
import { apiIsLive, userMessage, type Id, type TeachingMode } from '../api'
import { useAuth } from '../auth/AuthProvider'
import { useApi } from '../data/ApiProvider'
import { DEFAULT_FILTERS, MODE_LABEL, TEACHING_MODES, type Filters } from '../data/discovery'
import { matchTutor, type Requirement } from '../data/matchModel'
import { useReferenceData } from '../data/useReferenceData'
import { useTutorSearch, type TutorSearchResult } from '../data/useTutorSearch'
import { useClientState } from '../state/ClientState'
import { ModeIcon, MODE_HINT } from '../components/ui/Mode'
import { TutorCard, TutorCardSkeleton } from '../components/tutor/TutorCard'
import { Button, ButtonLink } from '../components/ui/Button'
import { Combobox } from '../components/ui/Combobox'
import { TextField } from '../components/ui/Field'
import { EmptyState } from '../components/ui/misc'
import { BUDGETS } from '../components/search/FilterPanel'
import { formatINR } from '../lib/format'

const STEPS = ['Board', 'Level', 'Subjects', 'Lessons', 'Budget'] as const
const QUESTIONS = ['Which board?', 'Which class?', 'Which subjects need support?', 'Where should lessons happen?', 'What is your monthly budget?']
const NOTES: Record<string, string> = {
  CBSE: 'Central board, NCERT-based syllabus', 'Maharashtra State Board (SSC/HSC)': 'State board, English and Marathi medium',
  'ICSE/CISCE': 'CISCE board, strong focus on English', NIOS: 'Open schooling with flexible exam dates',
  IGCSE: 'Cambridge international curriculum', IB: 'International Baccalaureate programme',
}

/** The answers of the wizard. Lesson modes are a separate list because a parent can accept more than one. */
type Answers = Omit<Requirement, 'mode'>
type BudgetKind = 'preset' | 'flexible' | 'custom'
const MAX_CUSTOM_DIGITS = 7

function Option({ selected, onClick, children, sub }: { selected: boolean; onClick: () => void; children: React.ReactNode; sub?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected}
      className={`press min-w-0 rounded-xl border p-4 text-left transition-[background,border-color,transform] duration-200 ${selected ? 'border-forest bg-forest text-ivory' : 'border-line bg-white hover:-translate-y-0.5 hover:border-forest/40'}`}>
      <span className="flex items-center justify-between gap-2 font-bold">{children}{selected && <Check className="pop size-4 shrink-0" />}</span>
      {sub && <span className={`mt-0.5 block text-xs ${selected ? 'text-sage' : ''}`}>{sub}</span>}
    </button>
  )
}

export default function RequirementBuilder() {
  const api = useApi()
  const { user } = useAuth()
  const { prefs, setPrefs } = useClientState()
  const ref = useReferenceData()
  const L = ref.lookups
  const [step, setStep] = useState(0)
  const [a, setA] = useState<Answers>({ board_id: null, grade_id: null, subject_ids: [], locality_id: prefs.locality_id, budget: prefs.budget })
  const [modes, setModes] = useState<TeachingMode[]>([prefs.mode])
  const [budgetKind, setBudgetKind] = useState<BudgetKind>(prefs.budget === null ? 'flexible' : BUDGETS.includes(prefs.budget) ? 'preset' : 'custom')
  const [customText, setCustomText] = useState(prefs.budget !== null && !BUDGETS.includes(prefs.budget) ? String(prefs.budget) : '')
  const [name, setName] = useState('')
  const [savedName, setSavedName] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const done = step === STEPS.length
  // A student profile can be saved only for a parent (demo: the sample parent).
  const canSaveStudent = !apiIsLive || user?.role === 'parent'

  // One student profile per wizard visit. Going back to change lessons or locality and finishing again must update
  // this profile, never create a second one. `saving` also stops a double click from sending two creates.
  const studentIdRef = useRef<Id | null>(null)
  const savedSigRef = useRef<string | null>(null)
  const savingRef = useRef(false)

  const needsLocality = modes.some((m) => m !== 'online')

  // The search runs on the results screen only, once per chosen mode (the three hooks always run; unused ones stay idle).
  // Board and class go to search_tutors (same offering row); subjects and budget are scored here.
  const filters = useMemo(() => {
    const forMode = (m: TeachingMode): Filters => (done && modes.includes(m)
      ? { ...DEFAULT_FILTERS, mode: m, locality_id: m === 'online' ? null : a.locality_id, board_id: a.board_id, grade_id: a.grade_id }
      : DEFAULT_FILTERS)
    return { home: forMode('home'), tutor_home: forMode('tutor_home'), online: forMode('online') }
  }, [done, modes, a.locality_id, a.board_id, a.grade_id])
  const homeSearch = useTutorSearch(filters.home)
  const tutorHomeSearch = useTutorSearch(filters.tutor_home)
  const onlineSearch = useTutorSearch(filters.online)
  const searches: Record<TeachingMode, TutorSearchResult> = { home: homeSearch, tutor_home: tutorHomeSearch, online: onlineSearch }
  const active = TEACHING_MODES.filter((m) => modes.includes(m)).map((m) => searches[m])

  // A tutor found under several modes appears once, with the mode that fits best.
  const ranked = useMemo(() => {
    if (!L) return []
    const names = { subject: L.subjectName, board: L.boardName, locality: L.localityName }
    const best = new Map<Id, { t: NonNullable<TutorSearchResult['tutors']>[number]; score: number; mode: TeachingMode }>()
    for (const m of TEACHING_MODES.filter((x) => modes.includes(x))) {
      for (const t of { home: homeSearch.tutors, tutor_home: tutorHomeSearch.tutors, online: onlineSearch.tutors }[m] ?? []) {
        const score = matchTutor(t, { ...a, mode: m }, names).score ?? 0
        const cur = best.get(t.tutor_id)
        if (!cur || score > cur.score) best.set(t.tutor_id, { t, score, mode: m })
      }
    }
    return [...best.values()].filter((x) => x.score >= 60).sort((x, y) => y.score - x.score)
  }, [L, a, modes, homeSearch.tutors, tutorHomeSearch.tutors, onlineSearch.tutors])

  const toggleMode = (m: TeachingMode) => setModes((cur) => TEACHING_MODES.filter((x) => (x === m ? !cur.includes(m) : cur.includes(x))))

  const pickBudget = (kind: BudgetKind, budget: number | null) => { setBudgetKind(kind); setA((p) => ({ ...p, budget })) }
  const changeCustom = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, MAX_CUSTOM_DIGITS)
    setCustomText(digits)
    setA((p) => ({ ...p, budget: digits ? Number(digits) : null }))
  }

  const finish = async () => {
    if (savingRef.current) return
    setPrefs({ mode: modes[0] ?? prefs.mode, locality_id: a.locality_id, budget: a.budget })
    setSavedName(null); setSaveError(null)
    setStep(STEPS.length)
    if (!canSaveStudent || !a.board_id || !a.grade_id) return
    const input = { student_name: name.trim() || null, board_id: a.board_id, grade_id: a.grade_id, required_subject_ids: a.subject_ids }
    const sig = JSON.stringify({ ...input, required_subject_ids: [...input.required_subject_ids].sort() })
    savingRef.current = true
    try {
      if (studentIdRef.current === null) {
        studentIdRef.current = (await api.parent.createStudent(input)).student_id
      } else if (savedSigRef.current !== sig) {
        await api.parent.updateStudent(studentIdRef.current, input)
      }
      savedSigRef.current = sig
      setSavedName(input.student_name ?? 'your child')
    } catch (e) { setSaveError(userMessage(e)) } finally { savingRef.current = false }
  }

  if (!L) {
    return (
      <div className="container-page py-10">
        {ref.status === 'error'
          ? <EmptyState icon={<RotateCcw className="size-6" />} title="We couldn’t load the options" action={<Button onClick={ref.refetch}>Try again</Button>}>{ref.error ?? 'Something went wrong. Please try again.'}</EmptyState>
          : <p aria-live="polite">Loading…</p>}
      </div>
    )
  }

  const budgetOk = budgetKind !== 'custom' || (a.budget !== null && a.budget > 0)
  const valid = [!!a.board_id, !!a.grade_id, a.subject_ids.length > 0, modes.length > 0 && (!needsLocality || !!a.locality_id), budgetOk][step] ?? true

  if (done) {
    // The hook keeps the previous list while a new search loads (status 'loading'), so wait for it instead of showing results for the old answers.
    const failed = active.find((s) => s.status === 'error')
    const firstLoad = !failed && active.some((s) => !s.tutors || s.status === 'loading')
    const hasMore = active.some((s) => s.hasMore)
    const loadingMore = active.some((s) => s.loadingMore)
    const moreError = active.find((s) => s.moreError)?.moreError ?? null
    const primary: TeachingMode = modes[0] ?? 'home'
    const modeText = TEACHING_MODES.filter((m) => modes.includes(m)).map((m) => (m === 'online' ? 'online lessons' : MODE_LABEL[m].toLowerCase())).join(' or ')
    return (
      <div className="container-page py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-sage px-3 py-1 text-sm font-bold text-forest"><Sparkles className="size-4" />{firstLoad ? 'Finding matches…' : `${ranked.length} close ${ranked.length === 1 ? 'match' : 'matches'}`}</p>
            <h1 className="display mt-3 text-4xl sm:text-5xl">Tutors that fit {savedName ?? 'your child'}</h1>
            <p className="wrap-safe mt-2">{a.board_id ? L.boardName(a.board_id) : '—'}, {a.grade_id ? L.gradeName(a.grade_id) : '—'} · {a.subject_ids.map((id) => L.subjectName(id)).join(', ')} · {modeText}{needsLocality && a.locality_id ? ` · ${L.localityName(a.locality_id)}` : ''} · {a.budget ? `up to ${formatINR(a.budget)}/month` : 'any budget'}</p>
            {savedName && <p className="mt-1 text-sm">Saved as a student profile on your parent dashboard, so every tutor page shows how well they fit.</p>}
            {saveError && <p role="alert" className="mt-1 text-sm font-semibold text-danger">We couldn’t save the student profile: {saveError}</p>}
          </div>
          <Button variant="secondary" onClick={() => { setStep(0); setSavedName(null); setSaveError(null) }}><RotateCcw className="size-4" /> Start again</Button>
        </div>
        {failed ? (
          <div className="mt-8"><EmptyState icon={<RotateCcw className="size-6" />} title="We couldn’t load tutors" action={<Button onClick={() => active.forEach((s) => s.refetch())}>Try again</Button>}>{failed.error ?? 'Something went wrong. Please try again.'}</EmptyState></div>
        ) : firstLoad ? (
          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <TutorCardSkeleton key={i} />)}</div>
        ) : (
          <>
            <div className="stagger mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {ranked.map(({ t, score, mode }) => <TutorCard key={t.tutor_id} tutor={t} matchScore={score} mode={mode} />)}
            </div>
            {hasMore && (
              <div className="mt-6 text-center">
                <Button variant="secondary" loading={loadingMore} onClick={() => active.forEach((s) => { if (s.hasMore && !s.loadingMore) s.loadMore() })}>Show more tutors</Button>
                {moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{moreError}</p>}
                <p className="mt-2 text-xs">Matches are scored on the tutors loaded so far.</p>
              </div>
            )}
            {!ranked.length && (
              <EmptyState icon={<RotateCcw className="size-6" />} title="No close matches yet" action={<Button onClick={() => setStep(3)}>Try online lessons or another area</Button>}>
                The pilot has a limited number of tutors. Online lessons or a higher budget usually widen the choice.
              </EmptyState>
            )}
          </>
        )}
        <div className="mt-8"><ButtonLink to={`/tutors?mode=${primary}${primary === 'online' || !a.locality_id ? '' : `&locality_id=${a.locality_id}`}`} variant="ghost">Browse all tutors instead</ButtonLink></div>
      </div>
    )
  }

  const level = L.grades.find((g) => g.grade_id === a.grade_id)?.education_level ?? 'Schooling'
  const customInvalid = budgetKind === 'custom' && customText !== '' && !budgetOk
  return (
    <div className="container-page max-w-3xl py-10">
      <h1 className="display text-4xl sm:text-5xl">Tell us about your child</h1>
      <p className="mt-2">Five quick questions. We’ll show tutors who fit and explain why.</p>

      <ol className="mt-8 flex gap-1.5" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s} className="min-w-0 flex-1">
            <span className="block h-1.5 overflow-hidden rounded-full bg-line"><span className="block h-full rounded-full bg-forest transition-[width] duration-500" style={{ width: i <= step ? '100%' : '0%' }} /></span>
            <span className={`mt-1.5 block truncate text-xs font-bold ${i === step ? 'text-forest-deep' : 'text-body/70'}`} aria-current={i === step ? 'step' : undefined}>{s}</span>
          </li>
        ))}
      </ol>

      <div className="card mt-6 p-6 sm:p-8">
        <h2 key={step} className="rise text-xl font-bold">{QUESTIONS[step]}</h2>
        {step === 3 && <p className="mt-1 text-sm">Select every option that works for you. We’ll look for tutors across all of them.</p>}
        <div key={`o${step}`} className="stagger mt-5 grid gap-3 sm:grid-cols-2">
          {step === 0 && L.boards.map((b) => <Option key={b.board_id} sub={NOTES[b.board_name]} selected={a.board_id === b.board_id} onClick={() => setA({ ...a, board_id: b.board_id })}>{b.board_name}</Option>)}
          {step === 1 && L.grades.map((g) => <Option key={g.grade_id} selected={a.grade_id === g.grade_id} onClick={() => setA({ ...a, grade_id: g.grade_id, subject_ids: [] })}>{g.grade_name}</Option>)}
          {step === 2 && L.subjectsForLevel(level).map((s) => <Option key={s.subject_id} selected={a.subject_ids.includes(s.subject_id)} onClick={() => setA({ ...a, subject_ids: a.subject_ids.includes(s.subject_id) ? a.subject_ids.filter((x) => x !== s.subject_id) : [...a.subject_ids, s.subject_id] })}>{s.subject_name}</Option>)}
          {step === 3 && <>
            {TEACHING_MODES.map((m) => <Option key={m} selected={modes.includes(m)} onClick={() => toggleMode(m)} sub={MODE_HINT[m]}><span className="flex items-center gap-2"><ModeIcon mode={m} />{MODE_LABEL[m]}</span></Option>)}
            {needsLocality && <div className="rise mt-2 sm:col-span-2">
              <Combobox label="Your locality" required placeholder="Search or choose your locality"
                hint="Used for lessons at your home and at the tutor’s home."
                options={L.localities.map((l) => ({ value: l.locality_id, label: l.locality_name }))}
                value={a.locality_id} onChange={(locality_id) => setA({ ...a, locality_id })} />
            </div>}
          </>}
          {step === 4 && <>
            {BUDGETS.map((b) => <Option key={b} selected={budgetKind === 'preset' && a.budget === b} onClick={() => pickBudget('preset', b)}>Up to {formatINR(b)}</Option>)}
            <Option selected={budgetKind === 'flexible'} onClick={() => pickBudget('flexible', null)}>Flexible</Option>
            <Option selected={budgetKind === 'custom'} onClick={() => pickBudget('custom', customText ? Number(customText) : null)} sub="Enter your own amount">Custom amount</Option>
            {budgetKind === 'custom' && (
              <div className="rise sm:col-span-2">
                <TextField label="Most you’d like to pay per month (₹)" inputMode="numeric" autoComplete="off" autoFocus placeholder="e.g. 6500"
                  value={customText} onChange={(e) => changeCustom(e.target.value)}
                  error={customInvalid ? 'Enter an amount above ₹0.' : undefined}
                  hint={customText && budgetOk ? `Up to ${formatINR(a.budget ?? 0)} a month` : 'Whole rupees only.'} />
              </div>
            )}
            {canSaveStudent && <div className="sm:col-span-2"><TextField label="Child’s first name (optional)" hint="We’ll save these answers as a student profile for your enquiries." value={name} onChange={(e) => setName(e.target.value)} /></div>}
          </>}
        </div>
        <div className="mt-8 flex justify-between gap-3">
          <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={step === 0}>Back</Button>
          {step < STEPS.length - 1
            ? <Button onClick={() => setStep(step + 1)} disabled={!valid}>Continue</Button>
            : <Button onClick={() => void finish()} disabled={!valid}><Sparkles className="size-4" />Show matching tutors</Button>}
        </div>
      </div>
    </div>
  )
}
