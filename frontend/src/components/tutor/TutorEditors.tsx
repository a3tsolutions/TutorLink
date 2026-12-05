/**
 * Tutor dashboard editors on the shared API (api.tutor.*). Every change goes through `run`, which shows the outcome and reloads
 * the dashboard data only when the change worked; a failed change keeps what the person typed so they can fix it and retry.
 * No demo-store imports: rules are enforced by the API (demo adapter or backend) and its message is shown on failure.
 */
import { useRef, useState } from 'react'
import { AlertTriangle, CalendarPlus, FileCheck2, Plus, Trash2 } from 'lucide-react'
import { apiIsLive, hhmm, toNumber, type EducationLevel, type FeeUnit, type Id, type TeachingMode, type TutorDashboard, type TutorProfileForEdit, type TutorProfilePatch } from '../../api'
import { DAYS, DAY_NAMES } from '../../data/discovery'
import { OFFERINGS_BACK_NOTICE, REVIEW_BACK_NOTICE, offeringChangeOf, sameIds, taughtSubjectIds, type RunAction } from '../../data/tutorDashboard'
import { monthlyEstimate } from '../../data/tutorModel'
import type { ReferenceLookups } from '../../data/useReferenceData'
import { FEE_UNIT_LABEL } from '../../db/queries'
import { MODES, MODE_FLAG, MODE_LABEL } from '../../db/rules'
import { useReportUnsaved } from '../../data/unsavedChanges'
import { locationErrors, locationPatch, type LocationArea } from '../../data/locationAreas'
import { LocationAreaFields } from './LocationAreaFields'
import { useClientState } from '../../state/ClientState'
import { formatDate, formatINR, timeLabel } from '../../lib/format'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { ChipGroup, SelectField, TextArea, TextField, type Opt } from '../ui/Field'
import { ModeIcon } from '../ui/Mode'
import { Avatar, StatusPill } from '../ui/misc'

interface EditorProps { edit: TutorProfileForEdit; L: ReferenceLookups; run: RunAction }

