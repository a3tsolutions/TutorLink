import { Link } from 'react-router-dom'
import { GitCompare, X } from 'lucide-react'
import { MODE_LABEL, TEACHING_MODES } from '../data/discovery'
import { gradeRange, lowestFee, monthlyEstimate, type TutorModel } from '../data/tutorModel'
import { useCompareTutors } from '../data/useTutorSearch'
import { useClientState } from '../state/ClientState'
import { Button, ButtonLink } from '../components/ui/Button'
import { Avatar, EmptyState, Rating, VerifiedBadge } from '../components/ui/misc'
import { feeText, formatINR, years } from '../lib/format'
import { daysSummary } from '../components/tutor/TutorCard'

const est = (t: TutorModel) => { const f = lowestFee(t); return f ? monthlyEstimate(f) : Infinity }
const offers = (t: TutorModel) => TEACHING_MODES.filter((m) => (m === 'home' ? t.offers_home_tuition : m === 'online' ? t.offers_online_tuition : t.offers_tutor_home_tuition))
const ROWS: { label: string; render: (t: TutorModel) => React.ReactNode }[] = [
  { label: 'Rating', render: (t) => <Rating avg={t.avg_rating} count={t.review_count} /> },
  { label: 'Experience', render: (t) => years(t.experience_years) },
  { label: 'Qualifications', render: (t) => t.qualifications_summary },
  { label: 'Lowest fee', render: (t) => { const f = lowestFee(t); return f ? <>{feeText(f)} <span className="block text-xs">{MODE_LABEL[f.teaching_mode]} · ≈ {formatINR(monthlyEstimate(f))}/month</span></> : '—' } },
  { label: 'Subjects', render: (t) => t.subjects.map((s) => s.subject_name).join(', ') },
  { label: 'Boards', render: (t) => t.boards.map((b) => b.board_name).join(', ') },
  { label: 'Classes', render: (t) => gradeRange(t.grades) },
  { label: 'Lessons', render: (t) => offers(t).map((m) => MODE_LABEL[m]).join(', ') },
  { label: 'Tutor’s home', render: (t) => t.home_locality_name ?? '—' },
  { label: 'Areas', render: (t) => t.service_areas.map((l) => l.locality_name).join(', ') || (t.offers_home_tuition ? '—' : 'Not applicable (no home tuition)') },
  { label: 'Available', render: (t) => daysSummary(t) },
  { label: 'Languages', render: (t) => t.languages.join(', ') },
  { label: 'Verification', render: (t) => (t.verified ? <VerifiedBadge small /> : 'In progress') },
]

export default function Compare() {
  const { compare, toggleCompare, clearCompare } = useClientState()
  const { tutors, status, error, refetch } = useCompareTutors()
  const list = tutors ?? []
  const loading = compare.length > 0 && !tutors && status !== 'error'
  const lowest = Math.min(...list.map(est))
  const mostExp = Math.max(...list.map((t) => t.experience_years))
  const bestRated = Math.max(...list.map((t) => t.avg_rating ?? 0))
  const highlight = (label: string, t: TutorModel) => list.length > 1 && (
    (label === 'Lowest fee' && Number.isFinite(lowest) && est(t) === lowest) || (label === 'Experience' && t.experience_years === mostExp) || (label === 'Rating' && bestRated > 0 && t.avg_rating === bestRated))

  return (
    <div className="container-page py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="display text-4xl sm:text-5xl">Compare tutors</h1>
          <p className="mt-1">Select up to 3 tutors from search results to compare them side by side.</p>
        </div>
        {compare.length > 0 && <Button variant="ghost" onClick={clearCompare}>Clear comparison</Button>}
      </div>

      {status === 'error' ? (
        <div className="mt-8"><EmptyState icon={<GitCompare className="size-6" />} title="We couldn’t load the comparison" action={<Button onClick={refetch}>Try again</Button>}>{error ?? 'Something went wrong. Please try again.'}</EmptyState></div>
      ) : loading ? (
        <p className="mt-8" aria-live="polite">Loading tutors…</p>
      ) : list.length === 0 ? (
        <div className="mt-8"><EmptyState icon={<GitCompare className="size-6" />} title="Nothing to compare yet" action={<ButtonLink to="/tutors">Find tutors to compare</ButtonLink>}>Tick “Compare” on any tutor card to add them here.</EmptyState></div>
      ) : (
        <div className="fade-in mt-8 overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[680px] table-fixed border-collapse text-sm">
            <caption className="sr-only">Comparison of selected tutors</caption>
            <colgroup><col className="w-32" />{list.map((t) => <col key={t.tutor_id} />)}</colgroup>
            <thead>
              <tr>
                <th scope="col" className="p-4 text-left align-bottom text-xs font-bold text-body">Tutor</th>
                {list.map((t) => (
                  <th key={t.tutor_id} scope="col" className="p-4 text-left align-top">
                    <div className="flex items-start justify-between gap-2">
                      <Avatar name={t.full_name} size={44} src={t.photo_url} />
                      <button onClick={() => toggleCompare(t.tutor_id)} className="press rounded-md p-1 text-body hover:bg-ivory" aria-label={`Remove ${t.full_name}`}><X className="size-4" /></button>
                    </div>
                    <Link to={`/tutors/${t.tutor_id}`} className="wrap-safe mt-2 block text-base font-bold text-forest-deep hover:underline">{t.full_name}</Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.label} className="border-t border-line">
                  <th scope="row" className="bg-ivory/60 p-4 text-left text-xs font-bold text-body">{row.label}</th>
                  {list.map((t) => <td key={t.tutor_id} className={`wrap-safe p-4 align-top text-forest-deep transition-colors ${highlight(row.label, t) ? 'bg-sage/50 font-bold' : ''}`}>{row.render(t)}</td>)}
                </tr>
              ))}
              <tr className="border-t border-line">
                <td />
                {list.map((t) => <td key={t.tutor_id} className="p-4"><ButtonLink to={`/tutors/${t.tutor_id}#enquire`} size="sm">Enquire</ButtonLink></td>)}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {list.length > 1 && <p className="mt-3 text-xs">Highlighted cells show the best rating, the lowest monthly estimate and the most experience among selected tutors.</p>}
    </div>
  )
}
