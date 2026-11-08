import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { ShieldAlert, WifiOff } from 'lucide-react'
import { apiIsLive, type Role } from '../api'
import { Button, ButtonLink } from '../components/ui/Button'
import { EmptyState } from '../components/ui/misc'
import { useAuth } from './AuthProvider'

/**
 * Role-based route guard.
 * API mode: waits for the session check, sends anonymous visitors to /login, and shows a clear
 * "not allowed" screen to the wrong role. Demo mode: passes through, because demo identity is
 * chosen from the Demo menu and there are no real accounts to protect.
 * This is a convenience for the UI only; the backend must enforce permissions on every request.
 */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { status, user, error, retry } = useAuth()
  const location = useLocation()
  if (!apiIsLive) return <>{children}</>

  if (status === 'loading') {
    return <div role="status" className="container-page py-20 text-center text-sm font-semibold">Checking your session…</div>
  }
  if (status === 'error') {
    return (
      <div className="container-page py-12">
        <EmptyState icon={<WifiOff className="size-6" />} title="We couldn’t check your session" action={<Button onClick={retry}>Try again</Button>}>
          {error}
        </EmptyState>
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (!roles.includes(user.role)) {
    return (
      <div className="container-page py-12">
        <EmptyState icon={<ShieldAlert className="size-6" />} title="This page isn’t available for your account" action={<ButtonLink to="/">Go to the home page</ButtonLink>}>
          You are signed in as {user.role === 'tutor' ? 'a tutor' : user.role === 'parent' ? 'a parent' : 'an admin'}.
        </EmptyState>
      </div>
    )
  }
  // A suspended account is not blocked here (what a suspended session may still do is a backend rule, BD-1), but the person is told why actions may fail.
  if (user.account_status === 'suspended') {
    return (
      <>
        <div role="alert" className="container-page pt-6">
          <p className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm font-semibold text-forest-deep"><ShieldAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />Your account is suspended. Some actions may be refused. Contact support if you think this is a mistake.</p>
        </div>
        {children}
      </>
    )
  }
  return <>{children}</>
}
