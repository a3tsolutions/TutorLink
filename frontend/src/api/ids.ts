/**
 * Identifier and numeric conventions for the API boundary.
 *
 * PostgreSQL ids are bigint. JavaScript numbers are only exact up to 2^53 - 1, so every id that
 * crosses the API is an opaque STRING in the frontend. The backend must serialize bigint ids
 * (and any `numeric` that needs exactness) as JSON strings.
 */
export type Id = string

/** Accepts a string id, or a number only when it is a safe integer. Anything else is a contract bug. */
export function toId(value: unknown): Id {
  if (typeof value === 'string' && /^\d+$/.test(value)) return value
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  throw new TypeError(`Invalid id received from the API: ${String(value)}`)
}

/** Ids from <select>/<input> values or URL params. Returns null for empty or non-numeric input. */
export function idOrNull(value: string | null | undefined): Id | null {
  return value && /^\d+$/.test(value) ? value : null
}

/** Postgres `numeric` columns (amount_inr, experience_years, avg_rating, distance_km) may arrive as number or string. */
export type Decimal = number | string

export function toNumber(value: Decimal | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

/** Postgres `time` arrives as "HH:MM:SS" (or "HH:MM"). The UI works in "HH:MM". */
export const hhmm = (t: string): string => t.slice(0, 5)
