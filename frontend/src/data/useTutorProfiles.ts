/**
 * Loads the public profiles of a list of tutor ids (saved tutors) through api.discovery.profile.
 * Only runs when `enabled`, so a dashboard does not make one request per saved tutor until that list is opened.
 * A tutor that is no longer public (404) is skipped; any other failure makes the whole load fail so the person can retry.
 */
import { useMemo } from 'react'
import { type Id, type PublicTutorProfile } from '../api'
import { useApiVersion } from './ApiProvider'
import { cachedProfile } from './profileCache'
import { toTutorModel, type TutorModel } from './tutorModel'
import { useApiQuery } from './useApiQuery'
import { useReferenceData } from './useReferenceData'

export interface TutorProfilesResult {
  status: 'idle' | 'loading' | 'ready' | 'error'
  tutors: TutorModel[] | undefined
  /** How many requested tutors are no longer public. */
  unavailable: number
  error: string | null
  refetch: () => void
}

export function useTutorProfiles(ids: readonly Id[], enabled: boolean): TutorProfilesResult {
  const ref = useReferenceData()
  const version = useApiVersion()
  const L = ref.lookups
  const key = ids.join(',')
  // Through the shared cache (data/profileCache.ts): not_found comes back as null, other failures reject and are not cached.
  const q = useApiQuery((api) => Promise.all(ids.map((id) => cachedProfile(api, version, id))), [key], { enabled })
  const tutors = useMemo(() => {
    if (!q.data || !L) return undefined
    // Only tutors still in the list: an unsaved tutor disappears at once, while the reload for the new list runs.
    const wanted = new Set(key ? key.split(',') : [])
    return q.data.filter((p): p is PublicTutorProfile => p !== null).map((p) => toTutorModel(p, L)).filter((t) => wanted.has(t.tutor_id))
  }, [q.data, L, key])
  const failed = q.status === 'error' || (ref.status === 'error' && !L)
  const status = !enabled ? 'idle' : failed ? 'error' : tutors ? 'ready' : 'loading'
  return {
    status, tutors, unavailable: q.data ? q.data.filter((p) => p === null).length : 0,
    error: q.error ?? ref.error, refetch: () => { q.refetch(); ref.refetch() },
  }
}
