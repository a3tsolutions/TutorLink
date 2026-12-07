import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, GraduationCap, Heart, MapPin, School, User, createLucideIcon } from 'lucide-react'
import { type Id, type TeachingMode } from '../../api'
import { DAYS, TEACHING_MODES } from '../../data/discovery'
import { daysSummary as summarizeDays, gradeRange, lowestFee, monthlyEstimate, type TutorModel } from '../../data/tutorModel'
import { useClientState } from '../../state/ClientState'
import { ModeIcon, MODE_SHORT } from '../ui/Mode'
import { feeText, formatINR, years } from '../../lib/format'
import { Rating, safePhotoSrc, VerifiedBadge } from '../ui/misc'
import { btn } from '../ui/Button'

/** `id` may still be a number from screens that have not migrated yet; it is stored as a string id. */
export function SaveButton({ id, name, withLabel }: { id: Id | number; name: string; withLabel?: boolean }) {
  const { saved, toggleSaved, notify } = useClientState()
  const key = String(id)
  const [bump, setBump] = useState(0)
  const on = saved.includes(key)
  return (
    <button
      onClick={() => { toggleSaved(key); setBump((b) => b + 1); notify(on ? `Removed ${name} from saved tutors` : `Saved ${name}`, on ? 'info' : 'success') }}
      aria-pressed={on} aria-label={on ? `Remove ${name} from saved` : `Save ${name}`}
      className={withLabel ? btn('secondary', 'md') : 'press rounded-lg border border-line bg-white p-2 text-forest transition-colors hover:border-forest/40 hover:bg-sage/30'}
    >
      <Heart key={bump} className={`size-[18px] ${bump ? 'pop' : ''} ${on ? 'fill-amber stroke-amber-ink' : ''}`} aria-hidden />
      {withLabel && (on ? 'Saved' : 'Save')}
    </button>
  )
}

/** Short weekly summary: "Mon–Fri, Sat". Uses the weekday list when present, else the slots. */
export function daysSummary(t: { available_days?: number[]; availability: { day_of_week: number }[] }) {
  const days = t.available_days?.length ? t.available_days : t.availability.map((a) => a.day_of_week)
  return summarizeDays(days, DAYS)
}

function Row({ icon: Icon, label, children }: { icon: typeof Clock; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <dt className="sr-only">{label}</dt>
      <Icon className="mt-[3px] size-4 shrink-0 text-forest" aria-hidden />
      <dd className="wrap-safe min-w-0">{children}</dd>
    </div>
  )
}

/** Locality and Specific Area / Landmark of one place, on one muted line under the Region. */
const placeDetail = (p: { locality_name?: string | null; specific_area?: string | null }) =>
  [p.locality_name, p.specific_area?.trim()].filter(Boolean).join(' · ')

const smallLabel = 'block text-xs font-bold uppercase tracking-wide'

// The installed lucide-react (0.468) predates these gender icons, so they are defined here with the same shapes.
const Mars = createLucideIcon('Mars', [
  ['path', { d: 'M16 3h5v5', key: 'mars1' }],
  ['path', { d: 'm21 3-6.75 6.75', key: 'mars2' }],
  ['circle', { cx: '10', cy: '14', r: '6', key: 'mars3' }],
])
const Venus = createLucideIcon('Venus', [
  ['path', { d: 'M12 15v7', key: 'venus1' }],
  ['path', { d: 'M9 19h6', key: 'venus2' }],
  ['circle', { cx: '12', cy: '9', r: '6', key: 'venus3' }],
])
const VenusAndMars = createLucideIcon('VenusAndMars', [
  ['path', { d: 'M10 20h4', key: 'vm1' }],
  ['path', { d: 'M12 16v6', key: 'vm2' }],
  ['path', { d: 'M17 2h4v4', key: 'vm3' }],
  ['path', { d: 'm21 2-5.46 5.46', key: 'vm4' }],
  ['circle', { cx: '12', cy: '11', r: '5', key: 'vm5' }],
])

const GENDER_ICON: Record<string, typeof User> = { Male: Mars, Female: Venus, Other: VenusAndMars }
const genderIcon = (gender: string | null) => (gender ? GENDER_ICON[gender] : undefined) ?? User

/** The round icon at the top of every card: the tutor's gender, or a plain person when none is saved. The photo itself is the card background. */
function GenderAvatar({ gender, size = 52 }: { gender: string | null; size?: number }) {
  const Icon = genderIcon(gender)
  return (
    <span aria-hidden className="inline-grid shrink-0 place-items-center rounded-full bg-sage text-forest" style={{ width: size, height: size }}>
      <Icon className="size-6" />
    </span>
  )
}

/** The tutor's photo behind the whole card: vivid at the top, washed toward white lower down so the details stay readable. Decorative. */
function PhotoBackdrop({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false)
  const photo = safePhotoSrc(src)
  if (!photo || failed) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
      <img src={photo} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setFailed(true)}
        className="size-full object-cover opacity-90" />
      <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, rgba(255,255,255,.25), rgba(255,255,255,.84) 42%, rgba(255,255,255,.96))' }} />
    </div>
  )
}

