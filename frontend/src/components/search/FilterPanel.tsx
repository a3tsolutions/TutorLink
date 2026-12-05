import { useId, useState } from 'react'
import { useReferenceData } from '../../data/useReferenceData'
import { localitiesFor } from '../../data/locationAreas'
import { DAY_NAMES, TEACHING_MODES, type Filters } from '../../data/discovery'
import { formatINR } from '../../lib/format'
import { SelectField } from '../ui/Field'
import { Segmented } from '../ui/misc'
import { ModeIcon, MODE_SHORT } from '../ui/Mode'

export const BUDGETS = [3000, 5000, 8000, 12000, 16000]
const EXPERIENCE = [0, 2, 5, 10]
const num = (v: string) => (v ? Number(v) : null)
const id = (v: string) => (v ? v : null)

export function ModeToggle({ value, onChange }: { value: Filters['mode']; onChange: (m: Filters['mode']) => void }) {
  return <Segmented label="Teaching mode" value={value} onChange={onChange}
    options={TEACHING_MODES.map((m) => ({ value: m, label: MODE_SHORT[m], icon: <ModeIcon mode={m} /> }))} />
}

export function FilterPanel({ f, set }: { f: Filters; set: (patch: Partial<Filters>) => void }) {
  const { lookups: L, status, error, refetch } = useReferenceData()
  // The panel can be on the page twice (desktop sidebar and the mobile drawer), so each gets its own radio group name.
  const expName = useId()
  // Service Area picked before a Locality exists; once a Locality is chosen its own Service Area is used.
  const [pickedArea, setPickedArea] = useState('')
  if (!L) {
    return status === 'error' ? (
      <div className="space-y-3" role="alert">
        <ModeToggle value={f.mode} onChange={(mode) => set({ mode })} />
        <p className="text-sm">{error ?? 'Could not load the filter options.'}</p>
        <button type="button" className="text-sm font-semibold text-forest underline" onClick={refetch}>Try again</button>
      </div>
    ) : (
      <div className="space-y-5" aria-busy="true" aria-label="Loading filters">
        <ModeToggle value={f.mode} onChange={(mode) => set({ mode })} />
        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-12 w-full" aria-hidden />)}
      </div>
    )
  }
  const serviceArea = L.localities.find((l) => l.locality_id === f.locality_id)?.city ?? pickedArea
  const localityOptions = serviceArea ? localitiesFor(L.localities, serviceArea) : []
  return (
    <div className="space-y-5">
      <ModeToggle value={f.mode} onChange={(mode) => set({ mode })} />
      {f.mode !== 'online' && (
        <>
          <SelectField label="Region" required value={serviceArea} onChange={(e) => { setPickedArea(e.target.value); set({ locality_id: null }) }}>
            <option value="">Choose Region</option>{L.serviceAreas.map((n) => <option key={n} value={n}>{n}</option>)}
          </SelectField>
          <SelectField label="Locality" required hint={f.mode === 'home' ? 'Matched to the areas tutors travel to.' : 'Tutors whose home is in this area.'} value={f.locality_id ?? ''} onChange={(e) => set({ locality_id: id(e.target.value) })}>
            <option value="">{serviceArea ? 'Choose locality' : 'Choose a Region first'}</option>{localityOptions.map((l) => <option key={l.locality_id} value={l.locality_id}>{l.locality_name}</option>)}
          </SelectField>
        </>
      )}
      <SelectField label="Subject" value={f.subject_id ?? ''} onChange={(e) => set({ subject_id: id(e.target.value) })}>
        <option value="">Any subject</option>{L.subjects.map((s) => <option key={s.subject_id} value={s.subject_id}>{s.subject_name}</option>)}
      </SelectField>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Board" value={f.board_id ?? ''} onChange={(e) => set({ board_id: id(e.target.value) })}>
          <option value="">Any</option>{L.boards.map((b) => <option key={b.board_id} value={b.board_id}>{b.board_name}</option>)}
        </SelectField>
        <SelectField label="Class / year" value={f.grade_id ?? ''} onChange={(e) => set({ grade_id: id(e.target.value) })}>
          <option value="">Any</option>{L.grades.map((g) => <option key={g.grade_id} value={g.grade_id}>{g.grade_name}</option>)}
        </SelectField>
      </div>
      <SelectField label="Teaching language" value={f.language_id ?? ''} onChange={(e) => set({ language_id: id(e.target.value) })}>
        <option value="">Any language</option>{L.languages.map((l) => <option key={l.language_id} value={l.language_id}>{l.language_name}</option>)}
      </SelectField>
      <SelectField label="Monthly budget" hint="Hourly and per-session fees are estimated at 12 sessions a month." value={f.budget ?? ''} onChange={(e) => set({ budget: num(e.target.value) })}>
        <option value="">No limit</option>{BUDGETS.map((b) => <option key={b} value={b}>Up to {formatINR(b)}</option>)}
      </SelectField>
      <fieldset>
        <legend className="label">Experience</legend>
        <div className="grid grid-cols-2 gap-2">
          {EXPERIENCE.map((y) => (
            <label key={y} className={`press cursor-pointer rounded-lg border px-3 py-2 text-center text-sm font-semibold transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-amber ${f.exp === y ? 'border-forest bg-forest text-ivory' : 'border-line bg-white text-forest hover:border-forest/40'}`}>
              <input type="radio" name={expName} className="sr-only" checked={f.exp === y} onChange={() => set({ exp: y })} />
              {y === 0 ? 'Any' : `${y}+ years`}
            </label>
          ))}
        </div>
      </fieldset>
      <SelectField label="Available on" value={f.day ?? ''} onChange={(e) => set({ day: num(e.target.value) })}>
        <option value="">Any day</option>{DAY_NAMES.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
      </SelectField>
    </div>
  )
}
