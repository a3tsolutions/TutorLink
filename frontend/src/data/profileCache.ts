/**
 * Short-lived shared cache for PUBLIC tutor profiles (FG-041).
 *
 * The compare tray, the Compare page and the saved-tutors lists each load the full public profile of every id they show.
 * Without a cache the tray repeated that on every route where it appears. Entries live for PROFILE_CACHE_TTL_MS, concurrent
 * requests for the same id share one promise, and a failed request is never kept, so "Try again" always asks the server again.
 *
 * Scope: public data only, in memory only (never stored), one cache per API instance. A new demo-data version (the demo store
 * changed) starts a fresh cache. A tutor that is not public (not_found) is cached as `null` for the same short time.
 * The tutor profile page itself does not use this cache: it always shows fresh data.
 */
import { isApiError } from '../api/errors'
import type { Id } from '../api/ids'
import type { TutorLinkApi } from '../api/services'
import type { PublicTutorProfile } from '../api/types'

export const PROFILE_CACHE_TTL_MS = 60_000
/** Upper bound on remembered profiles per API instance; the oldest entry is dropped first (Map keeps insertion order). */
export const PROFILE_CACHE_MAX_ENTRIES = 50

interface Entry { at: number; promise: Promise<PublicTutorProfile | null> }
const caches = new WeakMap<TutorLinkApi, { version: number; entries: Map<Id, Entry> }>()

/** The public profile of `id`, or null when that tutor is not published. Other failures reject. */
export function cachedProfile(api: TutorLinkApi, version: number, id: Id): Promise<PublicTutorProfile | null> {
  let cache = caches.get(api)
  if (!cache || cache.version !== version) {
    cache = { version, entries: new Map() }
    caches.set(api, cache)
  }
  const entries = cache.entries
  const hit = entries.get(id)
  if (hit && Date.now() - hit.at < PROFILE_CACHE_TTL_MS) return hit.promise
  const promise: Promise<PublicTutorProfile | null> = api.discovery.profile(id).catch((e: unknown) => {
    if (isApiError(e) && e.kind === 'not_found') return null
    if (entries.get(id)?.promise === promise) entries.delete(id)
    throw e
  })
  entries.delete(id) // an expired entry is replaced, and re-inserting keeps the Map ordered oldest first
  entries.set(id, { at: Date.now(), promise })
  while (entries.size > PROFILE_CACHE_MAX_ENTRIES) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
  }
  return promise
}