export function TutorCard({ tutor: t, matchScore, mode }: { tutor: TutorModel; matchScore?: number | null; mode?: TeachingMode }) {
  const { compare, toggleCompare } = useClientState()
  const inCompare = compare.includes(t.tutor_id)
  const fee = lowestFee(t, mode)
  const areas = t.student_home_areas
  const offers: Record<TeachingMode, boolean> = { home: t.offers_home_tuition, online: t.offers_online_tuition, tutor_home: t.offers_tutor_home_tuition }
  // Every card uses the same deep-green text, with or without a photo behind it, so the cards look alike and stay readable over a photo.
  return (
    <article className="card card-hover group relative isolate flex min-w-0 flex-col p-5 [&_p]:text-forest-deep [&_dd]:text-forest-deep">
      <PhotoBackdrop src={t.photo_url} />
      <div className="flex min-w-0 items-start gap-3.5">
        <GenderAvatar gender={t.gender} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="wrap-safe text-[17px] font-bold leading-snug">
              <Link to={`/tutors/${t.tutor_id}`} className="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none group-hover:underline">{t.full_name}</Link>
            </h3>
            {t.verified && <VerifiedBadge small />}
          </div>
          <div className="mt-0.5 [&_span]:text-forest-deep"><Rating avg={t.avg_rating} count={t.review_count} /></div>
        </div>
        {matchScore != null && (
          <span className="shrink-0 rounded-lg bg-sage px-2 py-1 text-center text-forest" title="Match score from your selected criteria">
            <span className="block text-base font-extrabold leading-none">{matchScore}%</span>
            <span className="text-[10px] font-bold">match</span>
          </span>
        )}
      </div>

      <p className="mt-3 line-clamp-2 text-sm">{t.bio ?? t.qualifications_summary}</p>

      <dl className="mt-3 grid gap-1.5 text-sm">
        {t.gender && <Row icon={genderIcon(t.gender)} label="Gender">{t.gender}</Row>}
        <Row icon={GraduationCap} label="Experience and qualifications">{years(t.experience_years)} · {t.qualifications_summary}</Row>
        {t.hasSummary && t.boards.length > 0 && <Row icon={School} label="Boards and classes">{t.boards.map((b) => b.board_name).join(', ')} · {gradeRange(t.grades)}</Row>}
        {areas.length > 0 && (
          <Row icon={MapPin} label="Travels to">
            <span className={`${smallLabel} text-forest-deep`} aria-hidden>Travels to</span>
            <ul className="mt-0.5 space-y-1">
              {areas.slice(0, 2).map((a) => (
                <li key={a.service_area} className="leading-snug">
                  <span className="font-semibold text-forest-deep">{a.service_area}</span>
                  {placeDetail(a) && <span className="block text-[13px]">{placeDetail(a)}</span>}
                </li>
              ))}
            </ul>
            {areas.length > 2 && <span className="mt-1 block text-xs font-semibold">+{areas.length - 2} more {areas.length - 2 === 1 ? 'region' : 'regions'}</span>}
          </Row>
        )}
        {t.tutor_home_area && (
          <Row icon={School} label="Teaches at own home">
            <span className={`${smallLabel} text-forest-deep`} aria-hidden>Teaches at own home</span>
            <span className="mt-0.5 block leading-snug">
              <span className="font-semibold text-forest-deep">{t.tutor_home_area.service_area}</span>
              {placeDetail(t.tutor_home_area) && <span className="block text-[13px]">{placeDetail(t.tutor_home_area)}</span>}
            </span>
          </Row>
        )}
        {t.hasSummary && <Row icon={Clock} label="Available">{daysSummary(t)}</Row>}
      </dl>

      <ul className="mb-5 mt-3 flex flex-wrap gap-1.5" aria-label="Subjects and teaching modes">
        {t.subjects.slice(0, 3).map((s) => <li key={s.subject_id} className="chip">{s.subject_name}</li>)}
        {t.subjects.length > 3 && <li className="chip bg-ivory-dim">+{t.subjects.length - 3}</li>}
        {TEACHING_MODES.filter((m) => offers[m]).map((m) => <li key={m} className="chip bg-ivory-dim text-forest-deep"><ModeIcon mode={m} className="size-3" />{MODE_SHORT[m]}</li>)}
      </ul>

      <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-t border-line pt-4">
        <div className="min-w-0">
          {fee ? (
            <>
              <p className="text-xs font-semibold">From</p>
              <p className="text-lg font-extrabold leading-tight text-forest-deep">{feeText(fee)}</p>
              {fee.fee_unit !== 'monthly' && <p className="text-xs">≈ {formatINR(monthlyEstimate(fee))}/month at 12 sessions</p>}
            </>
          ) : t.hasSummary ? <p className="text-sm">No {mode} fee listed</p> : <p className="text-sm">Fees are on the profile</p>}
        </div>
        <div className="relative z-10 flex shrink-0 items-center gap-1.5">
          <label className="press inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-2 text-xs font-semibold text-forest hover:bg-sage/50">
            <input type="checkbox" className="size-4 accent-forest" checked={inCompare} onChange={() => toggleCompare(t.tutor_id)} />
            Compare
          </label>
          <SaveButton id={t.tutor_id} name={t.full_name} />
        </div>
      </div>
    </article>
  )
}

export function TutorCardSkeleton() {
  return (
    <div className="card p-5" aria-hidden>
      <div className="flex gap-3.5"><div className="skeleton size-13 rounded-full" /><div className="flex-1 space-y-2"><div className="skeleton h-4 w-2/3" /><div className="skeleton h-3 w-1/3" /></div></div>
      <div className="mt-5 space-y-2"><div className="skeleton h-3 w-full" /><div className="skeleton h-3 w-5/6" /><div className="skeleton h-3 w-2/3" /></div>
      <div className="mt-6 skeleton h-8 w-1/2" />
    </div>
  )
}
