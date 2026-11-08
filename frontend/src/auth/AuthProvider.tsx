/**
 * Session state for API mode. The backend owns authentication; this provider only mirrors
 * "who is signed in" (from GET /auth/me) so the UI can pick the right navigation and guard routes.
 * The user id it holds is for display and routing, never sent back as proof of identity.
 *
 * In demo mode there are no accounts: the provider stays anonymous, makes no network calls, and the
 * existing "Act as" demo menu remains the only way to switch sample people.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiIsLive, httpApi, onUnauthorized, userMessage, type LoginInput, type Role, type SessionUser, type SignUpInput } from '../api'

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'error'

export const homeFor = (role: Role) => (role === 'admin' ? '/admin' : role === 'tutor' ? '/dashboard/tutor' : '/dashboard/parent')

interface AuthValue {
  status: AuthStatus
  user: SessionUser | null
  /** Readable reason when status is 'error' (could not check the session). */
  error: string | null
  /** True after the backend rejected a request because the session ended. Cleared on next login. */
  sessionExpired: boolean
  login: (input: LoginInput) => Promise<SessionUser>
  register: (input: SignUpInput) => Promise<SessionUser>
  logout: () => Promise<void>
  retry: () => void
}

const Ctx = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const nav = useNavigate()
  const [user, setUser] = useState<SessionUser | null>(null)
  const [status, setStatus] = useState<AuthStatus>(apiIsLive ? 'loading' : 'anonymous')
  const [error, setError] = useState<string | null>(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const statusRef = useRef<AuthStatus>(status)
  statusRef.current = status

  const restore = useCallback(async () => {
    if (!apiIsLive) return
    setStatus('loading'); setError(null)
    try {
      const u = await httpApi.auth.currentUser()
      setUser(u); setStatus(u ? 'authenticated' : 'anonymous')
    } catch (e) {
      setError(userMessage(e)); setStatus('error')
    }
  }, [])

  useEffect(() => { void restore() }, [restore])

  // Any protected request that comes back 401 ends the local session and sends the person to log in.
  // A 401 while nobody is signed in (for example a public screen) is not an expired session and must not redirect.
  useEffect(() => {
    if (!apiIsLive) return
    return onUnauthorized(() => {
      if (statusRef.current !== 'authenticated') return
      setUser(null); setStatus('anonymous'); setSessionExpired(true)
      nav('/login', { replace: true })
    })
  }, [nav])

  const accept = useCallback((u: SessionUser) => { setUser(u); setStatus('authenticated'); setSessionExpired(false); return u }, [])
  const login = useCallback(async (input: LoginInput) => accept(await httpApi.auth.login(input)), [accept])
  const register = useCallback(async (input: SignUpInput) => accept(await httpApi.auth.signUp(input)), [accept])
  // If logout fails (for example offline) the error propagates and the person stays signed in: no false success.
  const logout = useCallback(async () => { await httpApi.auth.logout(); setUser(null); setStatus('anonymous') }, [])

  const value = useMemo<AuthValue>(() => ({ status, user, error, sessionExpired, login, register, logout, retry: () => { void restore() } }),
    [status, user, error, sessionExpired, login, register, logout, restore])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthValue {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth must be used inside AuthProvider')
  return c
}
