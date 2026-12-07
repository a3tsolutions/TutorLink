import { useMemo, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BadgeCheck, CalendarDays, GraduationCap, Languages, MapPin, School, ShieldAlert, Star, User, UserX } from 'lucide-react'
import { hhmm, idOrNull, isApiError, type Id, type PublicReview, type TeachingMode } from '../api'
import { useAuth } from '../auth/AuthProvider'
import { DAYS, DEFAULT_FILTERS, MODE_LABEL, TEACHING_MODES } from '../data/discovery'
import type { Requirement } from '../data/matchModel'
import { gradeRange, monthlyEstimate, toTutorModel, type TutorModel } from '../data/tutorModel'
import { useApiQuery } from '../data/useApiQuery'
import { useReferenceData } from '../data/useReferenceData'
import { useTutorSearch } from '../data/useTutorSearch'
import { useClientState } from '../state/ClientState'
import { FEE_UNIT_LABEL } from '../data/teaching'
import { ModeIcon } from '../components/ui/Mode'
import { BRAND } from '../lib/brand'
import { EnquiryForm } from '../components/forms/EnquiryForm'
import { EnquiryThreadDrawer } from '../components/enquiry/EnquiryThreadDrawer'
import { MatchPanel } from '../components/tutor/MatchPanel'
import { SaveButton, TutorCard } from '../components/tutor/TutorCard'
import { Button, ButtonLink } from '../components/ui/Button'
import { EmptyState, Rating, Stars, StatusPill, Tabs, VerifiedBadge } from '../components/ui/misc'
import { PhotoViewer } from '../components/ui/PhotoViewer'
import { formatDate, formatINR, timeLabel, years } from '../lib/format'

function Section({ title, children, icon }: { title: string; children: ReactNode; icon?: ReactNode }) {
  return <section className="border-t border-line py-7"><h2 className="mb-4 flex items-center gap-2 text-xl font-bold">{icon}{title}</h2>{children}</section>
}

const offers = (t: TutorModel, m: TeachingMode) => (m === 'home' ? t.offers_home_tuition : m === 'online' ? t.offers_online_tuition : t.offers_tutor_home_tuition)

