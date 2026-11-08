import { lazy, Suspense, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Heart, Menu } from 'lucide-react'
import { Logo } from '../branding/Logo'
import { Button, ButtonLink } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { useClientState } from '../../state/ClientState'
import { BRAND } from '../../lib/brand'
import { apiIsLive, userMessage } from '../../api'
import { homeFor, useAuth } from '../../auth/AuthProvider'

const DemoIndicator = lazy(() => import('./DemoIndicator').then((module) => ({ default: module.DemoIndicator })))

const LINKS = [
  { to: '/tutors', label: 'Find Tutors' },
  { to: '/#how-it-works', label: 'How It Works' },
  { to: '/become-a-tutor', label: 'Become a Tutor' },
]
const MORE = [
  { to: '/match', label: 'Build my child’s requirement' },
  { to: '/compare', label: 'Compare tutors' },
  { to: '/localities', label: 'Tutors by neighbourhood' },
]
const DASH = [
  { to: '/dashboard/parent', label: 'Parent dashboard' },
  { to: '/dashboard/tutor', label: 'Tutor dashboard' },
  { to: '/admin', label: 'Admin console' },
]

export function Navbar() {
  const [open, setOpen] = useState(false)
  const { saved, notify } = useClientState()
  const { user, logout } = useAuth()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `relative rounded-lg px-3 py-2 text-[15px] font-semibold transition-colors after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:origin-left after:rounded-full after:bg-amber after:transition-transform after:duration-300 ${isActive && pathname !== '/' ? 'text-forest-deep after:scale-x-100' : 'text-body hover:text-forest-deep after:scale-x-0 hover:after:scale-x-100'}`

  // Demo mode: the old "demo views" shortcuts. API mode: only the signed-in person's own dashboard.
  const dashLinks = apiIsLive ? (user ? [{ to: homeFor(user.role), label: 'My dashboard' }] : []) : DASH
  // Saved tutors are a per-browser shortlist (ClientState) that needs no account, so the heart is shown to everyone and opens the public /saved page.
  const signOut = () => { setOpen(false); logout().then(() => nav('/')).catch((e: unknown) => notify(userMessage(e), 'error')) }

  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-ivory/90 backdrop-blur-md">
      <nav className="container-page flex h-16 items-center justify-between gap-3" aria-label="Main">
        <div className="flex min-w-0 items-center gap-2">
          <Link to="/" aria-label={`${BRAND.name} home`} className="rounded-lg"><Logo /></Link>
          {!apiIsLive && <Suspense fallback={null}><DemoIndicator /></Suspense>}
        </div>
        <div className="hidden items-center gap-1 md:flex">
          {LINKS.map((l) => <NavLink key={l.to} to={l.to} className={linkCls}>{l.label}</NavLink>)}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link to="/saved" className="press relative rounded-lg p-2 text-forest hover:bg-sage/60" aria-label={`Saved tutors (${saved.length})`}>
            <Heart className={`size-5 ${saved.length ? 'fill-amber/80 stroke-amber-ink' : ''}`} />
            {saved.length > 0 && <span key={saved.length} className="pop absolute -right-0.5 -top-0.5 grid size-[18px] place-items-center rounded-full bg-amber text-[10px] font-bold text-forest-deep">{saved.length}</span>}
          </Link>
          {apiIsLive && user ? (
            <>
              <span className="hidden sm:block"><ButtonLink to={homeFor(user.role)} variant="secondary" size="sm">My dashboard</ButtonLink></span>
              <span className="hidden sm:block"><Button variant="ghost" size="sm" onClick={signOut}>Log out</Button></span>
            </>
          ) : (
            <span className="hidden sm:block"><ButtonLink to="/login" variant="secondary" size="sm">Log in</ButtonLink></span>
          )}
          <span className="hidden lg:block"><ButtonLink to="/tutors" size="sm">Find my tutor</ButtonLink></span>
          <button className="press rounded-lg p-2 text-forest hover:bg-sage/60 md:hidden" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}>
            <Menu className="size-6" />
          </button>
        </div>
      </nav>
      <Dialog open={open} onClose={() => setOpen(false)} title="Menu" side="left">
        <div className="stagger flex flex-col gap-1" onClick={(e) => (e.target as HTMLElement).closest('a') && setOpen(false)}>
          {[...LINKS, ...MORE].map((l) => <Link key={l.to} to={l.to} className="rounded-lg px-3 py-3 text-base font-semibold text-forest-deep hover:bg-sage/60">{l.label}</Link>)}
          {dashLinks.length > 0 && <hr className="my-3 border-line" />}
          {dashLinks.length > 0 && <p className="px-3 text-xs font-bold text-body">{apiIsLive ? 'Your account' : 'Demo views'}</p>}
          {dashLinks.map((l) => <Link key={l.to} to={l.to} className="rounded-lg px-3 py-2.5 font-semibold text-forest hover:bg-sage/60">{l.label}</Link>)}
          <div className="mt-4 grid gap-2">
            {apiIsLive && user ? <Button variant="secondary" onClick={signOut}>Log out</Button> : <ButtonLink to="/login" variant="secondary">Log in</ButtonLink>}
            <ButtonLink to="/tutors">Find my tutor</ButtonLink>
          </div>
        </div>
      </Dialog>
    </header>
  )
}
