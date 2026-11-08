/**
 * Runs one mutation through the shared API and reports the outcome to the person.
 *
 *   const act = useAction()
 *   const r = await act(() => api.parent.deleteStudent(id), 'Student removed.')
 *   if (r.ok) ...
 *
 * Toasts: in API mode this hook shows the success text and any error. In demo mode the demo store already shows its own
 * success text and the text of rule failures (api status 422), so those two are not repeated; every other failure is shown.
 * A failure is always returned as { ok: false }; it is never reported as success and never turned into demo data.
 */
import { useCallback } from 'react'
import { apiIsLive, isApiError, userMessage } from '../api'
import { useClientState } from '../state/ClientState'

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: string }

export function useAction() {
  const { notify } = useClientState()
  return useCallback(async <T,>(run: () => Promise<T>, success?: string): Promise<ActionResult<T>> => {
    try {
      const value = await run()
      if (success && apiIsLive) notify(success)
      return { ok: true, value }
    } catch (e) {
      const error = userMessage(e)
      const alreadyShownByDemoStore = !apiIsLive && isApiError(e) && e.status === 422
      if (!alreadyShownByDemoStore) notify(error, 'error')
      return { ok: false, error }
    }
  }, [notify])
}
