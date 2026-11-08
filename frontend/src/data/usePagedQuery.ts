/**
 * Offset paging on top of useApiQuery, for lists whose endpoint takes `limit` and `offset`.
 *
 *   const q = usePagedQuery((api, offset, limit) => api.admin.reviews({ limit, offset }), [], { pageSize: 100, idOf: (r) => r.review_id })
 *   q.data      first page, then every page loaded with q.loadMore()
 *   q.hasMore   true while the last page came back exactly full (a backend that honours `limit` returns `pageSize` rows while more may follow)
 *
 * Works whether or not the backend honours limit and offset, and never loops or shows a row twice:
 *  - more than `pageSize` rows on the first page means the backend ignored `limit`: everything is already loaded, hasMore is false;
 *  - rows are de-duplicated by `idOf`, and a page that adds nothing new ends the list.
 * Pages after the first belong to the first page they followed: a reload of the first page (new filters, refetch) drops them.
 * A failed "load more" keeps the rows already shown and reports `moreError`; calling loadMore again retries.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { userMessage, type TutorLinkApi } from '../api'
import { useApi } from './ApiProvider'
import { useApiQuery, type QueryResult } from './useApiQuery'

export interface PagedResult<T> extends QueryResult<T[]> {
  hasMore: boolean
  loadingMore: boolean
  moreError: string | null
  loadMore: () => void
}

interface More<T> { base: T[]; rows: T[]; lastFull: boolean; loading: boolean; error: string | null }

export function usePagedQuery<T>(
  fetchPage: (api: TutorLinkApi, offset: number, limit: number) => Promise<T[]>,
  deps: readonly unknown[],
  options: { pageSize: number; idOf: (row: T) => string; enabled?: boolean },
): PagedResult<T> {
  const api = useApi()
  const { pageSize, idOf } = options
  const fetchRef = useRef(fetchPage)
  fetchRef.current = fetchPage
  const q = useApiQuery((a) => fetchPage(a, 0, pageSize), deps, { enabled: options.enabled })
  const [more, setMore] = useState<More<T> | null>(null)
  const extra = more && more.base === q.data ? more : null
  const hasMore = !!q.data && (extra ? extra.lastFull : q.data.length === pageSize)
  const data = useMemo(() => (q.data ? (extra ? [...q.data, ...extra.rows] : q.data) : undefined), [q.data, extra])

  const loadMore = useCallback(() => {
    const base = q.data
    if (!base || extra?.loading || q.status === 'loading') return // not while the first page is reloading: its rows are about to be replaced
    const earlier = extra?.rows ?? []
    const have = [...base, ...earlier]
    setMore({ base, rows: earlier, lastFull: true, loading: true, error: null })
    fetchRef.current(api, have.length, pageSize).then(
      (page) => {
        const seen = new Set(have.map(idOf))
        const fresh = page.filter((r) => !seen.has(idOf(r)))
        setMore((cur) => (cur && cur.base === base ? { base, rows: [...cur.rows, ...fresh], lastFull: page.length === pageSize && fresh.length > 0, loading: false, error: null } : cur))
      },
      (e: unknown) => setMore((cur) => (cur && cur.base === base ? { ...cur, loading: false, error: userMessage(e) } : cur)),
    )
  }, [api, q.data, q.status, extra, pageSize, idOf])

  return { ...q, data, hasMore, loadingMore: !!extra?.loading, moreError: extra?.error ?? null, loadMore }
}
