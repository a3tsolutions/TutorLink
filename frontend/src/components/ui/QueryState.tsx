import type { ReactNode } from 'react'
import { WifiOff } from 'lucide-react'
import { Button } from './Button'
import { EmptyState } from './misc'

/** A failed load with a retry. Shows the readable message from userMessage(); never stands in for data. */
export function LoadError({ title = 'We couldn’t load this', message, onRetry }: { title?: string; message?: string | null; onRetry: () => void }) {
  return (
    <EmptyState icon={<WifiOff className="size-6" />} title={title} action={<Button onClick={onRetry}>Try again</Button>}>
      {message ?? 'Something went wrong. Please try again.'}
    </EmptyState>
  )
}

/** Placeholder blocks while the first load runs. */
export function LoadingBlock({ rows = 3, children }: { rows?: number; children?: ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="grid gap-3">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
      {children}
    </div>
  )
}
