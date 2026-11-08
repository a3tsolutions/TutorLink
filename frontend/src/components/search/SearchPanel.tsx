import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import type { TeachingMode } from '../../api'
import { DEFAULT_FILTERS, filtersToParams } from '../../data/discovery'
import { useReferenceData } from '../../data/useReferenceData'
import { useClientState } from '../../state/ClientState'
import { formatINR } from '../../lib/format'
import { BUDGETS, ModeToggle } from './FilterPanel'
import { MODE_HINT } from '../ui/Mode'

/** Landing-page search; hands its values to /tutors through the URL. */
export function SearchPanel() {
  const nav = useNavigate()
  const { lookups: L } = useReferenceData()
  const { prefs, setPrefs } = useClientState()
  const [mode, setMode] = useState<TeachingMode>(prefs.mode)
  const [locality, setLocality] = useState<string>(prefs.locality_id ?? '')
  const [grade, setGrade] = useState('')
  const [subject, setSubject] = useState('')
  const [budget, setBudget] = useState(prefs.budget ? String(prefs.budget) : '')
  const [err, setErr] = useState(false)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (mode !== 'online' && !locality) { setErr(true); return }
    const id = (v: string) => (v ? v : null)
    const amount = (v: string) => (v ? Number(v) : null)
    setPrefs({ mode, locality_id: id(locality), budget: amount(budget) })
    nav(`/tutors?${filtersToParams({ ...DEFAULT_FILTERS, mode, locality_id: id(locality), grade_id: id(grade), subject_id: id(subject), budget: amount(budget) })}`)
  }
  const sel = 'w-full min-w-0 truncate appearance-none bg-transparent py-1 text-[15px] font-semibold text-forest-deep focus:outline-none'
  const cell = 'flex min-w-0 flex-col rounded-lg px-4 py-2.5 transition-colors hover:bg-ivory has-[:focus-visible]:bg-sage/40'
  return (
    <form onSubmit={submit} className="card p-3 sm:p-4" role="search" aria-label="Find a tutor">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="w-full sm:w-[25rem]"><ModeToggle value={mode} onChange={(m) => { setMode(m); setErr(false) }} /></div>
        <p key={mode} className="fade-in text-xs font-semibold text-body">{MODE_HINT[mode]}</p>
      </div>
      <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-center lg:divide-x lg:divide-line">
        <label className={`${cell} ${err ? 'bg-danger/5 ring-1 ring-danger/40' : ''} ${mode === 'online' ? 'opacity-50' : ''}`}>
          <span className="text-xs font-bold text-body">Locality {mode !== 'online' && <span className="text-danger">*</span>}</span>
          <select className={sel} value={locality} disabled={mode === 'online'} onChange={(e) => { setLocality(e.target.value); setErr(false) }} aria-invalid={err}>
            <option value="">{mode === 'online' ? 'Not needed online' : 'Choose area'}</option>{(L?.localities ?? []).map((l) => <option key={l.locality_id} value={l.locality_id}>{l.locality_name}</option>)}
          </select>
        </label>
        <label className={cell}><span className="text-xs font-bold text-body">Class</span>
          <select className={sel} value={grade} onChange={(e) => setGrade(e.target.value)}><option value="">Any class</option>{(L?.grades ?? []).map((g) => <option key={g.grade_id} value={g.grade_id}>{g.grade_name}</option>)}</select></label>
        <label className={cell}><span className="text-xs font-bold text-body">Subject</span>
          <select className={sel} value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">Any subject</option>{(L?.subjects ?? []).map((s) => <option key={s.subject_id} value={s.subject_id}>{s.subject_name}</option>)}</select></label>
        <label className={cell}><span className="text-xs font-bold text-body">Monthly budget</span>
          <select className={sel} value={budget} onChange={(e) => setBudget(e.target.value)}><option value="">No limit</option>{BUDGETS.map((b) => <option key={b} value={b}>Up to {formatINR(b)}</option>)}</select></label>
        <div className="pt-2 sm:col-span-2 lg:col-span-1 lg:border-l-0 lg:pl-3 lg:pt-0">
          <button type="submit" className="press group inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-forest px-6 font-bold text-ivory transition-colors hover:bg-forest-deep">
            <Search className="size-5 transition-transform group-hover:scale-110" aria-hidden /> Find my tutor
          </button>
        </div>
      </div>
      {err && <p role="alert" className="mt-2 px-4 text-xs font-semibold text-danger">Choose your locality to find tutors near you, or switch to Online.</p>}
    </form>
  )
}
