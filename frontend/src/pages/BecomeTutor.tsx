import { BadgeCheck, CalendarCheck2, FileCheck2, House, Inbox, Star, UserRoundPen } from 'lucide-react'
import { TutorSignupForm } from '../components/forms/TutorSignupForm'
import { ButtonLink } from '../components/ui/Button'
import { useReveal } from '../components/ui/misc'
import { BRAND } from '../lib/brand'

const BENEFITS = [
  { icon: House, title: 'Students near you, or online', text: 'Families search by neighbourhood for home lessons, or anywhere for online lessons.' },
  { icon: Inbox, title: 'Enquiries with context', text: 'Each enquiry names the student, board, class and subjects. You accept, decline or reply.' },
  { icon: CalendarCheck2, title: 'Your hours, your fees', text: 'Set fees per subject and mode, and weekly time slots that never overlap.' },
  { icon: Star, title: 'Fair reviews', text: 'Only parents whose lessons you both confirmed can review you. You can dispute a report.' },
]
const STEPS = [
  { icon: UserRoundPen, title: 'Create your profile', text: 'Subjects, boards, classes, areas, languages, fees and availability.' },
  { icon: FileCheck2, title: 'Upload two documents', text: 'Identity and highest qualification. Our team approves each one.' },
  { icon: BadgeCheck, title: 'Admin review, then publish', text: 'Once approved, your profile appears in search and parents can enquire.' },
]

export default function BecomeTutor() {
  const ref = useReveal<HTMLDivElement>()
  return (
    <div ref={ref}>
      <section className="bg-forest text-sage">
        <div className="container-page grid gap-10 py-16 lg:grid-cols-[1.1fr_1fr] lg:py-20">
          <div className="rise">
            <h1 className="display text-5xl text-ivory sm:text-6xl">Teach the families in your neighbourhood.</h1>
            <p className="mt-5 max-w-xl text-lg">{BRAND.name} helps parents in {BRAND.serviceArea} find tutors who teach their child’s board and class. Create a profile and let the right students find you.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <ButtonLink to="#apply" variant="amber" size="lg" onClick={(e) => { e.preventDefault(); document.getElementById('apply')?.scrollIntoView({ behavior: 'smooth' }) }}>Create my profile</ButtonLink>
              <ButtonLink to="/dashboard/tutor" size="lg" className="bg-white/10 hover:bg-white/20">See the tutor dashboard</ButtonLink>
            </div>
          </div>
          <ul className="stagger grid gap-3 self-end sm:grid-cols-2">
            {BENEFITS.map((b) => (
              <li key={b.title} className="rounded-xl bg-white/5 p-5 transition-colors hover:bg-white/10">
                <b.icon className="size-6 text-amber" aria-hidden />
                <h2 className="mt-3 font-bold text-ivory">{b.title}</h2><p className="mt-1 text-sm">{b.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="container-page py-16">
        <h2 className="reveal display text-4xl">How your profile goes live</h2>
        <ol className="mt-8 grid gap-6 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="reveal flex gap-4" style={{ transitionDelay: `${i * 120}ms` }}>
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-sage font-bold text-forest">{i + 1}</span>
              <div className="min-w-0"><h3 className="font-bold">{s.title}</h3><p className="mt-1 text-sm">{s.text}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section id="apply" className="container-page scroll-mt-20">
        <div className="card mx-auto max-w-3xl p-6 sm:p-10">
          <h2 className="display text-3xl">Create your tutor profile</h2>
          <p className="mb-8 mt-1">Fields marked * are required to publish.</p>
          <TutorSignupForm />
        </div>
      </section>
    </div>
  )
}
