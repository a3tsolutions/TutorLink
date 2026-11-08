import { Link } from 'react-router-dom'
import { Mail, MapPin, Phone } from 'lucide-react'
import { Logo } from '../branding/Logo'
import { BRAND } from '../../lib/brand'
import { apiIsLive } from '../../api'

const COLS = [
  { title: 'For parents', links: [['Find tutors', '/tutors'], ['Build my requirement', '/match'], ['Compare tutors', '/compare'], ['Tutors by area', '/localities']] },
  { title: 'For tutors', links: [['Become a tutor', '/become-a-tutor'], ['Tutor dashboard', '/dashboard/tutor'], ['Create an account', '/register']] },
  { title: 'Company', links: [['How it works', '/#how-it-works'], ['Questions', '/#faq'], [apiIsLive ? 'Admin console' : 'Admin (demo)', '/admin']] },
]

export function Footer() {
  return (
    <footer className="mt-24 bg-forest-deep text-sage">
      <div className="container-page grid gap-10 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo tone="dark" showTagline />
          <p className="mt-4 max-w-xs text-sm text-sage/85">Helping families in {BRAND.pilotArea} find home tutors who suit their child’s board, class and schedule.</p>
          <ul className="mt-5 space-y-2 text-sm">
            <li className="flex items-center gap-2"><MapPin className="size-4" aria-hidden /> Pilot area: {BRAND.pilotArea}</li>
            <li className="flex items-center gap-2"><Mail className="size-4" aria-hidden /> {BRAND.email}</li>
            <li className="flex items-center gap-2"><Phone className="size-4" aria-hidden /> {BRAND.phone} (placeholder)</li>
          </ul>
        </div>
        {COLS.map((c) => (
          <div key={c.title}>
            <h2 className="text-sm font-bold text-ivory">{c.title}</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {c.links.map(([label, to]) => <li key={to}><Link to={to} className="hover:text-ivory hover:underline">{label}</Link></li>)}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10">
        <p className="container-page py-5 text-xs text-sage/70">© {new Date().getFullYear()} {BRAND.name}{apiIsLive ? '.' : '. Demonstration build — all tutor profiles, reviews and activity are sample data.'}</p>
      </div>
    </footer>
  )
}
