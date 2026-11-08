/**
 * Who is using the app, in both modes.
 *   API mode:  the signed-in user from AuthProvider (the backend owns the session).
 *   Demo mode: the sample account for the current route, from the demo adapter's auth.currentUser().
 * `user` is for display and for choosing which UI to show. It is never sent back as proof of identity.
 */
import { apiIsLive, type SessionUser } from '../api'
import { useAuth } from '../auth/AuthProvider'
import { useApiQuery } from './useApiQuery'

export interface Viewer { user: SessionUser | null; loading: boolean }

export function useViewer(): Viewer {
  const auth = useAuth()
  const demo = useApiQuery((api) => api.auth.currentUser(), [], { enabled: !apiIsLive })
  if (apiIsLive) return { user: auth.user, loading: auth.status === 'loading' }
  return { user: demo.data ?? null, loading: demo.status === 'loading' && demo.data === undefined }
}
