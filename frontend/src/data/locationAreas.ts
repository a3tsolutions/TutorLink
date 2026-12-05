/** Rules for the dependent Service Area / Locality / Specific Area fields. Mirrors the PATCH /v1/me/tutor/profile checks. */
export interface LocationArea { service_area: string; locality_id: string | null; specific_area: string | null }
export interface LocalityChoice { locality_id: string; locality_name: string; city: string; is_listed?: boolean }
export interface LocationState {
  offers_home_tuition: boolean
  offers_tutor_home_tuition: boolean
  tutor_home_area: LocationArea | null
  student_home_areas: LocationArea[]
}

export const SPECIFIC_AREA_MAX = 200

export const emptyArea = (service_area: string): LocationArea => ({ service_area, locality_id: null, specific_area: null })

/** What parents read: "Service Area · Locality · Specific Area", leaving out the parts that were not chosen or entered. */
export const describePlace = (p: { service_area: string; locality_name?: string | null; specific_area?: string | null }) =>
  [p.service_area, p.locality_name, p.specific_area?.trim()].filter(Boolean).join(' · ')

/** Alphabetical order for area names (case-insensitive, numbers in natural order). */
export const compareText = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true })

/** Only approved localities of the chosen Service Area, A to Z. */
export const localitiesFor = (localities: LocalityChoice[], serviceArea: string) =>
  localities.filter((l) => l.is_listed && l.city === serviceArea).sort((a, b) => compareText(a.locality_name, b.locality_name))

/** Adds and removes student-home areas, keeping what was typed for the ones that stay. */
export const selectAreas = (current: LocationArea[], names: string[]) =>
  names.map((n) => current.find((a) => a.service_area === n) ?? emptyArea(n))

const clean = (a: LocationArea): LocationArea => ({ ...a, specific_area: a.specific_area?.trim() || null })

/** The location part of a profile patch. A mode that is off sends nothing, so its saved areas are kept. */
export function locationPatch(s: LocationState): { tutor_home_area?: LocationArea | null; student_home_areas?: LocationArea[] } {
  return {
    ...(s.offers_tutor_home_tuition ? { tutor_home_area: s.tutor_home_area && clean(s.tutor_home_area) } : {}),
    ...(s.offers_home_tuition ? { student_home_areas: s.student_home_areas.map(clean) } : {}),
  }
}

export function locationErrors(s: LocationState): { tutor_home_area?: string; student_home_areas?: string } {
  const tooLong = (a: LocationArea) => (a.specific_area?.trim().length ?? 0) > SPECIFIC_AREA_MAX
  const long = `Keep the nearby landmark within ${SPECIFIC_AREA_MAX} characters.`
  const errors: { tutor_home_area?: string; student_home_areas?: string } = {}
  if (s.offers_tutor_home_tuition) {
    if (!s.tutor_home_area) errors.tutor_home_area = 'Choose the Region of your home.'
    else if (tooLong(s.tutor_home_area)) errors.tutor_home_area = long
  }
  if (s.offers_home_tuition) {
    if (!s.student_home_areas.length) errors.student_home_areas = 'Choose at least one Region.'
    else if (s.student_home_areas.some(tooLong)) errors.student_home_areas = long
  }
  return errors
}
