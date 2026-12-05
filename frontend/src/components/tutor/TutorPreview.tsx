import { Link } from 'react-router-dom'
import { CalendarDays, GraduationCap, Languages, MapPin } from 'lucide-react'
import { hhmm, toNumber, type Id, type TutorProfileForEdit } from '../../api'
import { DAYS } from '../../data/discovery'
import type { ReferenceLookups } from '../../data/useReferenceData'
import { monthlyEstimate } from '../../data/tutorModel'
import { compareText, describePlace } from '../../data/locationAreas'
import { FEE_UNIT_LABEL } from '../../db/queries'
import { MODES, MODE_FLAG, MODE_LABEL } from '../../db/rules'
import { formatINR, timeLabel, years } from '../../lib/format'
import { Dialog } from '../ui/Dialog'
import { ModeIcon } from '../ui/Mode'
import { Avatar, StatusPill } from '../ui/misc'

/**
 * "See your profile as parents will": built from the tutor's own edit data (api.tutor.profileForEdit), never from the public
 * profile endpoint, so unpublished profiles stay hidden from everyone else. Only active fees and slots are shown, like the public page.
 */
export function TutorPreview({ open, onClose, name, edit, L }: { open: boolean; onClose: () => void; name: string; edit: TutorProfileForEdit; L: ReferenceLookups }) {
  const fees = edit.fee_options.filter((f) => f.is_active)
  const slots = edit.availability.filter((a) => a.is_active)
  const exp = toNumber(edit.experience_years) ?? 0
  const published = edit.profile_status === 'published'
  const names = (ids: Id[], f: (id: Id) => string) => ids.map(f).join(', ') || '—'
  // Parent-facing preview: Service Area · Locality · Specific Area / Landmark (public by product decision), A to Z by Service Area.
  const place = (a: { service_area: string; locality_id: Id | null; specific_area: string | null }) =>
    describePlace({ service_area: a.service_area, locality_name: a.locality_id ? L.localityName(a.locality_id) : null, specific_area: a.specific_area })
  const studentHomeAreas = [...edit.student_home_areas].sort((a, b) => compareText(a.service_area, b.service_area))
  return (
    <Dialog open={open} onClose={onClose} title="Profile preview" side="right">
      <div className="space-y-6">
        <p className="rounded-lg bg-ivory-dim px-3 py-2 text-sm">
          This is how your profile will look to parents. {published ? 'It is live now.' : 'Only you can see it until an admin approves and publishes it.'}
        </p>
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={name} size={72} src={edit.photo_url} />
          <div className="min-w-0">
            <h3 className="wrap-safe text-2xl font-bold text-forest-deep">{name}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-forest-deep"><GraduationCap className="size-4 text-forest" />{years(exp)} experience <StatusPill status={edit.profile_status} /></p>
            <p className="mt-2 flex flex-wrap gap-1.5">{MODES.filter((m) => edit[MODE_FLAG[m]]).map((m) => <span key={m} className="chip"><ModeIcon mode={m} className="size-3" />{MODE_LABEL[m]}</span>)}</p>
          </div>
        </div>

        <section><h4 className="font-bold">About</h4><p className="wrap-safe mt-1">{edit.bio?.trim() || 'You have not added a bio yet.'}</p>
          <h4 className="mt-4 font-bold">Qualifications</h4><p className="wrap-safe mt-1">{edit.qualifications_summary.trim() || 'Not added yet.'}</p></section>

        <section>
          <h4 className="font-bold">What you teach</h4>
          {edit.offering_rows.length ? (
            <ul className="mt-2 space-y-2">
              {edit.offering_rows.map((o, i) => (
                <li key={i} className="text-sm"><span className="font-semibold text-forest-deep">{o.board_name} · {o.from_class === o.to_class ? o.from_class : `${o.from_class} to ${o.to_class}`}</span>
                  <span className="mt-1 flex flex-wrap gap-1.5">{o.subjects.map((s) => <span key={s} className="chip">{s}</span>)}</span></li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm">Nothing added yet.</p>}
        </section>

        <section>
          <h4 className="font-bold">Fees</h4>
          {fees.length ? (
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {fees.map((f) => {
                const amount = toNumber(f.amount_inr) ?? 0
                return (
                  <li key={f.fee_option_id} className="rounded-xl border border-line bg-white p-3">
                    <p className="flex items-center gap-1.5 text-sm font-bold"><ModeIcon mode={f.teaching_mode} className="size-4 text-forest" />{f.subject_name} · {MODE_LABEL[f.teaching_mode]}</p>
                    <p className="mt-1 text-xl font-extrabold text-forest-deep">{formatINR(amount)}<span className="text-sm font-semibold text-body"> / {FEE_UNIT_LABEL[f.fee_unit]}</span></p>
                    {f.fee_unit !== 'monthly' && <p className="text-xs">≈ {formatINR(monthlyEstimate({ amount_inr: amount, fee_unit: f.fee_unit }))} a month</p>}
                  </li>
                )
              })}
            </ul>
          ) : <p className="mt-1 text-sm">No active fees listed.</p>}
        </section>

        <section>
          <h4 className="flex items-center gap-2 font-bold"><CalendarDays className="size-4 text-forest" />Weekly availability</h4>
          {slots.length ? (
            <ul className="mt-2 space-y-1 text-sm">
              {DAYS.map((d, i) => {
                const day = slots.filter((s) => s.day_of_week === i + 1).sort((a, b) => a.start_time.localeCompare(b.start_time))
                return day.length ? <li key={d}><span className="font-semibold text-forest-deep">{d}</span> {day.map((s) => `${timeLabel(hhmm(s.start_time))}–${timeLabel(hhmm(s.end_time))}`).join(', ')}</li> : null
              })}
            </ul>
          ) : <p className="mt-1 text-sm">No time slots yet.</p>}
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="min-w-0"><p className="flex items-center gap-2 text-sm font-bold"><MapPin className="size-4 text-forest" />Travels to</p>
            {edit.offers_home_tuition && studentHomeAreas.length > 0
              ? <ul className="mt-1 space-y-1.5 text-sm">{studentHomeAreas.map((a) => <li key={a.service_area} className="wrap-safe rounded-lg border border-line bg-white px-2.5 py-1.5">{place(a)}</li>)}</ul>
              : <p className="wrap-safe mt-1 text-sm">{edit.offers_home_tuition ? '—' : 'Doesn’t travel to students'}</p>}</div>
          <div className="min-w-0"><p className="text-sm font-bold">Teaches at own home</p>
            <p className="wrap-safe mt-1 text-sm">{edit.offers_tutor_home_tuition && edit.tutor_home_area ? `Yes, in ${place(edit.tutor_home_area)}` : 'No'}</p></div>
          <div className="min-w-0"><p className="flex items-center gap-2 text-sm font-bold"><Languages className="size-4 text-forest" />Teaches in</p>
            <p className="wrap-safe mt-1 text-sm">{names(edit.language_ids, L.languageName)}</p></div>
        </section>

        {published && <Link to={`/tutors/${edit.tutor_id}`} className="inline-block text-sm font-bold text-forest underline">Open your public page</Link>}
      </div>
    </Dialog>
  )
}