// ---------- profile ----------
export function ProfileForm({ edit, L, run }: EditorProps) {
  const { notify } = useClientState()
  const [busy, setBusy] = useState(false)
  const photoInput = useRef<HTMLInputElement>(null)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [confirmPhotoRemoval, setConfirmPhotoRemoval] = useState(false)
  const [v, setV] = useState(() => ({
    bio: edit.bio ?? '', qualifications_summary: edit.qualifications_summary, experience_years: String(toNumber(edit.experience_years) ?? 0),
    offers_home_tuition: edit.offers_home_tuition, offers_online_tuition: edit.offers_online_tuition, offers_tutor_home_tuition: edit.offers_tutor_home_tuition,
    tutor_home_area: edit.tutor_home_area, student_home_areas: edit.student_home_areas,
  }))
  const wasPublished = edit.profile_status === 'published'

  /** The fields that differ from what is saved. Only these are sent, so an untouched save never counts as an edit of a published profile. */
  const changes = (): TutorProfilePatch => {
    const exp = Number(v.experience_years)
    const patch: TutorProfilePatch = {}
    const bio = v.bio.trim() || null
    const areas = locationPatch(v)
    const key = (list: (LocationArea | null)[]) => JSON.stringify(list.map((a) => a && [a.service_area, a.locality_id, a.specific_area?.trim() || null]).sort())
    if (bio !== ((edit.bio ?? '').trim() || null)) patch.bio = bio
    if (v.qualifications_summary.trim() !== edit.qualifications_summary) patch.qualifications_summary = v.qualifications_summary.trim()
    if (exp !== toNumber(edit.experience_years)) patch.experience_years = exp
    if (v.offers_home_tuition !== edit.offers_home_tuition) patch.offers_home_tuition = v.offers_home_tuition
    if (v.offers_online_tuition !== edit.offers_online_tuition) patch.offers_online_tuition = v.offers_online_tuition
    if (v.offers_tutor_home_tuition !== edit.offers_tutor_home_tuition) patch.offers_tutor_home_tuition = v.offers_tutor_home_tuition
    if (areas.tutor_home_area !== undefined && key([areas.tutor_home_area]) !== key([edit.tutor_home_area])) patch.tutor_home_area = areas.tutor_home_area
    if (areas.student_home_areas && key(areas.student_home_areas) !== key(edit.student_home_areas)) patch.student_home_areas = areas.student_home_areas
    return patch
  }
  // Typed edits are lost when the tab is left, so the dashboard asks first while this is true.
  useReportUnsaved(Object.keys(changes()).length > 0 || photoFile !== null)

  const save = async () => {
    const exp = Number(v.experience_years)
    if (v.experience_years.trim() === '' || !Number.isFinite(exp) || exp < 0) { notify('Enter years of experience (0 or more).', 'error'); return }
    const patch = changes()
    if (!Object.keys(patch).length) { notify('Nothing to save: no changes yet.', 'info'); return }
    const problems = locationErrors(v)
    // An empty student-home list may be saved on a draft; publication still requires one.
    const problem = problems.tutor_home_area ?? (v.student_home_areas.length ? problems.student_home_areas : undefined)
    if (problem) { notify(problem, 'error'); return }
    setBusy(true)
    const r = await run((api) => api.tutor.updateProfile(patch))
    setBusy(false)
    if (!r.ok || !apiIsLive) return // the demo store words its own message
    if (wasPublished && r.value.profile_status !== 'published') notify(REVIEW_BACK_NOTICE, 'info')
    else notify('Profile saved.', 'success')
  }

  const uploadPhoto = async () => {
    if (!photoFile) { notify('Choose a JPEG or PNG image first.', 'info'); return }
    if (photoFile.size > 2_000_000) { notify('Choose an image no larger than 2 MB.', 'error'); return }
    setPhotoBusy(true)
    const result = await run((api) => api.tutor.uploadProfilePhoto(photoFile))
    setPhotoBusy(false)
    if (!result.ok || !apiIsLive) return
    setPhotoFile(null)
    if (photoInput.current) photoInput.current.value = ''
    notify(result.value.cleanup_pending ? 'Photo updated. The previous stored photo still needs cleanup.' : 'Profile photo updated.', result.value.cleanup_pending ? 'info' : 'success')
  }

  const removePhoto = async () => {
    setPhotoBusy(true)
    const result = await run((api) => api.tutor.deleteProfilePhoto())
    setPhotoBusy(false)
    if (!result.ok) return false
    setPhotoFile(null)
    setConfirmPhotoRemoval(false)
    notify(result.value.cleanup_pending ? 'Photo removed from your profile, but its stored file still needs cleanup.' : 'Profile photo removed.', result.value.cleanup_pending ? 'info' : 'success')
    return true
  }

  return (
    <div className="space-y-4 rounded-xl border border-line bg-white p-5">
      {wasPublished && <p className="flex items-start gap-2 rounded-lg bg-amber/10 p-3 text-sm text-amber-ink"><AlertTriangle className="mt-0.5 size-4 shrink-0" />Saving changes here sends your published profile back to review.</p>}
      <TextArea label="Bio" value={v.bio} onChange={(e) => setV({ ...v, bio: e.target.value })} hint={`${v.bio.length} characters`} />
      <TextField label="Qualifications summary" required value={v.qualifications_summary} onChange={(e) => setV({ ...v, qualifications_summary: e.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Years of experience" type="number" step="0.5" min={0} value={v.experience_years} onChange={(e) => setV({ ...v, experience_years: e.target.value })} />
      </div>
      <section className="rounded-xl border border-line p-4" aria-label="Profile photo">
        <div className="flex items-center gap-3">
          <Avatar name="Your profile" size={64} src={edit.photo_url} />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-forest-deep">Profile photo</p>
            {apiIsLive ? <>
              <input ref={photoInput} aria-label="Choose profile photo" type="file" accept="image/jpeg,image/png" className="sr-only" onChange={(event) => setPhotoFile(event.target.files?.[0] ?? null)} />
              <p className="mt-1 text-xs">JPEG or PNG, up to 2 MB. Uploading replaces your current photo.</p>
              {photoFile && <p className="mt-1 text-xs">Selected: {photoFile.name}</p>}
            </> : <p className="text-xs">Photo upload is available when connected to the TutorLink API.</p>}
          </div>
        </div>
        {apiIsLive && <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" loading={photoBusy} disabled={photoBusy} onClick={() => photoFile ? void uploadPhoto() : photoInput.current?.click()}>{photoFile ? 'Upload selected photo' : edit.photo_url ? 'Replace photo' : 'Upload photo'}</Button>
          {edit.photo_url && <Button size="sm" variant="secondary" disabled={photoBusy} onClick={() => setConfirmPhotoRemoval(true)}>Remove photo</Button>}
        </div>}
      </section>
      <div className="flex flex-wrap gap-2">
        {MODES.map((m) => {
          const k = MODE_FLAG[m]
          return (
            <label key={m} className={`press flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${v[k] ? 'border-forest bg-sage/40 text-forest-deep' : 'border-line'}`}>
              <input type="checkbox" className="accent-forest" checked={v[k]} onChange={() => setV({ ...v, [k]: !v[k] })} /><ModeIcon mode={m} className="size-4 text-forest" />{MODE_LABEL[m]}
            </label>
          )
        })}
      </div>
      <LocationAreaFields value={v} serviceAreas={L.serviceAreas} localities={L.localities} onChange={(p) => setV({ ...v, ...p })} />
      <Button loading={busy} onClick={() => void save()}>Save profile</Button>
      <ConfirmDialog open={confirmPhotoRemoval} title="Remove your profile photo?" confirm="Remove photo" tone="danger" onClose={() => setConfirmPhotoRemoval(false)} onConfirm={removePhoto}>
        Your photo will be removed from your profile. Legacy external URLs are not deleted from their host.
      </ConfirmDialog>
    </div>
  )
}

// ---------- languages ----------
export function LinkEditor({ legend, options, current, onSave }: { legend: string; options: Opt<Id>[]; current: Id[]; onSave: (ids: Id[]) => Promise<boolean> }) {
  const [value, setValue] = useState(current)
  const [busy, setBusy] = useState(false)
  const dirty = !sameIds(value, current)
  useReportUnsaved(dirty)
  return (
    <div className="rounded-xl border border-line bg-white p-5">
      <ChipGroup legend={legend} options={options} value={value} onChange={setValue} />
      <div className={`mt-3 flex gap-2 transition-opacity ${dirty ? 'opacity-100' : 'pointer-events-none opacity-0'}`} aria-hidden={!dirty}>
        {/* Disabled while hidden, so the invisible buttons cannot be reached with Tab. */}
        <Button size="sm" loading={busy} disabled={!dirty} onClick={async () => { if (busy) return; setBusy(true); try { await onSave(value) } finally { setBusy(false) } }}>Save {legend.toLowerCase()}</Button>
        <Button size="sm" variant="ghost" disabled={!dirty || busy} onClick={() => setValue(current)}>Undo</Button>
      </div>
    </div>
  )
}

// ---------- offerings: board + class range + subjects, saved as (board, grade, subject) rows ----------
export function OfferingsEditor({ edit, L, run }: EditorProps) {
  const { notify } = useClientState()
  const [level, setLevel] = useState<EducationLevel>('Schooling')
  const [f, setF] = useState<{ board: Id | ''; from: Id | ''; to: Id | ''; subjects: Id[] }>({ board: '', from: '', to: '', subjects: [] })
  const [busy, setBusy] = useState(false)
  // Removing offerings of a published profile sends it back to review, so it is confirmed first.
  const [removing, setRemoving] = useState<number | null>(null)
  useReportUnsaved(f.subjects.length > 0)
  const wasPublished = edit.profile_status === 'published'
  const grades = L.gradesForLevel(level)
  const fromOrder = grades.find((g) => g.grade_id === f.from)?.sort_order ?? 0
  const nm = (name: string) => name.replace('Standard ', '')
  const levelOf = (name: string) => L.grades.find((g) => g.grade_name === name)?.education_level

  const changeLevel = (l: EducationLevel) => { setLevel(l); setF({ ...f, from: '', to: '', subjects: [] }) }

  const add = async () => {
    if (!f.board || !f.from) { notify('Choose a board and the first class.', 'error'); return }
    if (!f.subjects.length) { notify('Choose at least one subject.', 'error'); return }
    setBusy(true)
    const r = await run((api) => api.tutor.addOfferings({ board_id: f.board, from_grade_id: f.from, to_grade_id: f.to || f.from, subject_ids: f.subjects }))
    setBusy(false)
    if (!r.ok) return // keep the chosen board, classes and subjects so the person can fix them
    setF({ ...f, subjects: [] })
    if (!apiIsLive) return
    const n = r.value.rows_changed
    if (!n) notify('Those offerings already exist.', 'info')
    else if (wasPublished) notify(OFFERINGS_BACK_NOTICE, 'info')
    else notify(`${n} offering${n === 1 ? '' : 's'} added.`, 'success')
  }

  /** Resolves to whether the removal worked, so the confirmation closes only on success. */
  const remove = async (i: number): Promise<boolean> => {
    const change = offeringChangeOf(edit.offering_rows[i], L)
    if (!change) return false
    const r = await run((api) => api.tutor.removeOfferings(change))
    if (!r.ok) return false
    if (apiIsLive) notify(wasPublished ? OFFERINGS_BACK_NOTICE : `${r.value.rows_changed} offering${r.value.rows_changed === 1 ? '' : 's'} removed.`, wasPublished ? 'info' : 'success')
    return true
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-white p-5">
        <h3 className="mb-3 font-bold">What you teach now</h3>
        {edit.offering_rows.length ? (
          <ul className="divide-y divide-line">
            {edit.offering_rows.map((g, i) => {
              const change = offeringChangeOf(g, L)
              return (
                <li key={`${g.board_id}:${g.from_class}:${g.to_class}:${i}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="wrap-safe font-bold text-forest-deep">{g.board_name} · Standard {g.from_class === g.to_class ? nm(g.from_class) : `${nm(g.from_class)}–${nm(g.to_class)}`} {levelOf(g.from_class) && <span className="text-xs font-semibold text-body">({levelOf(g.from_class)})</span>}</p>
                    <p className="wrap-safe mt-1 flex flex-wrap gap-1.5">{g.subjects.map((s) => <span key={s} className="chip">{s}</span>)}</p>
                  </div>
                  <Button size="sm" variant="ghost" disabled={!change} title={change ? undefined : 'These classes or subjects could not be matched to the current options.'} onClick={() => setRemoving(i)}><Trash2 className="size-4" />Remove</Button>
                </li>
              )
            })}
          </ul>
        ) : <p className="text-sm">Nothing added yet. Add a board, class range and subjects below.</p>}
      </div>
      <div className="space-y-4 rounded-xl border border-line bg-white p-5">
        <h3 className="font-bold">Add what you teach</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Board" value={f.board} onChange={(e) => setF({ ...f, board: e.target.value })}>
            <option value="">Select</option>{L.boards.map((b) => <option key={b.board_id} value={b.board_id}>{b.board_name}</option>)}
          </SelectField>
          <SelectField label="Level" value={level} onChange={(e) => changeLevel(e.target.value as EducationLevel)}>
            <option value="Schooling">Schooling (Standards 1–10)</option><option value="Junior College">Junior College (Standards 11–12)</option>
          </SelectField>
          <SelectField label="Classes from" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: '' })}>
            <option value="">Select</option>{grades.map((g) => <option key={g.grade_id} value={g.grade_id}>{g.grade_name}</option>)}
          </SelectField>
          <SelectField label="Classes to" hint="Leave empty for a single class." value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>
            <option value="">Same as from</option>{grades.filter((g) => !f.from || g.sort_order >= fromOrder).map((g) => <option key={g.grade_id} value={g.grade_id}>{g.grade_name}</option>)}
          </SelectField>
        </div>
        <ChipGroup legend="Subjects" hint={`Subjects taught at the ${level} level.`} options={L.subjectsForLevel(level).map((s) => ({ value: s.subject_id, label: s.subject_name }))} value={f.subjects} onChange={(x) => setF({ ...f, subjects: x })} />
        <Button loading={busy} onClick={() => void add()}><Plus className="size-4" />Add</Button>
        <p className="text-xs">Each class and subject on a board is saved as its own row, so parents only match you for exactly what you list.</p>
      </div>
      <ConfirmDialog open={removing !== null} title="Remove these classes and subjects?" confirm="Remove" onClose={() => setRemoving(null)} onConfirm={() => (removing === null ? false : remove(removing))}>
        {removing !== null && edit.offering_rows[removing] && (
          <p>Remove <strong>{edit.offering_rows[removing].board_name}</strong> · {edit.offering_rows[removing].subjects.join(', ')}?{wasPublished && ` ${OFFERINGS_BACK_NOTICE}`}</p>
        )}
      </ConfirmDialog>
    </div>
  )
}

// ---------- fees ----------
export function FeeManager({ edit, L, run }: EditorProps) {
  const { notify } = useClientState()
  const taught = taughtSubjectIds(edit.offering_rows, L)
  const offered = MODES.filter((m) => edit[MODE_FLAG[m]])
  const [f, setF] = useState<{ subject: Id | ''; mode: TeachingMode | ''; amount: string; unit: FeeUnit }>({ subject: '', mode: '', amount: '', unit: 'monthly' })
  const [busy, setBusy] = useState(false)
  useReportUnsaved(f.amount.trim() !== '')
  // The choice falls back to the first valid option when offerings or teaching modes change under the form.
  const subject = f.subject && taught.includes(f.subject) ? f.subject : taught[0] ?? ''
  const mode = f.mode && offered.includes(f.mode) ? f.mode : offered[0] ?? ''

  const add = async () => {
    const amount = Number(f.amount)
    if (!subject || !mode) return
    if (!(amount > 0)) { notify('Enter an amount above ₹0.', 'error'); return }
    setBusy(true)
    const r = await run((api) => api.tutor.addFeeOption({ subject_id: subject, teaching_mode: mode, amount_inr: amount, fee_unit: f.unit }), 'Fee option added.')
    setBusy(false)
    if (r.ok) setF({ ...f, amount: '' })
  }

  return (
    <div className="space-y-5">
      {edit.fee_options.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {edit.fee_options.map((o) => {
            const amount = toNumber(o.amount_inr) ?? 0
            return (
              <li key={o.fee_option_id} className={`flex items-center gap-3 rounded-xl border p-4 transition-opacity ${o.is_active ? 'border-line bg-white' : 'border-dashed border-line bg-ivory opacity-70'}`}>
                <ModeIcon mode={o.teaching_mode} className="size-5 shrink-0 text-forest" />
                <div className="min-w-0 flex-1">
                  <p className="wrap-safe font-bold text-forest-deep">{o.subject_name} · {MODE_LABEL[o.teaching_mode]}</p>
                  <p className="text-sm">{formatINR(amount)} / {FEE_UNIT_LABEL[o.fee_unit]}{o.fee_unit !== 'monthly' && ` · ≈ ${formatINR(monthlyEstimate({ amount_inr: amount, fee_unit: o.fee_unit }))}/month`}</p>
                </div>
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-bold">
                  <span className="relative inline-flex">
                    <input type="checkbox" className="peer sr-only" checked={o.is_active} onChange={() => void run((api) => api.tutor.setFeeOptionActive(o.fee_option_id, !o.is_active), o.is_active ? 'Fee option turned off.' : 'Fee option turned on.')} />
                    <span className="h-6 w-11 rounded-full bg-line transition-colors peer-checked:bg-forest peer-focus-visible:outline-3 peer-focus-visible:outline-amber" />
                    <span className="absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
                  </span>
                  {o.is_active ? 'On' : 'Off'}
                </label>
              </li>
            )
          })}
        </ul>
      ) : <p className="text-sm">No fee options yet. Parents see your fees only once you add one.</p>}
      <div className="rounded-xl border border-line bg-white p-5">
        <h3 className="mb-3 font-bold">Add a fee option</h3>
        {subject && mode ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.3fr_1fr_1fr_auto] lg:items-end">
            <SelectField label="Subject" value={subject} onChange={(e) => setF({ ...f, subject: e.target.value })}>
              {taught.map((id) => <option key={id} value={id}>{L.subjectName(id)}</option>)}
            </SelectField>
            <SelectField label="Mode" value={mode} onChange={(e) => setF({ ...f, mode: e.target.value as TeachingMode })}>
              {offered.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </SelectField>
            <TextField label="Amount (₹)" type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
            <SelectField label="Per" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as FeeUnit })}>
              <option value="monthly">Month</option><option value="hourly">Hour</option><option value="per_session">Session</option>
            </SelectField>
            <Button loading={busy} onClick={() => void add()}><Plus className="size-4" />Add</Button>
          </div>
        ) : <p className="text-sm">Add what you teach and choose at least one way of teaching in the Profile tab first. A fee needs a subject you teach and a mode you offer.</p>}
        <p className="mt-2 text-xs">Fees must be for a subject you teach and a mode you offer. Turn a fee off instead of deleting it, so past enquiries keep their history.</p>
      </div>
    </div>
  )
}

// ---------- weekly availability ----------
export function AvailabilityManager({ edit, run }: Pick<EditorProps, 'edit' | 'run'>) {
  const { notify } = useClientState()
  const slots = edit.availability.filter((a) => a.is_active)
  const [s, setS] = useState({ day: 1, start: '17:00', end: '19:00' })
  const [busy, setBusy] = useState(false)
  const add = async () => {
    if (!(s.end > s.start)) { notify('End time must be after start time.', 'error'); return }
    setBusy(true)
    await run((api) => api.tutor.addSlot({ day_of_week: s.day, start_time: `${s.start}:00`, end_time: `${s.end}:00` }), 'Time slot added.')
    setBusy(false)
  }
  return (
    <div className="space-y-5">
      <ul className="grid gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {DAYS.map((d, i) => {
          const day = slots.filter((x) => x.day_of_week === i + 1).sort((a, b) => a.start_time.localeCompare(b.start_time))
          return (
            <li key={d} className={`min-w-0 rounded-xl border p-3 ${day.length ? 'border-sage-dim bg-sage/30' : 'border-line bg-white'}`}>
              <p className="text-sm font-bold text-forest-deep">{d}</p>
              <ul className="mt-2 flex flex-wrap gap-1.5 sm:flex-col">
                {day.map((x) => (
                  <li key={x.availability_id} className="rise flex items-center justify-between gap-1 rounded-md bg-white px-2 py-1 text-xs font-semibold text-forest-deep">
                    <span className="whitespace-nowrap">{timeLabel(hhmm(x.start_time))}–{timeLabel(hhmm(x.end_time))}</span>
                    <button onClick={() => void run((api) => api.tutor.retireSlot(x.availability_id), 'Time slot removed.')} className="press rounded p-0.5 text-body hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${DAY_NAMES[i]} ${hhmm(x.start_time)}–${hhmm(x.end_time)}`}><Trash2 className="size-3" /></button>
                  </li>
                ))}
                {!day.length && <li className="text-xs text-body/60">Free</li>}
              </ul>
            </li>
          )
        })}
      </ul>
      <div className="rounded-xl border border-line bg-white p-5">
        <h3 className="mb-3 font-bold">Add a time slot</h3>
        <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr_auto] sm:items-end">
          <SelectField label="Day" value={s.day} onChange={(e) => setS({ ...s, day: Number(e.target.value) })}>{DAY_NAMES.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</SelectField>
          <TextField label="From" type="time" value={s.start} onChange={(e) => setS({ ...s, start: e.target.value })} />
          <TextField label="To" type="time" value={s.end} onChange={(e) => setS({ ...s, end: e.target.value })} />
          <Button loading={busy} onClick={() => void add()}><CalendarPlus className="size-4" />Add</Button>
        </div>
        <p className="mt-2 text-xs">Slots on the same day can’t overlap. Times are India Standard Time.</p>
      </div>
    </div>
  )
}

// ---------- verification documents ----------
export function Documents({ dash, run }: { dash: TutorDashboard; run: RunAction }) {
  const [refs, setRefs] = useState<Record<'identity' | 'qualification', string>>({ identity: '', qualification: '' })
  const [files, setFiles] = useState<Record<'identity' | 'qualification', File | null>>({ identity: null, qualification: null })
  const [busy, setBusy] = useState<'identity' | 'qualification' | null>(null)
  useReportUnsaved(refs.identity.trim() !== '' || refs.qualification.trim() !== '' || !!files.identity || !!files.qualification)
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(['identity', 'qualification'] as const).map((type) => {
        const latest = dash.verifications.find((v) => v.verification_type === type)
        const canUpload = !latest || latest.status === 'rejected'
        return (
          <section key={type} className="card p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-bold capitalize"><FileCheck2 className="size-5 text-forest" />{type} document</h3>
              <StatusPill status={latest?.status ?? 'missing'} />
            </div>
            <p className="mt-3 text-sm">
              {!latest ? 'Nothing uploaded yet.' : latest.status === 'pending' ? 'Awaiting review.' : `${latest.status === 'approved' ? 'Approved' : 'Rejected'}${latest.reviewed_at ? ` on ${formatDate(latest.reviewed_at)}` : ''}.`}
            </p>
            {canUpload && (
              <div className="mt-4 space-y-2">
                {apiIsLive ? <>
                  <label className="label" htmlFor={`verification-${type}`}>Choose a PDF, JPG or PNG file</label>
                  <input key={files[type]?.name ?? 'empty'} id={`verification-${type}`} className="input" type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" onChange={(e) => setFiles({ ...files, [type]: e.currentTarget.files?.[0] ?? null })} />
                  <p className="text-xs">Maximum size: 3 MB. Your file is stored privately and only the review team can view it.</p>
                  {files[type] && <p className="text-sm" aria-live="polite">Selected: {files[type]!.name}</p>}
                  <Button size="sm" loading={busy === type} disabled={!files[type] || files[type]!.size > 3_000_000} onClick={async () => {
                    const file = files[type]
                    if (!file) return
                    setBusy(type)
                    const r = await run((api) => api.tutor.uploadVerification(type, file), 'Document submitted for review.')
                    setBusy(null)
                    if (r.ok) setFiles({ ...files, [type]: null })
                  }}>Upload for review</Button>
                </> : <>
                  <TextField label="Document reference" hint="Demo mode accepts a document reference. File uploads are available in API mode." value={refs[type]} onChange={(e) => setRefs({ ...refs, [type]: e.target.value })} placeholder={`${type}-document.pdf`} />
                  <Button size="sm" loading={busy === type} disabled={!refs[type].trim()} onClick={async () => {
                    setBusy(type)
                    const r = await run((api) => api.tutor.submitVerification({ verification_type: type, document_reference: refs[type].trim() }), 'Document submitted for review.')
                    setBusy(null)
                    if (r.ok) setRefs({ ...refs, [type]: '' })
                  }}>Submit for checking</Button>
                </>}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
