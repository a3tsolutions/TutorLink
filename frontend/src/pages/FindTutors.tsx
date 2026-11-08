import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MapPin, Search, SearchX, SlidersHorizontal, X } from 'lucide-react'
import { PAGE_SIZE_MAX, apiIsLive, userMessage, type Id, type TeachingMode } from '../api'
import { useAuth } from '../auth/AuthProvider'
import { useApi } from '../data/ApiProvider'
import { activeFilterCount, canSearch, DAY_NAMES, DEFAULT_FILTERS, filtersFromParams, filtersToParams, refineTutors, toSearchParams, type Filters, type SortKey } from '../data/discovery'
import { matchTutor, type Requirement } from '../data/matchModel'
import { toTutorModel } from '../data/tutorModel'
import { useApiQuery } from '../data/useApiQuery'
import { useReferenceData } from '../data/useReferenceData'
import { useTutorSearch } from '../data/useTutorSearch'
import { useClientState } from '../state/ClientState'
import { FilterPanel, ModeToggle } from '../components/search/FilterPanel'
import { TutorCard, TutorCardSkeleton } from '../components/tutor/TutorCard'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { EmptyState } from '../components/ui/misc'
import { formatINR } from '../lib/format'
import { MODE_HINT } from '../components/ui/Mode'

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'rating', label: 'Top rated' }, { value: 'experience', label: 'Most experienced' },
  { value: 'fee-low', label: 'Fee: low to high' }, { value: 'fee-high', label: 'Fee: high to low' },
]

interface Chip { label: string; clear: Partial<Filters> }

