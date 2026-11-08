import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BadgeCheck, Star } from 'lucide-react'
import { initials } from '../../lib/format'

const AVATAR_TONES = ['bg-sage text-forest', 'bg-amber/30 text-amber-ink', 'bg-forest text-ivory', 'bg-ivory-dim text-forest-deep']

/**
 * photo_url is typed in by the tutor, so it is untrusted: only http(s), root-relative and data:image URLs are used, anything else falls back to
 * initials. No referrer is sent, so the address of the TutorLink page being viewed is not leaked to whatever host serves the picture.
 */
const safePhotoSrc = (src?: string | null): string | null => {
  const s = src?.trim()
  return s && /^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(s) ? s : null
}

/** Photo when photo_url loads, otherwise initials. */
export function Avatar({ name, size = 56, src }: { name: string; size?: number; src?: string | null }) {
  const [failed, setFailed] = useState(false)
  const tone = AVATAR_TONES[name.length % AVATAR_TONES.length]
  const photo = safePhotoSrc(src)
  if (photo && !failed) return <img src={photo} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setFailed(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  return (
    <span aria-hidden className={`inline-grid shrink-0 place-items-center rounded-full font-serif ${tone}`} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  )
}

export function VerifiedBadge({ small }: { small?: boolean }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 font-semibold text-forest ${small ? 'text-xs' : 'text-sm'}`} title="Identity and qualification documents approved">
      <BadgeCheck className={small ? 'size-3.5' : 'size-4'} aria-hidden /> Verified
    </span>
  )
}

const PILL: Record<string, string> = {
  good: 'bg-sage text-forest', wait: 'bg-amber/25 text-amber-ink', neutral: 'bg-ivory-dim text-forest-deep', bad: 'bg-danger/10 text-danger', muted: 'bg-ivory-dim text-body',
}
const STATUS_TONE: Record<string, keyof typeof PILL> = {
  published: 'good', approved: 'good', Accepted: 'good', Confirmed: 'good', Completed: 'good', Active: 'good', visible: 'good', active: 'good', Resolved: 'good',
  pending_review: 'wait', pending: 'wait', Pending: 'wait', Scheduled: 'wait', 'Not Started': 'wait', 'Not Scheduled': 'wait', changes_requested: 'wait', Disputed: 'bad',
  draft: 'neutral', Closed: 'muted', Stopped: 'muted', 'Not Held': 'muted',
  rejected: 'bad', Rejected: 'bad', Declined: 'bad', Cancelled: 'bad', suspended: 'bad', hidden: 'bad',
}
const STATUS_LABEL: Record<string, string> = { pending_review: 'Pending review', changes_requested: 'Changes requested' }
export const statusLabel = (s: string) => STATUS_LABEL[s] ?? s.charAt(0).toUpperCase() + s.slice(1)

export function StatusPill({ status }: { status: string }) {
  return <span className={`inline-flex shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ${PILL[STATUS_TONE[status] ?? 'neutral']}`}>{statusLabel(status)}</span>
}

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} aria-hidden style={{ width: size, height: size }} className={i <= Math.round(value) ? 'fill-amber stroke-amber' : 'stroke-line fill-ivory-dim'} />
      ))}
    </span>
  )
}

export function Rating({ avg, count }: { avg: number | null; count: number }) {
  if (avg == null) return <span className="text-xs font-semibold text-body/80">No reviews yet</span>
  return <span className="inline-flex items-center gap-1.5 text-sm font-bold text-forest-deep"><Stars value={avg} />{avg.toFixed(1)} <span className="font-medium text-body">({count})</span></span>
}

export function StarInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [hover, setHover] = useState(0)
  const labels = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent']
  return (
    <fieldset>
      <legend className="label">Your rating</legend>
      <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((i) => (
          <label key={i} className="cursor-pointer rounded-md p-0.5 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber" onMouseEnter={() => setHover(i)}>
            <input type="radio" name="rating" className="sr-only" checked={value === i} onChange={() => onChange(i)} aria-label={`${i} star${i > 1 ? 's' : ''}`} />
            <Star className={`size-7 transition-transform duration-150 ${i <= (hover || value) ? 'scale-110 fill-amber stroke-amber' : 'fill-ivory-dim stroke-line'}`} aria-hidden />
          </label>
        ))}
        <span className="ml-2 text-sm font-semibold text-forest-deep">{labels[hover || value]}</span>
      </div>
    </fieldset>
  )
}

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="fade-in flex flex-col items-center rounded-xl border border-dashed border-sage-dim bg-white/60 px-6 py-12 text-center">
      <span className="mb-4 grid size-12 place-items-center rounded-full bg-sage text-forest">{icon}</span>
      <h3 className="text-lg font-bold">{title}</h3>
      {children && <div className="mt-1 max-w-md text-sm">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

/** Image that falls back to a branded panel if the remote photo fails. */
export function SafeImage({ src, alt, className, fallback }: { src: string; alt: string; className?: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <>{fallback}</>
  return <img src={src} alt={alt} className={className} referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setFailed(true)} />
}

export function DemoNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs font-medium text-amber-ink">
      <span className="mt-px shrink-0 font-bold">Demo</span><span className="wrap-safe">{children}</span>
    </p>
  )
}

/** Tabs with an indicator that slides to the active tab. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState({ left: 0, width: 0 })
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (el) setBar({ left: el.offsetLeft, width: el.offsetWidth })
  }, [value, tabs.length])
  return (
    <div ref={ref} role="tablist" aria-label={label} className="relative flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={t.value === value} onClick={() => onChange(t.value)}
          className={`shrink-0 px-3.5 py-2.5 text-sm font-bold transition-colors ${t.value === value ? 'text-forest-deep' : 'text-body hover:text-forest-deep'}`}>
          {t.label}{t.count != null && <span className={`ml-1.5 rounded-full px-1.5 py-px text-[11px] ${t.value === value ? 'bg-forest text-ivory' : 'bg-ivory-dim'}`}>{t.count}</span>}
        </button>
      ))}
      <span aria-hidden className="absolute bottom-0 h-[3px] rounded-full bg-amber transition-[left,width] duration-300 ease-out" style={bar} />
    </div>
  )
}

/** Two-option toggle with a sliding thumb. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string; icon?: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  const idx = Math.max(0, options.findIndex((o) => o.value === value))
  return (
    <div role="radiogroup" aria-label={label} className="relative grid rounded-xl bg-ivory-dim p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span aria-hidden className="absolute inset-y-1 rounded-lg bg-white shadow-[var(--shadow-card)] transition-transform duration-300 ease-out"
        style={{ width: `calc((100% - .5rem) / ${options.length})`, left: '.25rem', transform: `translateX(${idx * 100}%)` }} />
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={`relative z-10 inline-flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 py-1.5 text-center text-xs font-bold leading-tight transition-colors sm:text-[13px] ${o.value === value ? 'text-forest-deep' : 'text-body hover:text-forest-deep'}`}>
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  )
}

/** Adds .is-visible to .reveal elements inside the container when they scroll into view. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const items = root.querySelectorAll('.reveal')
    if (!('IntersectionObserver' in window)) { items.forEach((i) => i.classList.add('is-visible')); return }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target) } }), { threshold: 0.05, rootMargin: '0px 0px -40px 0px' })
    items.forEach((i) => io.observe(i))
    return () => io.disconnect()
  }, [])
  return ref
}
