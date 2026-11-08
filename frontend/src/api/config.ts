/**
 * Runtime configuration for the data layer. Only NON-SECRET values belong here:
 * everything prefixed VITE_ is shipped to the browser.
 *
 *   VITE_DATA_MODE     'demo' (default) | 'api'
 *   VITE_API_BASE_URL  e.g. https://api.example.com/v1   (required when VITE_DATA_MODE=api)
 *   VITE_API_TIMEOUT_MS  optional, default 15000
 *
 * The two modes never mix: in 'api' mode a failed request is surfaced as an error and is
 * never answered from demo data.
 */
export type DataMode = 'demo' | 'api'

const env = import.meta.env as Record<string, string | undefined>

const RAW_MODE = (env.VITE_DATA_MODE ?? '').trim().toLowerCase()
/** Fails closed: only empty or 'demo' selects demo. Any other value selects API mode, and configProblem() rejects unknown values, so a typo can never silently serve demo data. */
export const DATA_MODE: DataMode = RAW_MODE === '' || RAW_MODE === 'demo' ? 'demo' : 'api'
export const IS_DEMO = DATA_MODE === 'demo'

export const API_BASE_URL = (env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
export const API_TIMEOUT_MS = Number(env.VITE_API_TIMEOUT_MS) > 0 ? Number(env.VITE_API_TIMEOUT_MS) : 15_000

/** Returns a message when API mode is selected but cannot work, otherwise null. */
export function configProblem(): string | null {
  if (DATA_MODE === 'api' && RAW_MODE !== 'api') return `VITE_DATA_MODE must be "demo" or "api" (got "${RAW_MODE}").`
  if (DATA_MODE === 'api' && !API_BASE_URL) return 'VITE_DATA_MODE is "api" but VITE_API_BASE_URL is not set.'
  return null
}
