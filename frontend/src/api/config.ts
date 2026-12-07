/**
 * Runtime configuration for the data layer. Only NON-SECRET values belong here:
 * everything prefixed VITE_ is shipped to the browser.
 *
 *   VITE_API_BASE_URL  e.g. https://api.example.com/v1   (required)
 *   VITE_API_TIMEOUT_MS  optional, default 15000
 *
 * A failed request is surfaced as an error; nothing is ever answered from sample data.
 */
const env = import.meta.env as Record<string, string | undefined>

export const API_BASE_URL = (env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
export const API_TIMEOUT_MS = Number(env.VITE_API_TIMEOUT_MS) > 0 ? Number(env.VITE_API_TIMEOUT_MS) : 15_000

/** Returns a message when the API cannot be reached because it is not configured, otherwise null. */
export function configProblem(): string | null {
  if (!API_BASE_URL) return 'VITE_API_BASE_URL is not set.'
  return null
}
