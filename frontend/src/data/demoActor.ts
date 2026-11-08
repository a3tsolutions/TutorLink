import type { Role } from '../api'

export function demoActorFor(pathname: string): Role {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin'
  if (pathname === '/dashboard/tutor' || pathname.startsWith('/dashboard/tutor/')) return 'tutor'
  if (pathname === '/become-a-tutor') return 'tutor'
  return 'parent'
}