function FeeTable({ t }: { t: TutorModel }) {
  const modes = TEACHING_MODES.filter((m) => t.fee_options.some((f) => f.teaching_mode === m))
  const [mode, setMode] = useState<TeachingMode>(modes[0] ?? 'home')
  const rows = t.fee_options.filter((f) => f.teaching_mode === mode)
  if (!modes.length) return <p>No active fees listed.</p>
  return (
    <div>
      {modes.length > 1 && <div className="mb-4 max-w-md"><Tabs label="Fee mode" value={mode} onChange={setMode} tabs={modes.map((m) => ({ value: m, label: MODE_LABEL[m] }))} /></div>}
      <ul key={mode} className="stagger grid gap-3 sm:grid-cols-2">
        {rows.map((f) => (
          <li key={f.fee_option_id} className="card-hover rounded-xl border border-line bg-white p-4">
            <p className="flex items-center gap-1.5 text-sm font-bold"><ModeIcon mode={mode} className="size-4 text-forest" />{f.subject_name}</p>
            <p className="mt-1 text-2xl font-extrabold text-forest-deep">{formatINR(f.amount_inr)}<span className="text-base font-semibold text-body"> / {FEE_UNIT_LABEL[f.fee_unit]}</span></p>
            {f.fee_unit !== 'monthly' && <p className="text-xs">≈ {formatINR(monthlyEstimate(f))} a month at 12 sessions</p>}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs">The final fee is agreed between you and the tutor.</p>
    </div>
  )
}

function WeekGrid({ t }: { t: TutorModel }) {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-4 xl:grid-cols-7">
      {DAYS.map((d, i) => {
        const slots = t.availability.filter((a) => a.day_of_week === i + 1)
        return (
          <li key={d} className={`flex items-start gap-3 rounded-xl border p-3 sm:flex-col sm:gap-2 ${slots.length ? 'border-sage-dim bg-sage/30' : 'border-line bg-white/60'}`}>
            <span className={`w-10 shrink-0 text-sm font-bold sm:w-auto ${slots.length ? 'text-forest-deep' : 'text-body/60'}`}>{d}</span>
            <span className="flex min-w-0 flex-wrap gap-1.5 sm:flex-col">
              {slots.length ? slots.map((s, k) => <span key={k} className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-forest-deep">{timeLabel(hhmm(s.start_time))}–{timeLabel(hhmm(s.end_time))}</span>)
                : <span className="text-xs text-body/60">Not available</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** `reviews` are the latest visible reviews returned with the profile (up to 10); `count` is the tutor's total. */
function Reviews({ reviews, avg, count }: { reviews: PublicReview[]; avg: number | null; count: number }) {
  if (!reviews.length) {
    // A count above zero with no listed reviews means they are not visible yet or were hidden; do not say there are none.
    return <p>{count > 0 ? `${count} ${count === 1 ? 'review is' : 'reviews are'} recorded, but none can be shown right now.` : 'No reviews yet. Reviews appear after a parent and tutor both confirm a lesson.'}</p>
  }
  return (
    <div className="grid gap-6 md:grid-cols-[200px_1fr]">
      <div>
        <p className="font-serif text-5xl text-forest-deep">{avg !== null ? avg.toFixed(1) : '—'}</p>
        <Stars value={avg ?? 0} size={16} />
        <p className="mt-1 text-sm">{count} {count === 1 ? 'review' : 'reviews'}{count > reviews.length && ` · showing the latest ${reviews.length}`}</p>
        <ul className="mt-3 space-y-1">
          {[5, 4, 3, 2, 1].map((s) => {
            const n = reviews.filter((r) => r.rating === s).length
            return (
              <li key={s} className="flex items-center gap-2 text-xs font-semibold">
                <span className="w-3">{s}</span><Star className="size-3 fill-amber stroke-amber" aria-hidden />
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ivory-dim"><span className="block h-full rounded-full bg-amber transition-[width] duration-700" style={{ width: `${(n / reviews.length) * 100}%` }} /></span>
                <span className="w-3 text-right">{n}</span>
              </li>
            )
          })}
        </ul>
      </div>
      <ul className="grid gap-3">
        {reviews.map((r) => (
          <li key={r.review_id} className="rounded-xl border border-line bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2"><Stars value={r.rating} /><span className="text-xs">{formatDate(r.created_at)} · verified lesson</span></div>
            {r.review_text && <p className="wrap-safe mt-2 font-serif text-lg leading-snug text-forest-deep">“{r.review_text}”</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One place a tutor teaches in: Service Area as the heading, then the Locality and the Specific Area / Landmark on their own lines. */
function PlaceCard({ place }: { place: { service_area: string; locality_name?: string | null; specific_area?: string | null } }) {
  const landmark = place.specific_area?.trim()
  return (
    <li className="min-w-[11rem] max-w-full rounded-xl border border-line bg-white py-3.5 pl-3.5 pr-6">
      <p className="wrap-safe font-bold text-forest-deep">{place.service_area}</p>
      {place.locality_name && <p className="wrap-safe mt-0.5 text-sm font-semibold">{place.locality_name}</p>}
      {landmark && <p className="wrap-safe mt-1 flex items-start gap-1.5 text-sm"><MapPin className="mt-[3px] size-3.5 shrink-0 text-forest" aria-hidden />{landmark}</p>}
    </li>
  )
}

export default function TutorProfile() {
  const { id = '' } = useParams()
  const tid = idOrNull(id)
  const [params] = useSearchParams()
  const { user } = useAuth()
  const { compare, toggleCompare, prefs } = useClientState()
  const ref = useReferenceData()
  const L = ref.lookups
  // Resolves null when the tutor is not published (not_found); other failures are errors.
  const q = useApiQuery(async (api) => {
    if (!tid) return null
    try { return await api.discovery.profile(tid) } catch (e) {
      if (isApiError(e) && e.kind === 'not_found') return null
      throw e
    }
  }, [tid], { enabled: !!tid })
  const p = q.data
  const t = useMemo(() => (p && L ? toTutorModel(p, L) : undefined), [p, L])

  const parentData = user?.role === 'parent'
  const students = useApiQuery((a) => a.parent.students(), [], { enabled: parentData })
  const [studentId, setStudentId] = useState<Id | null>(null)
  const [openEnquiry, setOpenEnquiry] = useState<Id | null>(null)

  // Similar tutors: same first subject, in the visitor's preferred way of learning (online when no locality is saved).
  const subjectId = t?.subjects[0]?.subject_id ?? null
  const similarFilters = useMemo(() => {
    if (!subjectId) return DEFAULT_FILTERS
    const usable = prefs.mode === 'online' || !!prefs.locality_id
    return { ...DEFAULT_FILTERS, mode: usable ? prefs.mode : ('online' as const), locality_id: usable && prefs.mode !== 'online' ? prefs.locality_id : null, subject_id: subjectId }
  }, [subjectId, prefs.mode, prefs.locality_id])
  const similar = useTutorSearch(similarFilters)

  const preview = params.get('preview') === '1'
  if (!tid || p === null) {
    return (
      <div className="container-page py-16">
        <EmptyState icon={<UserX className="size-6" />} title="This tutor profile isn’t available" action={<ButtonLink to="/tutors">Browse tutors</ButtonLink>}>
          {preview
            ? 'Only published tutors with an active account can be shown on this page. To see an unpublished profile as parents will, use “Preview profile” in your tutor dashboard.'
            : 'Only published tutors with an active account are shown. The profile may be under review or the link may be wrong.'}
        </EmptyState>
      </div>
    )
  }
  if (q.status === 'error' || (ref.status === 'error' && !L)) {
    return (
      <div className="container-page py-16">
        <EmptyState icon={<UserX className="size-6" />} title="We couldn’t load this profile" action={<Button onClick={q.status === 'error' ? q.refetch : ref.refetch}>Try again</Button>}>
          {q.error ?? ref.error ?? 'Something went wrong. Please try again.'}
        </EmptyState>
      </div>
    )
  }
  if (!t || !p) return <div className="container-page py-16" aria-busy="true"><div className="skeleton h-10 w-1/3" /><div className="skeleton mt-4 h-4 w-1/2" /></div>

  const showVerification = p.identity_status !== undefined || p.qualification_status !== undefined
  const student = students.data?.find((s) => s.student_id === studentId) ?? students.data?.[0]
  const requirement: Requirement | undefined = student && {
    board_id: student.board_id, grade_id: student.grade_id, mode: prefs.mode, locality_id: prefs.locality_id, budget: prefs.budget,
    subject_ids: student.required_subject_ids,
  }
  const related = (similar.tutors ?? []).filter((o) => o.tutor_id !== t.tutor_id).slice(0, 3)
  const inCompare = compare.includes(t.tutor_id)

  return (
    <div className="container-page py-8">
      <Link to="/tutors" className="group inline-flex items-center gap-1.5 text-sm font-semibold text-forest hover:underline"><ArrowLeft className="size-4 transition-transform group-hover:-translate-x-1" /> All tutors</Link>

      <header className="mt-5 grid gap-6 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center">
        <PhotoViewer name={t.full_name} size={104} src={t.photo_url} />
        <div className="min-w-0">
          <h1 className="display wrap-safe text-4xl sm:text-5xl">{t.full_name}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm font-semibold text-forest-deep">
            <Rating avg={t.avg_rating} count={t.review_count} />
            <span className="inline-flex items-center gap-1.5"><GraduationCap className="size-4 text-forest" />{years(t.experience_years)} experience</span>
            {t.gender && <span className="inline-flex items-center gap-1.5"><User className="size-4 text-forest" aria-hidden />{t.gender}</span>}
            {t.verified && <VerifiedBadge />}
          </p>
          <p className="mt-2 flex flex-wrap gap-1.5">
            {TEACHING_MODES.filter((m) => offers(t, m)).map((m) => <span key={m} className="chip"><ModeIcon mode={m} className="size-3" />{MODE_LABEL[m]}</span>)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SaveButton id={t.tutor_id} name={t.full_name} withLabel />
          <Button variant={inCompare ? 'primary' : 'secondary'} onClick={() => toggleCompare(t.tutor_id)} aria-pressed={inCompare}>
            {inCompare ? 'In comparison' : 'Add to compare'}
          </Button>
        </div>
      </header>

      <div className="mt-6 grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">
          <Section title="About">
            <p className="max-w-2xl text-[17px]">{t.bio ?? 'This tutor has not added a bio yet.'}</p>
            <h3 className="mt-5 font-bold">Qualifications</h3>
            <p className="mt-1">{t.qualifications_summary}</p>
          </Section>

          <Section title="What they teach">
            <dl className="grid gap-5 sm:grid-cols-3">
              <div className="min-w-0"><dt className="text-sm font-bold text-body">Subjects</dt><dd className="mt-1.5 flex flex-wrap gap-1.5">{t.subjects.map((s) => <span key={s.subject_id} className="chip">{s.subject_name}</span>)}</dd></div>
              <div className="min-w-0"><dt className="text-sm font-bold text-body">Boards</dt><dd className="mt-1.5 flex flex-wrap gap-1.5">{t.boards.map((b) => <span key={b.board_id} className="chip">{b.board_name}</span>)}</dd></div>
              <div className="min-w-0"><dt className="text-sm font-bold text-body">Classes</dt><dd className="mt-1.5 font-semibold text-forest-deep">{gradeRange(t.grades)}</dd></div>
            </dl>
            {t.offeringsUnresolved > 0 && <p className="mt-3 text-xs">Some listed classes or subjects could not be matched to the current options and are not shown.</p>}
          </Section>

          <Section title="Fees"><FeeTable t={t} /></Section>

          <Section title="Weekly availability" icon={<CalendarDays className="size-5 text-forest" />}>
            <WeekGrid t={t} />
            <p className="mt-2 text-xs">Times are in {p.time_zone === 'Asia/Kolkata' ? 'India Standard Time' : p.time_zone}.</p>
          </Section>

          <Section title="Areas and languages">
            <div className="space-y-6">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-bold"><MapPin className="size-4 text-forest" />Travels to</p>
                {t.offers_home_tuition && t.student_home_areas.length > 0
                  ? <ul className="mt-2 flex flex-wrap gap-3">{t.student_home_areas.map((a) => <PlaceCard key={a.service_area} place={a} />)}</ul>
                  : <p className="wrap-safe mt-1">{t.offers_home_tuition ? '—' : 'Doesn’t travel to students'}</p>}
              </div>
              <div className="grid gap-6 sm:grid-cols-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-bold"><School className="size-4 text-forest" />Teaches at own home</p>
                  {t.tutor_home_area ? <ul className="mt-2 flex"><PlaceCard place={t.tutor_home_area} /></ul> : <p className="wrap-safe mt-1">No</p>}
                </div>
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-bold"><Languages className="size-4 text-forest" />Teaches in</p>
                  <p className="wrap-safe mt-1">{t.languages.join(', ') || '—'}</p>
                </div>
              </div>
            </div>
          </Section>

          {showVerification && (
            <Section title="Verification">
              <ul className="grid gap-3 sm:grid-cols-2">
                {([['Identity document', p.identity_status], ['Qualification document', p.qualification_status]] as const).map(([label, s]) => (
                  <li key={label} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white p-4">
                    <span className="flex items-center gap-2 font-semibold text-forest-deep">{s === 'approved' ? <BadgeCheck className="size-5 text-forest" /> : <ShieldAlert className="size-5 text-amber-ink" />}{label}</span>
                    <StatusPill status={s ?? 'pending'} />
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm">Documents are reviewed by the {BRAND.name} team. Verification confirms documents, not teaching quality.</p>
            </Section>
          )}

          <Section title="Reviews"><Reviews reviews={p.recent_reviews} avg={t.avg_rating} count={t.review_count} /></Section>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start">
          {requirement && student ? (
            <div className="space-y-2">
              {(students.data?.length ?? 0) > 1 && (
                <label className="flex items-center justify-between gap-2 text-sm font-semibold">Match for
                  <select className="input w-auto py-1 text-sm" value={student.student_id} onChange={(e) => setStudentId(e.target.value)}>
                    {students.data?.map((s) => <option key={s.student_id} value={s.student_id}>{s.student_name ?? `Student ${s.student_id}`}</option>)}
                  </select>
                </label>
              )}
              <MatchPanel tutor={t} requirement={requirement} title={`How ${t.full_name.split(' ')[0]} fits ${student.student_name ?? 'your child'}`} />
            </div>
          ) : parentData && students.status === 'error' ? (
            <div role="alert" className="rounded-xl border border-dashed border-danger/40 p-4 text-sm">
              <p className="font-semibold text-danger">We couldn’t load your students, so the match score is not shown.</p>
              <p className="mt-1">{students.error}</p>
              <Button className="mt-3" size="sm" variant="secondary" onClick={students.refetch}>Try again</Button>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-sage-dim p-4 text-sm">Add your child’s details to see how well this tutor fits. <Link to="/match" className="font-bold text-forest underline">Build requirement</Link></div>
          )}
          <div className="card scroll-mt-24 p-5" id="enquire">
            <h2 className="mb-4 text-lg font-bold">Enquire with {t.full_name.split(' ')[0]}</h2>
            <EnquiryForm tutor={t} onOpenEnquiry={setOpenEnquiry} />
          </div>
        </aside>
      </div>

      {compare.length === 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-line bg-ivory/95 px-4 py-3 backdrop-blur lg:hidden">
          <Rating avg={t.avg_rating} count={t.review_count} />
          <a href="#enquire" className="press rounded-lg bg-forest px-5 py-2.5 font-bold text-ivory" onClick={(e) => { e.preventDefault(); document.getElementById('enquire')?.scrollIntoView({ behavior: 'smooth' }) }}>Enquire</a>
        </div>
      )}

      {related.length > 0 && (
        <section className="mt-14">
          <h2 className="display text-3xl">Similar tutors</h2>
          <div className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{related.map((r) => <TutorCard key={r.tutor_id} tutor={r} />)}</div>
        </section>
      )}
      {openEnquiry != null && <EnquiryThreadDrawer enquiryId={openEnquiry} onClose={() => setOpenEnquiry(null)} />}
    </div>
  )
}
