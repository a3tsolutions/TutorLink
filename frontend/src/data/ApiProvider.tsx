import { lazy, Suspense, useContext, type ReactNode } from 'react'
import { DATA_MODE, type TutorLinkApi } from '../api'
import { ApiContext, HTTP_CONTEXT, type ApiContextValue } from './apiContext'

const DemoApiProvider = lazy(() => import('./DemoApiProvider'))

export function ApiProvider({ children }: { children: ReactNode }) {
  if (DATA_MODE === 'demo') {
    return (
      <Suspense fallback={<div className="container-page py-16" role="status">Loading demo data…</div>}>
        <DemoApiProvider>{children}</DemoApiProvider>
      </Suspense>
    )
  }
  return <ApiContext.Provider value={HTTP_CONTEXT}>{children}</ApiContext.Provider>
}

function useApiContext(): ApiContextValue {
  const c = useContext(ApiContext)
  if (!c) throw new Error('useApi must be used inside ApiProvider')
  return c
}

export function useApi(): TutorLinkApi {
  return useApiContext().api
}

/** Changes when demo data changes (demo mode); constant in API mode. Used by useApiQuery to reload. */
export function useApiVersion(): number {
  return useApiContext().version
}
