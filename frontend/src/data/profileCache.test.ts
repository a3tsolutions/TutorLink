import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/errors'
import type { TutorLinkApi } from '../api/services'
import type { PublicTutorProfile } from '../api/types'
import { PROFILE_CACHE_MAX_ENTRIES, PROFILE_CACHE_TTL_MS, cachedProfile } from './profileCache'

const profile = (id: string) => ({ tutor_id: id }) as unknown as PublicTutorProfile
const apiError = (kind: ConstructorParameters<typeof ApiError>[0]['kind'], status: number) => new ApiError({ kind, status, message: `failed ${status}` })

/** A fake API with only discovery.profile, and the spy that counts its calls. */
function fakeApi(impl: (id: string) => Promise<PublicTutorProfile> = (id) => Promise.resolve(profile(id))) {
  const spy = vi.fn(impl)
  return { api: { discovery: { profile: spy } } as unknown as TutorLinkApi, spy }
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0) })
afterEach(() => { vi.useRealTimers() })

describe('cachedProfile', () => {
  it('shares one request between concurrent callers for the same id', async () => {
    const { api, spy } = fakeApi()
    const [a, b] = await Promise.all([cachedProfile(api, 1, '7'), cachedProfile(api, 1, '7')])
    expect(spy).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    expect(a?.tutor_id).toBe('7')
  })

  it('asks separately for different ids', async () => {
    const { api, spy } = fakeApi()
    await Promise.all([cachedProfile(api, 1, '1'), cachedProfile(api, 1, '2')])
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('serves a repeat request from memory until the time limit, then asks the server again', async () => {
    const { api, spy } = fakeApi()
    await cachedProfile(api, 1, '1')
    vi.setSystemTime(PROFILE_CACHE_TTL_MS - 1)
    await cachedProfile(api, 1, '1')
    expect(spy).toHaveBeenCalledTimes(1)
    vi.setSystemTime(PROFILE_CACHE_TTL_MS)
    await cachedProfile(api, 1, '1')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('never keeps a failed request, so a retry asks the server again', async () => {
    const err = apiError('server', 500)
    const { api, spy } = fakeApi()
    spy.mockRejectedValueOnce(err)
    await expect(cachedProfile(api, 1, '1')).rejects.toBe(err)
    await expect(cachedProfile(api, 1, '1')).resolves.toMatchObject({ tutor_id: '1' })
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('does not keep a network failure either', async () => {
    const { api, spy } = fakeApi()
    spy.mockRejectedValueOnce(apiError('network', 0))
    await expect(cachedProfile(api, 1, '1')).rejects.toBeInstanceOf(ApiError)
    await cachedProfile(api, 1, '1')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('returns null for a tutor that is not public and remembers that for the same short time', async () => {
    const { api, spy } = fakeApi()
    spy.mockRejectedValue(apiError('not_found', 404))
    await expect(cachedProfile(api, 1, '9')).resolves.toBeNull()
    await expect(cachedProfile(api, 1, '9')).resolves.toBeNull()
    expect(spy).toHaveBeenCalledTimes(1)
    vi.setSystemTime(PROFILE_CACHE_TTL_MS)
    await cachedProfile(api, 1, '9')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('starts a fresh cache when the data version changes', async () => {
    const { api, spy } = fakeApi()
    await cachedProfile(api, 1, '1')
    await cachedProfile(api, 2, '1')
    await cachedProfile(api, 2, '1')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('keeps a separate cache for each API instance', async () => {
    const one = fakeApi()
    const two = fakeApi()
    await cachedProfile(one.api, 1, '1')
    await cachedProfile(two.api, 1, '1')
    expect(one.spy).toHaveBeenCalledTimes(1)
    expect(two.spy).toHaveBeenCalledTimes(1)
  })

  it('forgets the oldest entries beyond the size limit', async () => {
    const { api, spy } = fakeApi()
    for (let i = 0; i <= PROFILE_CACHE_MAX_ENTRIES; i++) await cachedProfile(api, 1, String(i)) // one more than the limit
    expect(spy).toHaveBeenCalledTimes(PROFILE_CACHE_MAX_ENTRIES + 1)
    await cachedProfile(api, 1, String(PROFILE_CACHE_MAX_ENTRIES)) // newest: still cached
    expect(spy).toHaveBeenCalledTimes(PROFILE_CACHE_MAX_ENTRIES + 1)
    await cachedProfile(api, 1, '0') // oldest: was dropped
    expect(spy).toHaveBeenCalledTimes(PROFILE_CACHE_MAX_ENTRIES + 2)
  })
})