/** Shown for home search until a locality is chosen, because search_tutors('home') requires one. Tutor counts load only when asked. */
function LocalityPicker({ onPick, mode }: { onPick: (id: Id) => void; mode: Exclude<TeachingMode, 'online'> }) {
  const { lookups: L } = useReferenceData()
  const api = useApi()
  const [counts, setCounts] = useState<Record<Id, number> | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const loadCounts = async () => {
    if (!L) return
    setBusy(true); setErr(null)
    try {
      const entries = await Promise.all(L.localities.map(async (l) => [l.locality_id, (await api.discovery.search({ mode, locality_id: l.locality_id, limit: PAGE_SIZE_MAX })).length] as const))
      setCounts(Object.fromEntries(entries))
    } catch (e) { setErr(userMessage(e)) } finally { setBusy(false) }
  }

  return (
    <div className="fade-in rounded-2xl border border-line bg-white p-6 sm:p-8">
      <span className="grid size-12 place-items-center rounded-full bg-sage text-forest"><MapPin className="size-6" /></span>
      <h2 className="mt-4 text-2xl font-bold">{mode === 'home' ? 'Where should the tutor come?' : 'Where do you live?'}</h2>
      <p className="mt-1 max-w-lg">{mode === 'home' ? 'Home tutors are matched to the neighbourhoods they travel to.' : 'We’ll show tutors who teach from their home in your neighbourhood.'} Pick yours, or switch to online lessons.</p>
      {L && !counts && <div className="mt-4"><Button variant="secondary" size="sm" onClick={loadCounts} disabled={busy}>{busy ? 'Counting tutors…' : 'Show how many tutors in each area'}</Button></div>}
      {err && <p role="alert" className="mt-3 text-sm font-semibold text-danger">{err}</p>}
      <ul className="stagger mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {(L?.localities ?? []).map((l) => {
          const n = counts?.[l.locality_id]
          return (
            <li key={l.locality_id}>
              <button onClick={() => onPick(l.locality_id)} className="press card-hover flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-ivory px-4 py-3.5 text-left">
                <span className="min-w-0 truncate font-bold text-forest-deep">{l.locality_name}</span>
                {n !== undefined && <span className="shrink-0 text-sm font-semibold">{n >= PAGE_SIZE_MAX ? `${PAGE_SIZE_MAX}+` : n} {n === 1 ? 'tutor' : 'tutors'}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {!L && <p className="mt-4 text-sm" aria-live="polite">Loading areas…</p>}
    </div>
  )
}

export default function FindTutors() {
  const api = useApi()
  const { user } = useAuth()
  const { lookups: L } = useReferenceData()
  const { setPrefs, prefs } = useClientState()
  const [params, setParams] = useSearchParams()
  const f = useMemo(() => {
    const parsed = filtersFromParams(params)
    // Fall back to the saved locality so returning visitors land on results.
    return parsed.mode !== 'online' && !parsed.locality_id && prefs.locality_id && !params.has('pick') ? { ...parsed, locality_id: prefs.locality_id } : parsed
  }, [params, prefs.locality_id])
  const [drawer, setDrawer] = useState(false)
  const [q, setQ] = useState(f.q)

  const set = (patch: Partial<Filters>) => {
    const next = { ...f, ...patch }
    if (patch.locality_id !== undefined || patch.mode) setPrefs({ ...prefs, mode: next.mode, locality_id: next.locality_id })
    setParams(filtersToParams(next), { replace: true })
  }
  const search = useTutorSearch(f)
  const results = search.tutors ?? []
  const needsLocality = !canSearch(f)
  const firstLoad = !needsLocality && !search.tutors && search.status !== 'error'
  const busy = search.status === 'loading' && !!search.tutors
  const n = activeFilterCount(f)

  // A student profile gives match scores; the first student of the signed-in parent (or the demo parent) is used. Optional: no student, no scores.
  const parentData = !apiIsLive || user?.role === 'parent'
  const students = useApiQuery((a) => a.parent.students(), [], { enabled: parentData })
  const student = students.data?.[0]
  const requirement: Requirement = {
    board_id: f.board_id ?? student?.board_id ?? null, grade_id: f.grade_id ?? student?.grade_id ?? null,
    subject_ids: f.subject_id ? [f.subject_id] : student?.required_subject_ids ?? [],
    mode: f.mode, locality_id: f.locality_id, budget: f.budget,
  }
  const names = { subject: (id: Id) => L?.subjectName(id) ?? '—', board: (id: Id) => L?.boardName(id) ?? '—', locality: (id: Id) => L?.localityName(id) ?? '—' }

  const chips: Chip[] = L ? ([
    f.mode !== 'online' && f.locality_id && { label: L.localityName(f.locality_id), clear: { locality_id: null } },
    f.q && { label: `“${f.q}”`, clear: { q: '' } },
    f.subject_id && { label: L.subjectName(f.subject_id), clear: { subject_id: null } },
    f.board_id && { label: L.boardName(f.board_id), clear: { board_id: null } },
    f.grade_id && { label: L.gradeName(f.grade_id), clear: { grade_id: null } },
    f.language_id && { label: `Teaches in ${L.languageName(f.language_id)}`, clear: { language_id: null } },
    f.budget && { label: `Up to ${formatINR(f.budget)}/month`, clear: { budget: null } },
    f.exp && { label: `${f.exp}+ years`, clear: { exp: 0 } },
    f.day && { label: `Free on ${DAY_NAMES[f.day - 1]}`, clear: { day: null } },
  ].filter(Boolean) as Chip[]) : []

  // "What would give results?" is checked only when asked: it needs one search per filter that could be removed.
  const paramsKey = params.toString()
  const [suggestion, setSuggestion] = useState<{ key: string; best: { label: string; clear: Partial<Filters>; count: number } | null } | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [suggestErr, setSuggestErr] = useState<string | null>(null)
  const findSuggestion = async () => {
    if (!L) return
    setSuggesting(true); setSuggestErr(null)
    try {
      const inFlight = new Map<string, ReturnType<typeof api.discovery.search>>()
      const rowsFor = (g: Filters) => {
        const k = JSON.stringify(toSearchParams(g))
        let p = inFlight.get(k)
        if (!p) { p = api.discovery.search({ ...toSearchParams(g), limit: PAGE_SIZE_MAX }); inFlight.set(k, p) }
        return p
      }
      const options = chips.filter((c) => !('locality_id' in c.clear)).map((c) => ({ c, g: { ...f, ...c.clear } }))
      if (f.mode !== 'online') options.push({ c: { label: 'Switch to online', clear: { mode: 'online' } }, g: { ...f, mode: 'online' } })
      const counted = await Promise.all(options.map(async ({ c, g }) => ({
        label: c.label, clear: c.clear,
        count: canSearch(g) ? refineTutors((await rowsFor(g)).map((r) => toTutorModel(r, L)), g).length : 0,
      })))
      setSuggestion({ key: paramsKey, best: counted.sort((a, b) => b.count - a.count)[0] ?? null })
    } catch (e) { setSuggestErr(userMessage(e)) } finally { setSuggesting(false) }
  }
  const best = suggestion?.key === paramsKey ? suggestion.best : null
  const clearAll = () => { setQ(''); setParams(filtersToParams({ ...DEFAULT_FILTERS, mode: f.mode, locality_id: f.locality_id }), { replace: true }) }

  return (
    <div className="container-page py-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="display text-4xl sm:text-5xl">Find a tutor</h1>
          <p className="mt-1">{apiIsLive ? 'Published tutors.' : 'Published demonstration profiles.'} {MODE_HINT[f.mode]}.</p>
        </div>
        <form className="flex w-full gap-2 md:max-w-md" role="search" onSubmit={(e) => { e.preventDefault(); set({ q }) }}>
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search tutors by name, subject or qualification</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-body" aria-hidden />
            <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, subject, qualification…" />
          </label>
          <Button type="submit">Search</Button>
        </form>
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[290px_minmax(0,1fr)]">
        <aside className="hidden lg:block" aria-label="Filters">
          <div className="card sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-bold">Filters</h2>
              {n > 0 && <button className="text-sm font-semibold text-forest underline" onClick={clearAll}>Clear all</button>}
            </div>
            <FilterPanel f={f} set={set} />
          </div>
        </aside>

        <section aria-labelledby="results-heading" className="min-w-0">
          <div className="mb-4 lg:hidden"><ModeToggle value={f.mode} onChange={(mode) => set({ mode })} /></div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="results-heading" className="text-base font-bold" aria-live="polite">
              {needsLocality ? 'Choose a locality' : search.status === 'error' ? 'Could not load tutors' : firstLoad ? 'Loading tutors…' : search.hasMore ? `Showing ${results.length} ${results.length === 1 ? 'tutor' : 'tutors'}` : `${results.length} ${results.length === 1 ? 'tutor' : 'tutors'} found`}
            </h2>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" className="lg:hidden" onClick={() => setDrawer(true)}>
                <SlidersHorizontal className="size-4" aria-hidden /> Filters{n > 0 && ` (${n})`}
              </Button>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <span className="hidden sm:inline">Sort</span>
                <select className="input w-auto py-1.5 text-sm" value={f.sort} onChange={(e) => set({ sort: e.target.value as SortKey })} aria-label="Sort results">
                  {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </label>
            </div>
          </div>

          {chips.length > 0 && (
            <ul className="stagger mt-4 flex flex-wrap gap-2" aria-label="Applied filters">
              {chips.map((c) => (
                <li key={c.label} className="min-w-0">
                  <button onClick={() => { set(c.clear); if ('q' in c.clear) setQ('') }} className="press inline-flex max-w-full items-center gap-1.5 rounded-full border border-forest/25 bg-white px-3 py-1 text-sm font-semibold text-forest hover:bg-sage/50" aria-label={`Remove filter ${c.label}`}>
                    <span className="truncate">{c.label}</span> <X className="size-3.5 shrink-0" aria-hidden />
                  </button>
                </li>
              ))}
              {n > 0 && <li><button onClick={clearAll} className="px-2 py-1 text-sm font-semibold text-body underline">Clear filters</button></li>}
            </ul>
          )}

          <div className="mt-5" aria-busy={busy}>
            {needsLocality ? (
              <LocalityPicker mode={f.mode as 'home' | 'tutor_home'} onPick={(id) => set({ locality_id: id })} />
            ) : search.status === 'error' ? (
              <EmptyState icon={<SearchX className="size-6" />} title="We couldn’t load tutors" action={<Button onClick={search.refetch}>Try again</Button>}>
                {search.error ?? 'Something went wrong. Please try again.'}
              </EmptyState>
            ) : firstLoad ? (
              <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">{Array.from({ length: 4 }, (_, i) => <TutorCardSkeleton key={i} />)}</div>
            ) : results.length ? (
              <div key={paramsKey} className={`stagger grid gap-5 md:grid-cols-2 2xl:grid-cols-3 ${busy ? 'opacity-60' : ''}`}>
                {results.map((t) => <TutorCard key={t.tutor_id} tutor={t} mode={f.mode} matchScore={student || f.subject_id || f.board_id || f.grade_id ? matchTutor(t, requirement, names).score : undefined} />)}
              </div>
            ) : (
              <EmptyState icon={<SearchX className="size-6" />} title="No tutors match all of these filters"
                action={best && best.count > 0
                  ? <Button onClick={() => set(best.clear)}>{best.label.startsWith('Switch') ? 'Switch to online' : `Remove “${best.label}”`} to see {best.count} {best.count === 1 ? 'tutor' : 'tutors'}</Button>
                  : <div className="flex flex-wrap justify-center gap-2">
                      <Button onClick={clearAll}>Clear filters</Button>
                      {!suggestion || suggestion.key !== paramsKey ? <Button variant="secondary" onClick={findSuggestion} disabled={suggesting}>{suggesting ? 'Checking…' : 'Suggest a change'}</Button> : null}
                    </div>}>
                The pilot has a small number of tutors, so combining many filters can leave no results.
                {suggestErr && <span role="alert" className="mt-2 block font-semibold text-danger">{suggestErr}</span>}
              </EmptyState>
            )}
          </div>
          {search.hasMore && !needsLocality && search.status !== 'error' && (
            <div className="mt-6 text-center">
              <Button variant="secondary" loading={search.loadingMore} disabled={busy} onClick={search.loadMore}>Show more tutors</Button>
              {search.moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{search.moreError}</p>}
              <p className="mt-2 text-xs">Budget, weekday, search text and sort apply to the tutors loaded so far.</p>
            </div>
          )}
          {student && !firstLoad && !needsLocality && results.length > 0 && (
            <p className="mt-4 text-xs">Match scores use {student.student_name ?? 'your student'}’s profile ({student.board_name}, {student.grade_name}). {apiIsLive ? 'A matching guide, not AI.' : 'Demo score, not AI.'}</p>
          )}
        </section>
      </div>

      <Dialog open={drawer} onClose={() => setDrawer(false)} title="Filters" side="left">
        <FilterPanel f={f} set={set} />
        <div className="sticky bottom-0 -mx-5 mt-6 flex gap-2 border-t border-line bg-ivory px-5 pb-2 pt-4">
          <Button variant="secondary" className="flex-1" onClick={clearAll}>Clear</Button>
          <Button className="flex-1" onClick={() => setDrawer(false)}>{needsLocality ? 'Done' : `Show ${results.length} tutors`}</Button>
        </div>
      </Dialog>
    </div>
  )
}
