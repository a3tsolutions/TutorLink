import { useState, type ReactNode } from 'react'
import { Button } from './Button'
import { Dialog } from './Dialog'

/**
 * "Are you sure?" before a sensitive action.
 * `onConfirm` may be async. The dialog closes when it resolves to anything but `false`, so a failed action keeps the dialog open
 * (the error toast is shown by the caller). The confirm button is disabled while the action runs, so it cannot fire twice,
 * and the dialog cannot be dismissed mid-request.
 */
export function ConfirmDialog({ open, title, confirm, tone = 'danger', onClose, onConfirm, children }: {
  open: boolean
  title: string
  confirm: string
  tone?: 'danger' | 'primary'
  onClose: () => void
  onConfirm: () => boolean | void | Promise<boolean | void>
  children?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onClose={() => { if (!busy) onClose() }} title={title}>
      <div className="space-y-4 text-sm">
        {children && <div className="wrap-safe">{children}</div>}
        <div className="flex flex-wrap gap-2">
          <Button variant={tone} loading={busy} onClick={async () => {
            if (busy) return
            setBusy(true)
            let ok: boolean | void = false
            try { ok = await onConfirm() } finally { setBusy(false) }
            if (ok !== false) onClose()
          }}>{confirm}</Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  )
}
