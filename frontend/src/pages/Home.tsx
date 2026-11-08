import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BadgeCheck, BookOpenCheck, CalendarCheck2, Check, ClipboardList, Handshake, IndianRupee, MapPin, MessageSquareText, Plus, Search, ShieldCheck, Star, UserRoundCheck } from 'lucide-react'
import { SearchPanel } from '../components/search/SearchPanel'
import { TutorCard, TutorCardSkeleton } from '../components/tutor/TutorCard'
import { ButtonLink } from '../components/ui/Button'
import { SafeImage, useReveal } from '../components/ui/misc'
import { LogoMark } from '../components/branding/Logo'
import { apiIsLive } from '../api'
import { DEFAULT_FILTERS } from '../data/discovery'
import { gradeRange, lowestFee, type TutorModel } from '../data/tutorModel'
import { useReferenceData } from '../data/useReferenceData'
import { useTutorSearch } from '../data/useTutorSearch'
import { BRAND } from '../lib/brand'
import { feeText } from '../lib/format'

/** Home shows online-search tutors: online needs no locality, so one request covers the hero, featured tutors and board counts. */
const ONLINE_FILTERS = { ...DEFAULT_FILTERS, mode: 'online' as const }

const HERO_IMG = 'https://images.unsplash.com/photo-1588072432836-e10032774350?auto=format&fit=crop&w=1100&q=75'

/** Hero composition: photo, a tutor card and an accepted enquiry, joined by an animated dashed "link". */
function HeroVisual({ tutors }: { tutors: TutorModel[] | undefined }) {
  const t = tutors?.find((x) => x.avg_rating) ?? tutors?.[0]
  const fee = t && lowestFee(t)
  const fallback = <div className="ruled grid h-full w-full place-items-center bg-sage/50"><LogoMark size={140} /></div>
  return (
    <div className="relative mx-auto w-full max-w-[520px] rise-2">
      <div className="aspect-[4/5] overflow-hidden rounded-[28px_28px_28px_120px] bg-sage">
        <SafeImage src={HERO_IMG} alt="A tutor helping a young student with schoolwork at home" className="h-full w-full object-cover" fallback={fallback} />
      </div>
      <svg className="pointer-events-none absolute inset-0 hidden h-full w-full sm:block" viewBox="0 0 520 650" aria-hidden>
        <path className="draw" d="M70 110 C 10 260, 40 420, 300 560" fill="none" stroke="#D99B58" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <div className="float absolute -left-3 top-8 hidden items-center gap-2 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-bold text-forest-deep shadow-[var(--shadow-lift)] sm:flex">
        <span className="pulse-ring grid size-6 place-items-center rounded-full bg-forest text-ivory"><Check className="size-3.5" /></span>
        Enquiry accepted
      </div>
      {t && (
        <Link to={`/tutors/${t.tutor_id}`} className="ruled rise-3 card-hover absolute -bottom-8 right-2 w-[80%] max-w-xs rounded-xl border border-line bg-ivory p-4 sm:-right-6" style={{ boxShadow: 'var(--shadow-lift)' }}>
          <p className="text-xs font-bold text-amber-ink">Sample tutor in {t.service_areas[0]?.locality_name ?? 'Mumbai'}</p>
          <p className="wrap-safe mt-1 font-serif text-xl text-forest-deep">{t.full_name}</p>
          {t.hasSummary && <p className="wrap-safe text-sm">{t.subjects.map((s) => s.subject_name).join(' & ')} · {gradeRange(t.grades)}</p>}
          <p className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-forest">
            {fee && feeText(fee)}
            {t.avg_rating && <span className="inline-flex items-center gap-1 text-xs"><Star className="size-3.5 fill-amber stroke-amber" />{t.avg_rating.toFixed(1)}</span>}
          </p>
        </Link>
      )}
    </div>
  )
}

const STEPS = [
  { icon: Search, title: 'Tell us what your child needs', text: 'Board, class, subjects, and whether you want home or online lessons.' },
  { icon: ClipboardList, title: 'Compare published tutors', text: 'Every listed tutor has had their identity and qualification checked and their profile approved.' },
  { icon: MessageSquareText, title: 'Enquire and agree a trial', text: 'The tutor accepts or declines. You both confirm lessons, and only confirmed lessons can be reviewed.' },
]
const PROFILE_FACTS = [
  { icon: IndianRupee, title: 'Fees per subject and mode', text: 'Hourly, per session or monthly, listed separately for home and online lessons.' },
  { icon: BookOpenCheck, title: 'Boards and classes taught', text: 'CBSE, Maharashtra State Board, ICSE, IGCSE, IB or NIOS, with the exact classes.' },
  { icon: CalendarCheck2, title: 'Weekly availability', text: 'Real time slots for each day, so you can pick a time that works.' },
  { icon: ShieldCheck, title: 'Checked before publishing', text: 'Identity and qualification documents are approved by our team before a profile goes live.' },
]
const TRUST = [
  { icon: UserRoundCheck, text: 'Profiles are reviewed by an admin before they appear in search' },
  { icon: Handshake, text: 'Accepted tuition is cancelled only when both sides agree' },
  { icon: Star, text: 'Reviews come only from parents whose lessons were confirmed' },
]
const FAQ = [
  ['Which tutors appear in search?', 'Only published tutors with an active account. Publishing needs approved identity and qualification documents, an admin approval, a bio, offerings (board, class and subject), a teaching language and at least one active fee option.'],
  ['What does “Verified” mean?', 'The tutor’s latest identity and qualification documents were approved by our team. It confirms documents only and is not a rating of teaching quality.'],
  ['How are reviews protected?', 'A review can only be written for a lesson that the tutor and parent both confirmed and that is not under dispute. Admins can hide reviews that break the rules, with a recorded reason.'],
  ['Can I cancel after a tutor accepts?', 'Yes. Send a cancellation request from the enquiry. It takes effect when the tutor confirms it, so neither side is surprised.'],
  ['Which areas are covered?', `Home tuition is available in selected Mumbai and Thane neighbourhoods (the pilot starts in ${BRAND.pilotArea}). Choose your locality in search to see tutors who travel there. Online tutors teach anywhere.`],
]

