import { useMemo, useState } from 'react'
import { Check, RotateCcw, Sparkles } from 'lucide-react'
import { apiIsLive, userMessage } from '../api'
import { useAuth } from '../auth/AuthProvider'
import { useApi } from '../data/ApiProvider'
import { DEFAULT_FILTERS, MODE_LABEL, TEACHING_MODES } from '../data/discovery'
import { matchTutor, type Requirement } from '../data/matchModel'
import { useReferenceData } from '../data/useReferenceData'
import { useTutorSearch } from '../data/useTutorSearch'
import { useClientState } from '../state/ClientState'
import { ModeIcon, MODE_HINT } from '../components/ui/Mode'
import { TutorCard, TutorCardSkeleton } from '../components/tutor/TutorCard'
import { Button, ButtonLink } from '../components/ui/Button'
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
  const [r, setR] = useState<Requirement>({ board_id: null, grade_id: null, subject_ids: [], mode: prefs.mode, locality_id: prefs.locality_id, budget: prefs.budget })
  const [name, setName] = useState('')
  const [savedName, setSavedName] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const done = step === STEPS.length
  // A student profile can be saved only for a parent (demo: the sample parent).
  const canSaveStudent = !apiIsLive || user?.role === 'parent'

  // The search runs on the results screen only. Board and class go to search_tutors (same offering row); subjects and budget are scored here.
  const filters = useMemo(
    () => (done ? { ...DEFAULT_FILTERS, mode: r.mode, locality_id: r.mode === 'online' ? null : r.locality_id, board_id: r.board_id, grade_id: r.grade_id } : DEFAULT_FILTERS),
    [done, r.mode, r.locality_id, r.board_id, r.grade_id],
  )
  const search = useTutorSearch(filters)
  const ranked = useMemo(() => {
    if (!L || !search.tutors) return []
    const names = { subject: L.subjectName, board: L.boardName, locality: L.localityName }
    return search.tutors.map((t) => ({ t, score: matchTutor(t, r, names).score ?? 0 })).filter((x) => x.score >= 60).sort((a, b) => b.score - a.score)
  }, [L, search.tutors, r])

  const finish = async () => {
    setPrefs({ mode: r.mode, locality_id: r.locality_id, budget: r.budget })
    setSavedName(null); setSaveError(null)
    setStep(STEPS.length)
    if (canSaveStudent && r.board_id && r.grade_id) {
      try {
        await api.parent.createStudent({ student_name: name.trim() || null, board_id: r.board_id, grade_id: r.grade_id, required_subject_ids: r.subject_ids })
        setSavedName(name.trim() || 'your child')
      } catch (e) { setSaveError(userMessage(e)) }
    }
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

  const valid = [!!r.board_id, !!r.grade_id, r.subject_ids.length > 0, r.mode === 'online' || !!r.locality_id, true][step] ?? true

  if (done) {
    // The hook keeps the previous list while a new search loads (status 'loading'), so wait for it instead of showing results for the old answers.
    const firstLoad = (!search.tutors || search.status === 'loading') && search.status !== 'error'
    return (
      <div className="container-page py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-sage px-3 py-1 text-sm font-bold text-forest"><Sparkles className="size-4" />{firstLoad ? 'Finding matches…' : `${ranked.length} close ${ranked.length === 1 ? 'match' : 'matches'}`}</p>
            <h1 className="display mt-3 text-4xl sm:text-5xl">Tutors that fit {savedName ?? 'your child'}</h1>
            <p className="wrap-safe mt-2">{r.board_id ? L.boardName(r.board_id) : '—'}, {r.grade_id ? L.gradeName(r.grade_id) : '—'} · {r.subject_ids.map((id) => L.subjectName(id)).join(', ')} · {r.mode === 'online' ? 'online lessons' : `${MODE_LABEL[r.mode].toLowerCase()} in ${r.locality_id ? L.localityName(r.locality_id) : '—'}`} · {r.budget ? `up to ${formatINR(r.budget)}/month` : 'any budget'}</p>
            {savedName && <p className="mt-1 text-sm">Saved as a student profile on your parent dashboard, so every tutor page shows how well they fit.</p>}
            {saveError && <p role="alert" className="mt-1 text-sm font-semibold text-danger">We couldn’t save the student profile: {saveError}</p>}
          </div>
          <Button variant="secondary" onClick={() => { setStep(0); setSavedName(null); setSaveError(null) }}><RotateCcw className="size-4" /> Start again</Button>
        </div>
        {search.status === 'error' ? (
          <div className="mt-8"><EmptyState icon={<RotateCcw className="size-6" />} title="We couldn’t load tutors" action={<Button onClick={search.refetch}>Try again</Button>}>{search.error ?? 'Something went wrong. Please try again.'}</EmptyState></div>
        ) : firstLoad ? (
          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <TutorCardSkeleton key={i} />)}</div>
        ) : (
          <>
            <div className="stagger mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {ranked.map(({ t, score }) => <TutorCard key={t.tutor_id} tutor={t} matchScore={score} mode={r.mode} />)}
            </div>
            {search.hasMore && (
              <div className="mt-6 text-center">
                <Button variant="secondary" loading={search.loadingMore} onClick={search.loadMore}>Show more tutors</Button>
                {search.moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{search.moreError}</p>}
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
        <div className="mt-8"><ButtonLink to={`/tutors?mode=${r.mode}${r.mode === 'online' || !r.locality_id ? '' : `&locality_id=${r.locality_id}`}`} variant="ghost">Browse all tutors instead</ButtonLink></div>
      </div>
    )
  }

  const level = L.grades.find((g) => g.grade_id === r.grade_id)?.education_level ?? 'Schooling'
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
        <div key={`o${step}`} className="stagger mt-5 grid gap-3 sm:grid-cols-2">
          {step === 0 && L.boards.map((b) => <Option key={b.board_id} sub={NOTES[b.board_name]} selected={r.board_id === b.board_id} onClick={() => setR({ ...r, board_id: b.board_id })}>{b.board_name}</Option>)}
          {step === 1 && L.grades.map((g) => <Option key={g.grade_id} selected={r.grade_id === g.grade_id} onClick={() => setR({ ...r, grade_id: g.grade_id, subject_ids: [] })}>{g.grade_name}</Option>)}
          {step === 2 && L.subjectsForLevel(level).map((s) => <Option key={s.subject_id} selected={r.subject_ids.includes(s.subject_id)} onClick={() => setR({ ...r, subject_ids: r.subject_ids.includes(s.subject_id) ? r.subject_ids.filter((x) => x !== s.subject_id) : [...r.subject_ids, s.subject_id] })}>{s.subject_name}</Option>)}
          {step === 3 && <>
            {TEACHING_MODES.map((m) => <Option key={m} selected={r.mode === m} onClick={() => setR({ ...r, mode: m })} sub={MODE_HINT[m]}><span className="flex items-center gap-2"><ModeIcon mode={m} />{MODE_LABEL[m]}</span></Option>)}
            {r.mode !== 'online' && <div className="rise sm:col-span-2">
              <p className="label mt-2">Your locality</p>
              <div className="grid gap-2 sm:grid-cols-3">{L.localities.map((l) => <Option key={l.locality_id} selected={r.locality_id === l.locality_id} onClick={() => setR({ ...r, locality_id: l.locality_id })}>{l.locality_name}</Option>)}</div>
            </div>}
          </>}
          {step === 4 && <>
            {[...BUDGETS.map((b) => ({ v: b as number | null, l: `Up to ${formatINR(b)}` })), { v: null, l: 'Flexible' }].map((o) =>
              <Option key={o.l} selected={r.budget === o.v} onClick={() => setR({ ...r, budget: o.v })}>{o.l}</Option>)}
            {canSaveStudent && <div className="sm:col-span-2"><TextField label="Child’s first name (optional)" hint="We’ll save these answers as a student profile for your enquiries." value={name} onChange={(e) => setName(e.target.value)} /></div>}
          </>}
        </div>
        <div className="mt-8 flex justify-between gap-3">
          <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={step === 0}>Back</Button>
          {step < STEPS.length - 1
            ? <Button onClick={() => setStep(step + 1)} disabled={!valid}>Continue</Button>
            : <Button onClick={() => void finish()}><Sparkles className="size-4" />Show matching tutors</Button>}
        </div>
      </div>
    </div>
  )
}
