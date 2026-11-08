import { useState, type ReactNode } from 'react'
import { NavLink, useSearchParams } from 'react-router-dom'
import { ChevronRight, GraduationCap, ShieldCheck, Users } from 'lucide-react'
import { apiIsLive } from '../../api'
import { DemoNote, Tabs } from '../ui/misc'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { TextArea } from '../ui/Field'

const ROLES = [
  { to: '/dashboard/parent', label: 'Parent', icon: Users },
  { to: '/dashboard/tutor', label: 'Tutor', icon: GraduationCap },
  { to: '/admin', label: 'Admin', icon: ShieldCheck },
]

/** Keeps the active tab in the URL (?tab=) so refresh and links work. Pass `valid` so an unknown ?tab= value falls back instead of showing a blank page. */
export function useTab<T extends string>(fallback: T, valid?: readonly T[]) {
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab')
  const tab = raw && (!valid || (valid as readonly string[]).includes(raw)) ? (raw as T) : fallback
  return [tab, (t: T) => setParams(t === fallback ? {} : { tab: t }, { replace: true })] as const
}

export function DashboardShell<T extends string>({ title, subtitle, aside, tabs, tab, onTab, children, banner }: {
  title: string; subtitle?: ReactNode; aside?: ReactNode; banner?: ReactNode
  tabs: { value: T; label: string; count?: number }[]; tab: T; onTab: (t: T) => void; children: ReactNode
}) {
  return (
    <div className="container-page py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {!apiIsLive && <>
          <nav aria-label="Demo dashboards" className="flex gap-1 rounded-xl border border-line bg-white p-1">
            {ROLES.map((r) => (
              <NavLink key={r.to} to={r.to} className={({ isActive }) => `press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${isActive ? 'bg-forest text-ivory' : 'text-forest hover:bg-sage/50'}`}>
                <r.icon className="size-4" aria-hidden />{r.label}
              </NavLink>
            ))}
          </nav>
          <div className="w-full min-w-0 sm:w-auto sm:max-w-md"><DemoNote>Sample dashboard. Use the Demo menu to switch which parent or tutor you act as.</DemoNote></div>
        </>}
      </div>

      <header className="mt-8 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="display wrap-safe text-4xl sm:text-5xl">{title}</h1>
          {subtitle && <div className="mt-1">{subtitle}</div>}
        </div>
        {aside}
      </header>
      {banner && <div className="mt-6">{banner}</div>}
      <div className="mt-6"><Tabs label="Dashboard sections" tabs={tabs} value={tab} onChange={onTab} /></div>
      <div key={tab} className="fade-in mt-6 min-w-0 space-y-8">{children}</div>
    </div>
  )
}

export function Panel({ title, action, children, sub }: { title: string; action?: ReactNode; children: ReactNode; sub?: string }) {
  return (
    <section>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0"><h2 className="text-xl font-bold">{title}</h2>{sub && <p className="text-sm">{sub}</p>}</div>{action}
      </div>
      {children}
    </section>
  )
}

export function Metric({ label, value, note, onClick }: { label: string; value: ReactNode; note?: string; onClick?: () => void }) {
  const body = (
    <>
      <p className="text-sm font-semibold">{label}</p>
      <p className="mt-1 text-3xl font-extrabold text-forest-deep">{value}</p>
      {note && <p className="text-xs">{note}</p>}
    </>
  )
  return onClick
    ? <button onClick={onClick} className="card-hover press rounded-xl border border-line bg-white p-4 text-left">{body}</button>
    : <div className="rounded-xl border border-line bg-white p-4">{body}</div>
}

/** A row that opens something, with badges for what needs attention. */
export function ActionRow({ title, meta, badges, onClick, right }: { title: ReactNode; meta?: ReactNode; badges?: string[]; onClick: () => void; right?: ReactNode }) {
  return (
    <li>
      <button onClick={onClick} className="card-hover group flex w-full min-w-0 items-center gap-3 rounded-xl border border-line bg-white p-4 text-left">
        <span className="min-w-0 flex-1">
          <span className="wrap-safe block font-bold text-forest-deep">{title}</span>
          {meta && <span className="wrap-safe block text-sm">{meta}</span>}
          {badges && badges.length > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-1.5">{badges.map((b) => <span key={b} className="inline-flex items-center gap-1 rounded-full bg-amber/20 px-2 py-0.5 text-[11px] font-bold text-amber-ink"><span className="size-1.5 rounded-full bg-amber" />{b}</span>)}</span>
          )}
        </span>
        {right}
        <ChevronRight className="size-5 shrink-0 text-body transition-transform group-hover:translate-x-1" aria-hidden />
      </button>
    </li>
  )
}

/** Asks for a reason before a moderation decision (reason required unless optional). `onSubmit` may be async: the dialog closes only when it resolves to anything but false, so a failed decision keeps the typed reason. */
export function ReasonDialog({ open, title, confirm, required, onClose, onSubmit, tone = 'danger' }: {
  open: boolean; title: string; confirm: string; required: boolean; onClose: () => void; onSubmit: (reason: string) => boolean | void | Promise<boolean | void>; tone?: 'danger' | 'primary'
}) {
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // Cancelling or closing clears the text, so a reason typed for one tutor or review is never carried into the next decision.
  // While the decision is being saved the dialog stays open (Escape, the backdrop and Cancel do nothing), so the person sees the outcome.
  const dismiss = () => { if (busy) return; setReason(''); setErr(''); onClose() }
  return (
    <Dialog open={open} onClose={dismiss} title={title}>
      <div className="space-y-4">
        <TextArea label={required ? 'Reason' : 'Note (optional)'} required={required} value={reason} onChange={(e) => setReason(e.target.value)} error={err} hint="Saved to the moderation history and shown to the tutor." />
        <div className="flex gap-2">
          <Button variant={tone} loading={busy} onClick={async () => {
            if (required && !reason.trim()) { setErr('A reason is required.'); return }
            setBusy(true)
            const ok = await onSubmit(reason)
            setBusy(false)
            if (ok !== false) { setReason(''); setErr(''); onClose() }
          }}>{confirm}</Button>
          <Button variant="ghost" disabled={busy} onClick={dismiss}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  )
}
