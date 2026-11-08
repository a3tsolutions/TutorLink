import { describe, expect, it, vi } from 'vitest'

// ClientState imports the '../api' barrel, which builds the HTTP client on import. Only toId is used here, so the barrel is
// replaced by the real ids module (vi.mock is hoisted above the import below).
vi.mock('../api', async () => ({ toId: (await import('../api/ids')).toId }))

import { migrateIdList, migratePrefs } from './ClientState'

describe('migrateIdList (saved and compare lists loaded from the browser)', () => {
  it('returns an empty list for anything that is not an array', () => {
    for (const raw of [null, undefined, 'abc', 5, {}, { length: 2 }]) expect(migrateIdList(raw)).toEqual([])
  })

  it('converts numeric ids from older versions to string ids and keeps string ids', () => {
    expect(migrateIdList([1, '2', 30])).toEqual(['1', '2', '30'])
  })

  it('removes duplicates, including a number and its string form, and keeps the first position', () => {
    expect(migrateIdList(['5', 5, '6', '5'])).toEqual(['5', '6'])
  })

  it('drops invalid entries instead of failing', () => {
    expect(migrateIdList([1, -1, 1.5, 'abc', '', null, undefined, {}, [], Number.NaN, 2 ** 60, '2'])).toEqual(['1', '2'])
  })

  it('keeps a very large id that arrives as a string, unchanged', () => {
    expect(migrateIdList(['9007199254740993'])).toEqual(['9007199254740993'])
  })

  it('is idempotent', () => {
    const once = migrateIdList([3, '4', 3])
    expect(migrateIdList(once)).toEqual(once)
  })
})

describe('migratePrefs (search preferences loaded from the browser)', () => {
  const DEFAULTS = { mode: 'home', locality_id: null, budget: null }

  it('uses the defaults for missing or malformed data', () => {
    for (const raw of [null, undefined, 'x', 7, [], {}]) expect(migratePrefs(raw)).toEqual(DEFAULTS)
  })

  it('converts a numeric locality id and keeps valid values', () => {
    expect(migratePrefs({ mode: 'online', locality_id: 12, budget: 800 })).toEqual({ mode: 'online', locality_id: '12', budget: 800 })
    expect(migratePrefs({ mode: 'tutor_home', locality_id: '4', budget: 1.5 })).toEqual({ mode: 'tutor_home', locality_id: '4', budget: 1.5 })
  })

  it('falls back field by field', () => {
    expect(migratePrefs({ mode: 'teleport', locality_id: 'abc', budget: 0 })).toEqual(DEFAULTS)
    expect(migratePrefs({ mode: 'online', budget: -5 })).toEqual({ mode: 'online', locality_id: null, budget: null })
    expect(migratePrefs({ budget: Number.POSITIVE_INFINITY })).toEqual(DEFAULTS)
    expect(migratePrefs({ budget: '500' })).toEqual(DEFAULTS)
  })
})
