import { useMemo, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import type { Role } from '../api'
import { createDemoApi } from '../demo/demoApi'
import { useStore } from '../db/store'
import { ApiContext, type ApiContextValue } from './apiContext'
import { demoActorFor } from './demoActor'

/** Demo only. Refs keep the adapter on the latest store and acting role. */
export default function DemoApiProvider({ children }: { children: ReactNode }) {
  const store = useStore()
  const { pathname } = useLocation()
  const storeRef = useRef(store)
  const actorRef = useRef<Role>(demoActorFor(pathname))
  storeRef.current = store
  actorRef.current = demoActorFor(pathname)
  const api = useMemo(() => createDemoApi(() => storeRef.current, () => actorRef.current), [])
  const seen = useRef({ db: store.db, session: store.session, n: 0 })
  if (seen.current.db !== store.db || seen.current.session !== store.session) {
    seen.current = { db: store.db, session: store.session, n: seen.current.n + 1 }
  }
  const version = seen.current.n
  const value = useMemo<ApiContextValue>(() => ({ api, version }), [api, version])
  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>
}
