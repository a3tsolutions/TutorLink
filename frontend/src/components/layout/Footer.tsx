import { Link } from 'react-router-dom'
import { Mail, MapPin, Phone } from 'lucide-react'
import { Logo } from '../branding/Logo'
import { BRAND } from '../../lib/brand'
import { apiIsLive } from '../../api'

const COLS = [
  {
    title: 'For parents',
    links: [
      ['Find tutors', '/tutors'],
      ['Build my requirement', '/match'],
      ['Compare tutors', '/compare'],
      ['Tutors by area', '/localities'],
    ],
  },
  {
    title: 'For tutors',
    links: [
      ['Become a tutor', '/become-a-tutor'],
      ['Tutor dashboard', '/dashboard/tutor'],
      ['Create an account', '/register'],
    ],
  },
  {
    title: 'Company',
    links: [
      ['How it works', '/#how-it-works'],
      ['Questions', '/#faq'],
    ],
  },
]

const EMAIL = 'a3tsolutions01@gmail.com'
const PHONE = '+918976121102'

export function Footer() {
  return (
    <footer className="mt-24 bg-forest-deep text-sage">
      <div className="container-page grid gap-10 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo tone="dark" showTagline />

          <p className="mt-4 max-w-xs text-sm text-sage/85">
            Helping families across Mumbai and Thane find home tutors who
            suit their child’s board, class and schedule.
          </p>

          <ul className="mt-5 space-y-2 text-sm">
            <li className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" aria-hidden />
              <span>Service areas: Mumbai and Thane</span>
            </li>

            <li className="flex items-center gap-2">
              <Mail className="size-4 shrink-0" aria-hidden />
              <a
                href={`https://mail.google.com/mail/?view=cm&fs=1&to=${EMAIL}`}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all hover:text-ivory hover:underline"
                aria-label={`Compose an email to ${EMAIL} in Gmail`}
              >
                {EMAIL}
              </a>
            </li>

            <li className="flex items-center gap-2">
              <Phone className="size-4 shrink-0" aria-hidden />
              <a
                href={`tel:${PHONE}`}
                className="hover:text-ivory hover:underline"
                aria-label="Call TutorLink"
              >
                +91 89761 21102
              </a>
            </li>
          </ul>
        </div>

        {COLS.map((c) => (
          <div key={c.title}>
            <h2 className="text-sm font-bold text-ivory">
              {c.title}
            </h2>

            <ul className="mt-3 space-y-2 text-sm">
              {c.links.map(([label, to]) => (
                <li key={to}>
                  <Link
                    to={to}
                    className="hover:text-ivory hover:underline"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="border-t border-white/10">
        <p className="container-page py-5 text-xs text-sage/70">
          © {new Date().getFullYear()} {BRAND.name}
          {apiIsLive
            ? '.'
            : '. Demonstration build — all tutor profiles, reviews and activity are sample data.'}
        </p>
      </div>
    </footer>
  )
}