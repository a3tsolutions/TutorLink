/** Labels and constants shared by the screens. They are plain values, not data from any backend. */
import type { FeeUnit, TeachingMode } from '../api'

export const MODES: TeachingMode[] = ['home', 'tutor_home', 'online']
export const MODE_LABEL: Record<TeachingMode, string> = { home: 'At student’s home', tutor_home: 'At tutor’s home', online: 'Online' }
/** The profile flag that switches each way of teaching on. */
export const MODE_FLAG = { home: 'offers_home_tuition', tutor_home: 'offers_tutor_home_tuition', online: 'offers_online_tuition' } as const

/** Used to turn an hourly or per-session fee into a monthly estimate. */
export const SESSIONS_PER_MONTH = 12
export const FEE_UNIT_LABEL: Record<FeeUnit, string> = { hourly: 'hour', per_session: 'session', monthly: 'month' }
