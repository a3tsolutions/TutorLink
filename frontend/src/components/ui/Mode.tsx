import { House, Laptop, School } from 'lucide-react'
import type { TeachingMode } from '../../db/schema'

const ICON = { home: House, tutor_home: School, online: Laptop }

/** One icon per teaching mode so the three are recognisable everywhere. */
export function ModeIcon({ mode, className = 'size-4' }: { mode: TeachingMode; className?: string }) {
  const Icon = ICON[mode]
  return <Icon className={className} aria-hidden />
}

/** Short labels for tight spaces like toggles. */
export const MODE_SHORT: Record<TeachingMode, string> = { home: 'Student’s home', tutor_home: 'Tutor’s home', online: 'Online' }

/** Helper text under the mode toggle. */
export const MODE_HINT: Record<TeachingMode, string> = {
  home: 'The tutor travels to your home',
  tutor_home: 'Your child goes to the tutor’s home nearby',
  online: 'Video lessons from anywhere',
}
