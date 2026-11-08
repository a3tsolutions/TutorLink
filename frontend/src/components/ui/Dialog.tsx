import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

/** Dialogs currently open, oldest first. Only the newest reacts to Escape and Tab, so a confirmation opened over a drawer closes on its own. */
const openDialogs: object[] = []

/** Accessible modal / side drawer: Esc closes, focus is trapped and restored. */
export function Dialog({ open, onClose, title, children, side, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; side?: 'left' | 'right'; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  // Callers usually pass an inline arrow for onClose. Keeping it in a ref means a parent re-render does not re-run the effect below
  // (which would move focus back to the first control while the person is typing). The effect depends on `open` only.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // A unique id per dialog, so nested dialogs do not share one aria-labelledby target.
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const me = {}
    openDialogs.push(me)
    const isTop = () => openDialogs[openDialogs.length - 1] === me
    const el = ref.current
    const focusables = () => el?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []
    focusables()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return
      if (e.key === 'Escape') onCloseRef.current()
      if (e.key === 'Tab') {
        const f = Array.from(focusables())
        if (!f.length) return
        const first = f[0], last = f[f.length - 1]
        // Focus can be outside the dialog (on <body>), or on a control inside it that is no longer tabbable (the focused button became
        // disabled while its request runs). In both cases bring it back to the first or last control instead of letting Tab leave the dialog.
        if (!f.includes(document.activeElement as HTMLElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      openDialogs.splice(openDialogs.indexOf(me), 1)
      if (!openDialogs.length) document.body.style.overflow = ''
      prev?.focus()
    }
  }, [open])

  if (!open) return null
  const panel = side === 'left'
    ? 'drawer-in fixed inset-y-0 left-0 w-[min(88vw,380px)] overflow-y-auto bg-ivory p-5'
    : side === 'right'
      ? 'drawer-right fixed inset-y-0 right-0 w-[min(100vw,560px)] overflow-y-auto bg-ivory p-5 sm:p-7'
      : `rise relative mx-auto mt-[8vh] max-h-[84vh] ${wide ? 'w-[min(94vw,720px)]' : 'w-[min(92vw,560px)]'} overflow-y-auto rounded-2xl bg-ivory p-6`
  // Portal to <body> so parents with backdrop-filter/transform can't trap the fixed overlay.
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="fade-in absolute inset-0 bg-forest-deep/50 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={panel} style={{ boxShadow: 'var(--shadow-lift)' }}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id={titleId} className="wrap-safe text-lg font-bold">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-2 text-forest hover:bg-sage/60" aria-label="Close"><X className="size-5" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}
