import { describe, expect, it } from 'vitest'
import { emptyArea, localitiesFor, locationErrors, locationPatch, selectAreas, type LocationState } from './locationAreas'

const state = (over: Partial<LocationState> = {}): LocationState =>
  ({ offers_home_tuition: false, offers_tutor_home_tuition: false, tutor_home_area: null, student_home_areas: [], ...over })

const localities = [
  { locality_id: '1', locality_name: 'Manpada', city: 'Thane', is_listed: true },
  { locality_id: '2', locality_name: 'Manpada', city: 'Kalyan-Dombivli', is_listed: true },
  { locality_id: '3', locality_name: 'Balkum', city: 'Thane', is_listed: false },
]

describe('location areas', () => {
  it('offers only listed localities of the chosen Service Area', () => {
    expect(localitiesFor(localities, 'Thane').map((l) => l.locality_id)).toEqual(['1'])
    expect(localitiesFor(localities, 'Mumbai')).toEqual([])
  })

  it('needs nothing and sends nothing for online only', () => {
    expect(locationErrors(state())).toEqual({})
    expect(locationPatch(state())).toEqual({})
  })

  it('requires an area for each selected in-person mode, independently', () => {
    const both = state({ offers_home_tuition: true, offers_tutor_home_tuition: true })
    expect(Object.keys(locationErrors(both)).sort()).toEqual(['student_home_areas', 'tutor_home_area'])
    expect(Object.keys(locationErrors({ ...both, tutor_home_area: emptyArea('Thane') }))).toEqual(['student_home_areas'])
  })

  it('keeps details of areas that stay selected', () => {
    const thane = { service_area: 'Thane', locality_id: '1', specific_area: 'Lake' }
    expect(selectAreas([thane], ['Thane', 'Mumbai'])).toEqual([thane, emptyArea('Mumbai')])
    expect(selectAreas([thane], ['Mumbai'])).toEqual([emptyArea('Mumbai')])
  })

  it('trims optional text and omits modes that are off', () => {
    const patch = locationPatch(state({
      offers_home_tuition: true, student_home_areas: [{ ...emptyArea('Thane'), specific_area: '  ' }], tutor_home_area: emptyArea('Mumbai'),
    }))
    expect(patch).toEqual({ student_home_areas: [emptyArea('Thane')] })
  })

  it('rejects landmark text over 200 characters', () => {
    const s = state({ offers_tutor_home_tuition: true, tutor_home_area: { ...emptyArea('Thane'), specific_area: 'x'.repeat(201) } })
    expect(locationErrors(s).tutor_home_area).toContain('200')
  })
})
