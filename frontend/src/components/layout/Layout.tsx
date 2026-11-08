import { useEffect } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { AlertCircle, CheckCircle2, GitCompare, Info, X } from 'lucide-react'
import { Navbar } from './Navbar'
import { Footer } from './Footer'
import { ButtonLink } from '../ui/Button'
import type { Id } from '../../api'
import { useCompareTutors } from '../../data/useTutorSearch'
import { useClientState } from '../../state/ClientState'

function ScrollManager() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (hash) {
      const t = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }), 60)
      return () => clearTimeout(t)
    }
    window.scrollTo(0, 0)
  }, [pathname, hash])
  return null
}

function CompareTray() {
  const { compare } = useClientState()
  const { pathname } = useLocation()
  if (!compare.length || pathname === '/compare') return null
  return <CompareTrayBar />
}

function CompareTrayBar() {
  const { compare, toggleCompare } = useClientState()
  const { tutors } = useCompareTutors()
  const nameOf = (id: Id) => tutors?.find((t) => t.tutor_id === id)?.full_name ?? 'Tutor'
  return (
    <div className="rise fixed inset-x-0 bottom-3 z-30 px-3">
      <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2 rounded-xl bg-forest-deep p-2.5 pl-4 text-ivory" style={{ boxShadow: 'var(--shadow-lift)' }}>
        <GitCompare className="size-4 text-amber" aria-hidden />
        <span className="text-sm font-semibold">Compare</span>
        <ul className="flex flex-1 flex-wrap gap-1.5">
          {compare.map((id) => (
            <li key={id} className="inline-flex items-center gap-1 rounded-full bg-white/10 py-0.5 pl-2.5 pr-1 text-xs font-semibold">
              <span className="max-w-[9rem] truncate">{nameOf(id)}</span>
              <button onClick={() => toggleCompare(id)} className="rounded-full p-0.5 hover:bg-white/20" aria-label={`Remove ${nameOf(id)} from comparison`}><X className="size-3" /></button>
            </li>
          ))}
        </ul>
        <ButtonLink to="/compare" variant="amber" size="sm">Compare {compare.length}</ButtonLink>
      </div>
    </div>
  )
}

const TOAST_ICON = { success: CheckCircle2, error: AlertCircle, info: Info }
const TOAST_TONE = { success: 'bg-forest-deep text-ivory', error: 'bg-danger text-white', info: 'bg-white text-forest-deep border border-line' }

function Toasts() {
  const { toasts } = useClientState()
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 top-20 z-[60] flex w-[min(92vw,360px)] flex-col gap-2">
      {toasts.map((t) => {
        const Icon = TOAST_ICON[t.kind]
        return (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className={`toast-in relative overflow-hidden rounded-xl px-4 py-3 text-sm font-semibold shadow-[var(--shadow-lift)] ${TOAST_TONE[t.kind]}`}>
            <span className="flex items-start gap-2.5"><Icon className="mt-px size-[18px] shrink-0" aria-hidden /><span className="wrap-safe">{t.text}</span></span>
            <span aria-hidden className={`toast-bar absolute inset-x-0 bottom-0 h-0.5 ${t.kind === 'info' ? 'bg-amber' : 'bg-white/40'}`} />
          </div>
        )
      })}
    </div>
  )
}

export function Layout() {
  const { pathname } = useLocation()
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:font-semibold">Skip to content</a>
      <ScrollManager />
      <Navbar />
      <main id="main" className="flex-1">
        <div key={pathname} className="fade-in"><Outlet /></div>
      </main>
      <Footer />
      <CompareTray />
      <Toasts />
    </div>
  )
}

export function NotFound() {
  return (
    <div className="container-page py-24 text-center">
      <p className="display text-6xl">404</p>
      <h1 className="mt-3 text-2xl font-bold">This page isn’t here</h1>
      <p className="mt-2">The link may be old or mistyped.</p>
      <div className="mt-6 flex justify-center gap-3"><ButtonLink to="/">Go home</ButtonLink><Link to="/tutors" className="px-3 py-2.5 font-semibold text-forest underline">Find tutors</Link></div>
    </div>
  )
}
