/**
 * Unsaved-changes guard for screens made of several editors (the tutor dashboard).
 *
 * - The screen calls `useUnsavedRegistry()` once, wraps its content in `<UnsavedProvider registry={...}>`,
 *   and calls `confirmLeave()` before it switches tab. Leaving a tab unmounts its editors, so typed text would be lost.
 * - Each editor calls `useReportUnsaved(isDirty)`. Outside a provider that call does nothing.
 * - While any editor is dirty the browser also asks before the page is closed or reloaded.
 * In-app links to other routes are not intercepted (that needs a data router); only tab changes and page unload are covered.
 */
import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react'

interface Registry { set: (key: string, dirty: boolean) => void }
const Ctx = createContext<Registry | null>(null)

export function useUnsavedRegistry() {
  const dirty = useRef(new Set<string>())
  const registry = useRef<Registry>({ set: (key, isDirty) => { if (isDirty) dirty.current.add(key); else dirty.current.delete(key) } })
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty.current.size) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])
  /** True when nothing is unsaved, or the person agrees to discard what is. */
  const confirmLeave = () => !dirty.current.size || window.confirm('You have changes that are not saved yet. Leave this tab and discard them?')
  return { registry: registry.current, confirmLeave }
}

export function UnsavedProvider({ registry, children }: { registry: Registry; children: ReactNode }) {
  return <Ctx.Provider value={registry}>{children}</Ctx.Provider>
}

/** Reports whether this editor holds typed changes that are not saved. Cleared automatically when the editor unmounts. */
export function useReportUnsaved(dirty: boolean) {
  const registry = useContext(Ctx)
  const key = useId()
  useEffect(() => {
    registry?.set(key, dirty)
    return () => registry?.set(key, false)
  }, [registry, key, dirty])
}