function Faq() {
  const [open, setOpen] = useState<number | null>(0)
  return (
    <div className="divide-y divide-line border-y border-line">
      {FAQ.map(([q, a], i) => (
        <div key={q}>
          <h3>
            <button className="flex w-full items-center justify-between gap-4 py-4 text-left text-lg font-bold text-forest-deep" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
              {q}<span className={`grid size-7 shrink-0 place-items-center rounded-full border border-line text-forest transition-transform duration-300 ${open === i ? 'rotate-45 bg-sage' : ''}`} aria-hidden><Plus className="size-4" /></span>
            </button>
          </h3>
          <div className={`accordion ${open === i ? 'open' : ''}`}><div><p className="max-w-2xl pb-5">{a}</p></div></div>
        </div>
      ))}
    </div>
  )
}

export default function Home() {
  const { lookups: L } = useReferenceData()
  const ref = useReveal<HTMLDivElement>()
  const online = useTutorSearch(ONLINE_FILTERS)
  const tutors = online.tutors
  const firstLoad = !tutors && online.status !== 'error'
  const featured = [...(tutors ?? [])].sort((a, b) => (b.avg_rating ?? 0) - (a.avg_rating ?? 0) || b.experience_years - a.experience_years).slice(0, 3)

  return (
    <div ref={ref}>
      <section className="container-page grid items-center gap-14 pb-16 pt-10 lg:grid-cols-[1.1fr_1fr] lg:pt-16">
        <div className="rise">
          <p className="inline-flex items-center gap-2 rounded-full bg-sage/70 px-3 py-1 text-sm font-semibold text-forest">
            <MapPin className="size-4" aria-hidden /> Now piloting in {BRAND.pilotArea}
          </p>
          <h1 className="display mt-5 text-[2.75rem] leading-[1.02] sm:text-6xl lg:text-[4.6rem]">Great learning begins at home.</h1>
          <p className="mt-5 max-w-xl text-lg">{BRAND.name} links your family with a checked tutor for school and junior college classes (Standards 1–12), at your home, at the tutor’s home or online, at a time that suits you.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink to="/tutors" size="lg">Find my tutor</ButtonLink>
            <ButtonLink to="/become-a-tutor" variant="secondary" size="lg">Teach with {BRAND.name}</ButtonLink>
          </div>
        </div>
        <HeroVisual tutors={tutors} />
        <div className="mt-6 lg:col-span-2"><SearchPanel /></div>
      </section>

      <section className="container-page pb-16">
        <ul className="reveal grid gap-3 md:grid-cols-3">
          {TRUST.map((t) => (
            <li key={t.text} className="flex items-start gap-3 rounded-xl border border-line bg-white/70 p-4 text-sm font-semibold text-forest-deep">
              <t.icon className="mt-0.5 size-5 shrink-0 text-forest" aria-hidden />{t.text}
            </li>
          ))}
        </ul>
      </section>

      <section id="how-it-works" className="scroll-mt-20 bg-white py-20">
        <div className="container-page">
          <h2 className="reveal display max-w-xl text-4xl sm:text-5xl">From search to first lesson in three steps</h2>
          <ol className="mt-12 grid gap-8 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="reveal group relative border-t-2 border-line pt-6" style={{ transitionDelay: `${i * 120}ms` }}>
                <span aria-hidden className="absolute -top-0.5 left-0 h-0.5 w-0 bg-forest transition-[width] duration-700 group-[.is-visible]:w-full" />
                <span className="flex items-center gap-3"><span className="font-serif text-5xl text-amber">{i + 1}</span><s.icon className="size-6 text-forest" aria-hidden /></span>
                <h3 className="mt-3 text-xl font-bold">{s.title}</h3>
                <p className="mt-2">{s.text}</p>
              </li>
            ))}
          </ol>
          <div className="reveal mt-10 flex flex-wrap gap-3">
            <ButtonLink to="/match">Build my child’s requirement</ButtonLink>
            <ButtonLink to="/tutors" variant="ghost">Or browse tutors</ButtonLink>
          </div>
        </div>
      </section>

      <section className="container-page py-20">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
          <div className="reveal">
            <h2 className="display text-4xl">Every board your child might study</h2>
            <p className="mt-3 max-w-md">Filter tutors by the exact board and class. Tutors list only the boards they currently teach.</p>
            <ul className="mt-6 divide-y divide-line border-y border-line">
              {(L?.boards ?? []).map((b) => (
                <li key={b.board_id}>
                  <Link to={`/tutors?mode=online&board_id=${b.board_id}`} className="group flex items-center justify-between gap-4 py-4">
                    <span className="min-w-0 text-lg font-bold text-forest-deep transition-transform group-hover:translate-x-1">{b.board_name}</span>
                    {tutors?.some((t) => t.hasSummary) && !online.hasMore && <span className="shrink-0 text-sm font-bold text-forest">{tutors.filter((t) => t.boards.some((x) => x.board_id === b.board_id)).length} tutors</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="reveal">
            <h3 className="text-lg font-bold">Popular subjects</h3>
            <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(L?.subjects ?? []).map((s) => (
                <li key={s.subject_id} className="min-w-0"><Link to={`/tutors?mode=online&subject_id=${s.subject_id}`} className="press block truncate rounded-lg border border-line bg-white px-4 py-3 font-semibold text-forest-deep transition-colors hover:border-forest hover:bg-sage/40">{s.subject_name}</Link></li>
              ))}
            </ul>
            <Link to="/localities" className="card-hover mt-6 flex items-center justify-between gap-4 rounded-xl border border-transparent bg-sage/60 p-5 hover:bg-sage">
              <span className="min-w-0"><span className="block font-bold text-forest-deep">Explore tutors by neighbourhood</span><span className="text-sm">See which subjects home tutors cover in each part of the pilot area.</span></span>
              <MapPin className="size-6 shrink-0 text-forest" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <section className="bg-ivory-dim/60 py-20">
        <div className="container-page">
          <div className="reveal flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="display text-4xl">Highly rated tutors</h2>
              <p className="mt-2">{apiIsLive ? 'Ratings come only from confirmed lessons.' : 'Demonstration profiles. Ratings come only from confirmed lessons.'}</p>
            </div>
            <ButtonLink to="/tutors?mode=online" variant="secondary">See all tutors</ButtonLink>
          </div>
          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {firstLoad ? [0, 1, 2].map((i) => <TutorCardSkeleton key={i} />) : online.status === 'error' ? <p className="md:col-span-2 lg:col-span-3" role="alert">{online.error} <button className="font-semibold text-forest underline" onClick={online.refetch}>Try again</button></p> : featured.map((t) => <div key={t.tutor_id} className="rise grid"><TutorCard tutor={t} /></div>)}
          </div>
        </div>
      </section>

      <section className="container-page py-20">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.3fr] lg:items-start">
          <div className="reveal">
            <h2 className="display text-4xl">What you see on every tutor profile</h2>
            <p className="mt-3 max-w-md">A profile goes live only after it passes review, so what you read has been checked.</p>
            <div className="mt-6 flex items-start gap-3 rounded-xl border border-line bg-white p-4">
              <BadgeCheck className="mt-0.5 size-6 shrink-0 text-forest" aria-hidden />
              <p className="text-sm"><strong className="text-forest-deep">Our verification promise.</strong> “Verified” means identity and qualification documents were approved. It is never a guarantee of exam results.</p>
            </div>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {PROFILE_FACTS.map((f, i) => (
              <li key={f.title} className="reveal card-hover rounded-xl border border-line bg-white p-5" style={{ transitionDelay: `${i * 80}ms` }}>
                <span className="grid size-10 place-items-center rounded-lg bg-sage"><f.icon className="size-5 text-forest" aria-hidden /></span>
                <h3 className="mt-3 font-bold">{f.title}</h3>
                <p className="mt-1 text-sm">{f.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="container-page">
        <div className="reveal relative overflow-hidden rounded-2xl bg-forest px-6 py-14 text-sage sm:px-12">
          <LogoMark size={260} tone="dark" title="" className="pointer-events-none absolute -bottom-16 -right-10 opacity-10" />
          <div className="relative max-w-2xl">
            <h2 className="display text-4xl text-ivory sm:text-5xl">Teach the students in your neighbourhood</h2>
            <p className="mt-4 text-lg">Show families what you teach, where you travel, when you are free and what you charge. Enquiries come to you; you choose who to teach.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <ButtonLink to="/become-a-tutor" variant="amber" size="lg">Teach with {BRAND.name}</ButtonLink>
              <ButtonLink to="/dashboard/tutor" size="lg" className="bg-white/10 hover:bg-white/20">Preview the tutor dashboard</ButtonLink>
            </div>
          </div>
        </div>
      </section>

      <section id="faq" className="container-page scroll-mt-20 py-20">
        <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
          <h2 className="reveal display text-4xl">Questions parents ask</h2>
          <div className="reveal"><Faq /></div>
        </div>
      </section>
    </div>
  )
}
