/**
 * Client-only state: saved tutors, compare list, search preferences and toasts.
 * It is NOT business data and does not depend on the demo database, so it works the same in demo and API mode.
 *
 * Persistence keeps the existing localStorage keys ('saved', 'compare', 'prefs' under the "tutorlink:" prefix).
 * Older versions stored tutor and locality ids as numbers; they are converted to string ids when loaded
 * (idempotent: strings pass through unchanged, invalid entries are dropped) and written back in the new form.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { toId, type Id, type TeachingMode } from '../api'
import { load, save } from '../lib/storage'

export type ToastKind = 'success' | 'error' | 'info'
export interface Toast { id: number; text: string; kind: ToastKind }
export interface SearchPrefs { mode: TeachingMode; locality_id: Id | null; budget: number | null }

export const COMPARE_MAX = 3
const DEFAULT_PREFS: SearchPrefs = { mode: 'home', locality_id: null, budget: null }
const MODES: readonly TeachingMode[] = ['home', 'online', 'tutor_home']

function idOrNull(v: unknown): Id | null {
  try { return toId(v) } catch { return null }
}

/** Migrates a stored id list (numbers from older versions, or strings) to a de-duplicated list of string ids. */
export function migrateIdList(raw: unknown): Id[] {
  if (!Array.isArray(raw)) return []
  const out: Id[] = []
  for (const v of raw) {
    const id = idOrNull(v)
    if (id !== null && !out.includes(id)) out.push(id)
  }
  return out
}

/** Migrates stored search preferences (locality_id used to be a number). */
export function migratePrefs(raw: unknown): SearchPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const mode = MODES.find((m) => m === r.mode) ?? DEFAULT_PREFS.mode
  const budget = typeof r.budget === 'number' && Number.isFinite(r.budget) && r.budget > 0 ? r.budget : null
  return { mode, locality_id: idOrNull(r.locality_id), budget }
}

interface ClientStateValue {
  saved: Id[]
  toggleSaved: (id: Id) => void
  compare: Id[]
  toggleCompare: (id: Id) => void
  clearCompare: () => void
  prefs: SearchPrefs
  setPrefs: (p: SearchPrefs) => void
  toasts: Toast[]
  notify: (text: string, kind?: ToastKind) => void
  /** Clears saved tutors, the compare list and search preferences (used by "Reset demo data"). */
  resetClientState: () => void
}

const Ctx = createContext<ClientStateValue | null>(null)

export function ClientStateProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<Id[]>(() => migrateIdList(load<unknown>('saved', [])))
  const [compare, setCompare] = useState<Id[]>(() => migrateIdList(load<unknown>('compare', [])).slice(0, COMPARE_MAX))
  const [prefs, setPrefs] = useState<SearchPrefs>(() => migratePrefs(load<unknown>('prefs', null)))
  const [toasts, setToasts] = useState<Toast[]>([])

  useEffect(() => save('saved', saved), [saved])
  useEffect(() => save('compare', compare), [compare])
  useEffect(() => save('prefs', prefs), [prefs])

  const notify = useCallback((text: string, kind: ToastKind = 'success') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, kind }])
    // Errors stay longer: they explain what went wrong and are easy to miss in 3.6 seconds.
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 3600)
  }, [])

  const toggleSaved = useCallback((id: Id) => setSaved((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])), [])
  const toggleCompare = useCallback((id: Id) => {
    if (compare.includes(id)) setCompare(compare.filter((x) => x !== id))
    else if (compare.length >= COMPARE_MAX) notify(`You can compare up to ${COMPARE_MAX} tutors. Remove one first.`, 'info')
    else setCompare([...compare, id])
  }, [compare, notify])
  const clearCompare = useCallback(() => setCompare([]), [])
  const resetClientState = useCallback(() => { setSaved([]); setCompare([]); setPrefs(DEFAULT_PREFS) }, [])

  const value = useMemo<ClientStateValue>(() => ({
    saved, toggleSaved, compare, toggleCompare, clearCompare, prefs, setPrefs, toasts, notify, resetClientState,
  }), [saved, toggleSaved, compare, toggleCompare, clearCompare, prefs, toasts, notify, resetClientState])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useClientState(): ClientStateValue {
  const c = useContext(Ctx)
  if (!c) throw new Error('useClientState must be used inside ClientStateProvider')
  return c
}
