import { SPECIFIC_AREA_MAX, compareText, emptyArea, localitiesFor, locationErrors, selectAreas, type LocalityChoice, type LocationArea, type LocationState } from '../../data/locationAreas'
import { ChipGroup, SelectField, TextField } from '../ui/Field'

interface Props {
  value: LocationState
  serviceAreas: string[]
  localities: LocalityChoice[]
  showErrors?: boolean
  onChange: (patch: Partial<Pick<LocationState, 'tutor_home_area' | 'student_home_areas'>>) => void
}

function Details({ area, localities, onChange }: { area: LocationArea; localities: LocalityChoice[]; onChange: (a: LocationArea) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectField label="Locality" hint="Optional" value={area.locality_id ?? ''} onChange={(e) => onChange({ ...area, locality_id: e.target.value || null })}>
        <option value="">Any in {area.service_area}</option>
        {localitiesFor(localities, area.service_area).map((l) => <option key={l.locality_id} value={l.locality_id}>{l.locality_name}</option>)}
      </SelectField>
      <TextField label="Nearby landmark" hint="Optional. Parents can see this, so don’t enter your exact address." maxLength={SPECIFIC_AREA_MAX} value={area.specific_area ?? ''} onChange={(e) => onChange({ ...area, specific_area: e.target.value })} />
    </div>
  )
}

/** Location fields for the selected in-person modes. Renders nothing for online-only. */
export function LocationAreaFields({ value, serviceAreas, localities, showErrors, onChange }: Props) {
  const errors = showErrors ? locationErrors(value) : {}
  const home = value.tutor_home_area
  return (
    <>
      {value.offers_tutor_home_tuition && (
        <fieldset className="rise space-y-3 rounded-xl border border-line p-4">
          <legend className="label">At tutor’s home</legend>
          <SelectField label="Region" required error={errors.tutor_home_area} value={home?.service_area ?? ''} onChange={(e) => onChange({ tutor_home_area: e.target.value ? emptyArea(e.target.value) : null })}>
            <option value="">Select</option>
            {serviceAreas.map((n) => <option key={n} value={n}>{n}</option>)}
          </SelectField>
          {home && <Details area={home} localities={localities} onChange={(a) => onChange({ tutor_home_area: a })} />}
        </fieldset>
      )}
      {value.offers_home_tuition && (
        <fieldset className="rise space-y-3 rounded-xl border border-line p-4">
          <legend className="label">At student’s home</legend>
          <ChipGroup legend="Region" required error={errors.student_home_areas} options={serviceAreas.map((n) => ({ value: n, label: n }))}
            value={value.student_home_areas.map((a) => a.service_area)} onChange={(names) => onChange({ student_home_areas: selectAreas(value.student_home_areas, names) })} />
          {[...value.student_home_areas].sort((a, b) => compareText(a.service_area, b.service_area)).map((area) => (
            <div key={area.service_area} role="group" aria-label={area.service_area} className="space-y-2">
              <p className="text-sm font-bold text-forest-deep">{area.service_area}</p>
              <Details area={area} localities={localities} onChange={(a) => onChange({ student_home_areas: value.student_home_areas.map((x) => (x.service_area === a.service_area ? a : x)) })} />
            </div>
          ))}
        </fieldset>
      )}
    </>
  )
}
