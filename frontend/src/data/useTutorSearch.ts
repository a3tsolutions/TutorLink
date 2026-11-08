/**
 * Discovery data hooks: search results and lists of tutors by id, as TutorModel (string ids), through the shared TutorLinkApi.
 * Works the same in demo mode (demo adapter) and API mode (HTTP client). Failures surface as `error`; nothing is replaced by demo data.
 *
 * `status` is 'loading' while a request is in flight, even if `tutors` still holds the previous result:
 * a screen can keep showing that list (marked busy) instead of flashing a skeleton on every filter change.
 */
import { useMemo } from 'react'
import { PAGE_SIZE_DEFAULT, type Id, type PublicTutorProfile } from '../api'
import { useClientState } from '../state/ClientState'
import { useApiVersion } from './ApiProvider'
import { canSearch, refineTutors, toSearchParams, type Filters } from './discovery'
import { cachedProfile } from './profileCache'
import { toTutorModel, type TutorModel } from './tutorModel'
import { useApiQuery, type QueryStatus } from './useApiQuery'
import { usePagedQuery } from './usePagedQuery'
import { useReferenceData } from './useReferenceData'

export interface TutorListResult {
  status: QueryStatus
  error: string | null
  tutors: TutorModel[] | undefined
  refetch: () => void
}

function combine(refStatus: QueryStatus, qStatus: QueryStatus, ready: boolean): QueryStatus {
  if (refStatus === 'error' || qStatus === 'error') return 'error'
  if (qStatus === 'idle') return 'idle'
  return ready && refStatus === 'ready' && qStatus === 'ready' ? 'ready' : 'loading'
}

/** Rows requested per page of search results (the backend's documented default page size). */
export const SEARCH_PAGE_SIZE = PAGE_SIZE_DEFAULT

export interface TutorSearchResult extends TutorListResult {
  /** More pages may exist. The client-side filters and sort apply only to the tutors loaded so far. */
  hasMore: boolean
  loadingMore: boolean
  moreError: string | null
  loadMore: () => void
}

/** Pages of rows from search_tutors for the server-side filters, then the client-side extras and sort on what has been loaded. */
export function useTutorSearch(f: Filters): TutorSearchResult {
  const ref = useReferenceData()
  const lookups = ref.lookups
  const key = JSON.stringify(toSearchParams(f))
  const q = usePagedQuery((api, offset, limit) => api.discovery.search({ ...toSearchParams(f), limit, offset }), [key], {
    pageSize: SEARCH_PAGE_SIZE, idOf: (r) => r.tutor_id, enabled: canSearch(f),
  })
  const all = useMemo(() => (q.data && lookups ? q.data.map((r) => toTutorModel(r, lookups)) : undefined), [q.data, lookups])
  const tutors = useMemo(() => (all ? refineTutors(all, f) : undefined), [all, f])
  return {
    status: combine(ref.status, q.status, !!tutors), tutors,
    error: ref.error ?? q.error,
    refetch: () => { ref.refetch(); q.refetch() },
    hasMore: q.hasMore, loadingMore: q.loadingMore, moreError: q.moreError, loadMore: q.loadMore,
  }
}

/**
 * Full public profile of each id, in the given order, through the short-lived shared cache (data/profileCache.ts).
 * Unpublished or missing tutors are left out; other failures are errors (and are never cached, so "Try again" asks the server again).
 */
function useProfilesFor(ids: Id[]): TutorListResult {
  const ref = useReferenceData()
  const version = useApiVersion()
  const lookups = ref.lookups
  const key = ids.join(',')
  const q = useApiQuery(async (api) => {
    const settled = await Promise.allSettled(ids.map((id) => cachedProfile(api, version, id)))
    const rows: PublicTutorProfile[] = []
    for (const s of settled) {
      if (s.status === 'rejected') throw s.reason
      if (s.value) rows.push(s.value) // null: that tutor is not public any more
    }
    return rows
  }, [key], { enabled: ids.length > 0 })
  const tutors = useMemo(() => {
    if (!ids.length) return []
    if (!q.data || !lookups) return undefined
    const models = q.data.map((p) => toTutorModel(p, lookups))
    return ids.flatMap((id) => models.filter((m) => m.tutor_id === id))
  }, [ids, q.data, lookups])
  const status: QueryStatus = ids.length ? combine(ref.status, q.status, !!tutors) : 'ready'
  return { status, tutors, error: ref.error ?? q.error, refetch: () => { ref.refetch(); q.refetch() } }
}

/** The compare list as full tutor models. */
export function useCompareTutors(): TutorListResult {
  return useProfilesFor(useClientState().compare)
}

/** The saved-tutors list as full tutor models. */
export function useSavedTutors(): TutorListResult {
  return useProfilesFor(useClientState().saved)
}
