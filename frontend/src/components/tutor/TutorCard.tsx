import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, GraduationCap, Heart, MapPin, School } from 'lucide-react'
import { apiIsLive, type Id, type TeachingMode } from '../../api'
import { DAYS, TEACHING_MODES } from '../../data/discovery'
import { daysSummary as summarizeDays, gradeRange, lowestFee, monthlyEstimate, type TutorModel } from '../../data/tutorModel'
import { describePlace } from '../../data/locationAreas'
import { useClientState } from '../../state/ClientState'
import { ModeIcon, MODE_SHORT } from '../ui/Mode'
import { feeText, formatINR, years } from '../../lib/format'
import { Avatar, Rating, VerifiedBadge } from '../ui/misc'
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

export function TutorCard({ tutor: t, matchScore, mode }: { tutor: TutorModel; matchScore?: number | null; mode?: TeachingMode }) {
  const { compare, toggleCompare } = useClientState()
  const inCompare = compare.includes(t.tutor_id)
  const fee = lowestFee(t, mode)
  const areas = t.student_home_areas.map(describePlace)
  const offers: Record<TeachingMode, boolean> = { home: t.offers_home_tuition, online: t.offers_online_tuition, tutor_home: t.offers_tutor_home_tuition }
  return (
    <article className="card card-hover group relative flex min-w-0 flex-col p-5">
      <div className="flex min-w-0 items-start gap-3.5">
        <Avatar name={t.full_name} size={52} src={t.photo_url} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="wrap-safe text-[17px] font-bold leading-snug">
              <Link to={`/tutors/${t.tutor_id}`} className="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none group-hover:underline">{t.full_name}</Link>
            </h3>
            {t.verified && <VerifiedBadge small />}
          </div>
          <div className="mt-0.5"><Rating avg={t.avg_rating} count={t.review_count} /></div>
        </div>
        {matchScore != null && (
          <span className="shrink-0 rounded-lg bg-sage px-2 py-1 text-center text-forest" title={`${apiIsLive ? 'Match' : 'Demo match'} score from your selected criteria`}>
            <span className="block text-base font-extrabold leading-none">{matchScore}%</span>
            <span className="text-[10px] font-bold">match</span>
          </span>
        )}
      </div>

      <p className="mt-3 line-clamp-2 text-sm">{t.bio ?? t.qualifications_summary}</p>

      <dl className="mt-3 grid gap-1.5 text-sm">
        <Row icon={GraduationCap} label="Experience and qualifications">{years(t.experience_years)} · {t.qualifications_summary}</Row>
        {t.hasSummary && t.boards.length > 0 && <Row icon={School} label="Boards and classes">{t.boards.map((b) => b.board_name).join(', ')} · {gradeRange(t.grades)}</Row>}
        {areas.length > 0 && <Row icon={MapPin} label="Areas">Travels to {areas.slice(0, 2).join('; ')}{areas.length > 2 && ` +${areas.length - 2} more`}</Row>}
        {t.tutor_home_area && <Row icon={School} label="Tutor’s home">Teaches at home in {describePlace(t.tutor_home_area)}</Row>}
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
