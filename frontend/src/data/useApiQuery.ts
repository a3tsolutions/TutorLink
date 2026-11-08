/**
 * Loads data through the shared TutorLinkApi (demo adapter or HTTP client, chosen by ApiProvider).
 *
 *   const q = useApiQuery((api) => api.discovery.search(params), [params])
 *   q.status: 'idle' | 'loading' | 'ready' | 'error'
 *
 * - `deps` must keep the same LENGTH on every render. Put in it everything `load` reads.
 * - A newer request always wins: a slow earlier response never overwrites a later one, and nothing is set after unmount.
 * - While reloading, the previous `data` is kept (status 'loading'). On failure `data` is cleared and `error` is a
 *   readable message from userMessage(); a failure is never turned into demo data or an empty list.
 * - `enabled: false` makes no request and reports 'idle'.
 * - It reloads automatically when demo data changes (ApiProvider's version). In API mode the caller calls `refetch()` after a mutation.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError, userMessage, type TutorLinkApi } from '../api'
import type { ApiErrorKind } from '../api/errors'
import { useApi, useApiVersion } from './ApiProvider'

export type QueryStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface QueryResult<T> {
  status: QueryStatus
  data: T | undefined
  error: string | null
  /** Kind of the failure when it was an ApiError (for example 'not_found'), else null. */
  errorKind: ApiErrorKind | null
  refetch: () => void
}

interface State<T> { status: QueryStatus; data: T | undefined; error: string | null; errorKind: ApiErrorKind | null }

export function useApiQuery<T>(
  load: (api: TutorLinkApi) => Promise<T>,
  deps: readonly unknown[],
  options: { enabled?: boolean } = {},
): QueryResult<T> {
  const api = useApi()
  const version = useApiVersion()
  const enabled = options.enabled ?? true
  const loadRef = useRef(load)
  loadRef.current = load
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<State<T>>({ status: enabled ? 'loading' : 'idle', data: undefined, error: null, errorKind: null })

  useEffect(() => {
    if (!enabled) { setState({ status: 'idle', data: undefined, error: null, errorKind: null }); return }
    let cancelled = false
    setState((s) => ({ status: 'loading', data: s.data, error: null, errorKind: null }))
    // The promise wrapper also turns a synchronous throw inside `load` into an 'error' state.
    Promise.resolve().then(() => loadRef.current(api)).then(
      (data) => { if (!cancelled) setState({ status: 'ready', data, error: null, errorKind: null }) },
      (e: unknown) => { if (!cancelled) setState({ status: 'error', data: undefined, error: userMessage(e), errorKind: isApiError(e) ? e.kind : null }) },
    )
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, version, enabled, tick, ...deps])

  const refetch = useCallback(() => setTick((t) => t + 1), [])
  return { status: state.status, data: state.data, error: state.error, errorKind: state.errorKind, refetch }
}
