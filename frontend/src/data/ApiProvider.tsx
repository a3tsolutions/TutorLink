import { useContext, type ReactNode } from 'react'
import type { TutorLinkApi } from '../api'
import { ApiContext, HTTP_CONTEXT } from './apiContext'

export function ApiProvider({ children }: { children: ReactNode }) {
  return <ApiContext.Provider value={HTTP_CONTEXT}>{children}</ApiContext.Provider>
}

export function useApi(): TutorLinkApi {
  const c = useContext(ApiContext)
  if (!c) throw new Error('useApi must be used inside ApiProvider')
  return c.api
}
