/**
 * Who is using the app: the signed-in user from AuthProvider (the backend owns the session).
 * `user` is for display and for choosing which UI to show. It is never sent back as proof of identity.
 */
import type { SessionUser } from '../api'
import { useAuth } from '../auth/AuthProvider'

export interface Viewer { user: SessionUser | null; loading: boolean }

export function useViewer(): Viewer {
  const auth = useAuth()
  return { user: auth.user, loading: auth.status === 'loading' }
}
