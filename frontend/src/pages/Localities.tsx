import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MapPin } from 'lucide-react'
import { PAGE_SIZE_MAX, apiIsLive, userMessage, type Id } from '../api'
import { useApi } from '../data/ApiProvider'
import { DEFAULT_FILTERS } from '../data/discovery'
import { lowestFee, monthlyEstimate } from '../data/tutorModel'
import { useReferenceData } from '../data/useReferenceData'
import { useTutorSearch } from '../data/useTutorSearch'
import { BRAND } from '../lib/brand'
import { formatINR } from '../lib/format'
import { Button } from '../components/ui/Button'
import { Avatar, EmptyState, Rating } from '../components/ui/misc'

/** Local learning guide built from search_tutors('home', locality). The list of areas is reference data; tutor counts load only when asked. */
export default function Localities() {
  const api = useApi()
  const ref = useReferenceData()
  const L = ref.lookups
  const [picked, setPicked] = useState<Id | null>(null)
  const area = picked ?? L?.localities[0]?.locality_id ?? null
  const search = useTutorSearch({ ...DEFAULT_FILTERS, mode: 'home', locality_id: area })
  const [counts, setCounts] = useState<Record<Id, number> | null>(null)
  const [countsBusy, setCountsBusy] = useState(false)
  const [countsErr, setCountsErr] = useState<string | null>(null)

  const loadCounts = async () => {
    if (!L) return
    setCountsBusy(true); setCountsErr(null)
    try {
      const entries = await Promise.all(L.localities.map(async (l) => [l.locality_id, (await api.discovery.search({ mode: 'home', locality_id: l.locality_id, limit: PAGE_SIZE_MAX })).length] as const))
      setCounts(Object.fromEntries(entries))
    } catch (e) { setCountsErr(userMessage(e)) } finally { setCountsBusy(false) }
  }

  if (!L) {
    return (
      <div className="container-page py-10">
        <h1 className="display text-4xl sm:text-5xl">Tutors by neighbourhood</h1>
        <div className="mt-8">
          {ref.status === 'error'
            ? <EmptyState icon={<MapPin className="size-6" />} title="We couldn’t load the neighbourhoods" action={<Button onClick={ref.refetch}>Try again</Button>}>{ref.error ?? 'Something went wrong. Please try again.'}</EmptyState>
            : <p aria-live="polite">Loading neighbourhoods…</p>}
        </div>
      </div>
    )
  }

  const inArea = search.tutors ?? []
  // While another area's tutors load, the hook still holds the previous area's list; show the loading text instead of listing them under the new heading.
  const firstLoad = !!area && (search.status === 'loading' || !search.tutors) && search.status !== 'error'
  // Subjects and fees come from the proposed summary fields; hide them when the backend row did not carry any.
  const hasSummary = inArea.some((t) => t.hasSummary)
  const subjects = L.subjects.map((s) => ({ s, n: inArea.filter((t) => t.subjects.some((x) => x.subject_id === s.subject_id)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n)
  const fees = inArea.flatMap((t) => { const f = lowestFee(t, 'home'); return f ? [monthlyEstimate(f)] : [] })

  return (
    <div className="container-page py-10">
      <h1 className="display text-4xl sm:text-5xl">Tutors by neighbourhood</h1>
      <p className="mt-2 max-w-2xl">Home tutors who travel to each part of {BRAND.serviceArea}.{!apiIsLive && ' Counts come from sample profiles, not live market data.'}</p>

      <div className="mt-8 grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav aria-label="Neighbourhoods" className="min-w-0">
          <ul className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible">
            {L.localities.map((l) => {
              const n = counts?.[l.locality_id]
              const on = l.locality_id === area
              return (
                <li key={l.locality_id} className="shrink-0">
                  <button onClick={() => setPicked(l.locality_id)} aria-current={on} className={`press flex w-full items-center justify-between gap-4 rounded-lg px-4 py-3 text-left font-semibold transition-colors ${on ? 'bg-forest text-ivory' : 'bg-white text-forest-deep hover:bg-sage/50'}`}>
                    <span className="flex items-center gap-2"><MapPin className="size-4" />{l.locality_name}</span>{n !== undefined && <span className="text-sm opacity-80">{n >= PAGE_SIZE_MAX ? `${PAGE_SIZE_MAX}+` : n}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          {!counts && (
            <div className="mt-3">
              <Button variant="secondary" size="sm" onClick={loadCounts} disabled={countsBusy}>{countsBusy ? 'Counting tutors…' : 'Show tutor counts'}</Button>
            </div>
          )}
          {countsErr && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{countsErr}</p>}
        </nav>

        {!area ? (
          <EmptyState icon={<MapPin className="size-6" />} title="No neighbourhoods yet">There are no active neighbourhoods to show.</EmptyState>
        ) : (
          <section key={area} className="card fade-in min-w-0 p-6" aria-live="polite">
            <h2 className="text-2xl font-bold">{L.localityName(area)}</h2>
            {search.status === 'error' ? (
              <div className="mt-4">
                <p role="alert" className="font-semibold text-danger">{search.error ?? 'We couldn’t load tutors for this area.'}</p>
                <div className="mt-3"><Button size="sm" onClick={search.refetch}>Try again</Button></div>
              </div>
            ) : firstLoad ? (
              <p className="mt-2">Loading tutors…</p>
            ) : (
              <>
                <p className="mt-1">{inArea.length}{search.hasMore ? '+' : ''} {inArea.length === 1 ? 'tutor travels' : 'tutors travel'} here{fees.length > 0 && `, with monthly estimates from ${formatINR(Math.min(...fees))} to ${formatINR(Math.max(...fees))}`}.</p>
                {hasSummary && subjects.length > 0 && (
                  <>
                    <h3 className="mt-6 font-bold">Subjects covered</h3>
                    <ul className="stagger mt-3 flex flex-wrap gap-2">
                      {subjects.map(({ s, n }) => (
                        <li key={s.subject_id}><Link to={`/tutors?locality_id=${area}&subject_id=${s.subject_id}`} className="press inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold text-forest-deep hover:border-forest hover:bg-sage/40">{s.subject_name}<span className="rounded-full bg-sage px-1.5 text-xs">{n}</span></Link></li>
                      ))}
                    </ul>
                  </>
                )}
                <h3 className="mt-6 font-bold">Tutors</h3>
                {inArea.length === 0 ? (
                  <p className="mt-3">No published tutors travel to this area yet.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line">
                    {inArea.map((t) => (
                      <li key={t.tutor_id} className="flex flex-wrap items-center gap-3 py-3">
                        <Avatar name={t.full_name} size={36} src={t.photo_url} />
                        <Link to={`/tutors/${t.tutor_id}`} className="min-w-0 flex-1 font-bold text-forest-deep hover:underline">{t.full_name}</Link>
                        {t.hasSummary && <span className="text-sm">{t.subjects.slice(0, 2).map((s) => s.subject_name).join(', ')}</span>}
                        <Rating avg={t.avg_rating} count={t.review_count} />
                      </li>
                    ))}
                  </ul>
                )}
                {search.hasMore && (
                  <div className="mt-4 text-center">
                    <Button variant="secondary" size="sm" loading={search.loadingMore} onClick={search.loadMore}>Show more tutors</Button>
                    {search.moreError && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{search.moreError}</p>}
                    <p className="mt-2 text-xs">Subject counts and fee estimates cover the tutors loaded so far.</p>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
