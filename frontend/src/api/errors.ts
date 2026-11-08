/**
 * Normalized API errors.
 *
 * The browser never sees raw PostgreSQL errors. The backend maps SQLSTATE codes to HTTP statuses
 * (see the contract) and returns this envelope. ASSUMED, to be confirmed with the backend developer:
 *
 *   { "error": { "code": "business_rule" | "dependency" | "duplicate" | "invalid_reference" |
 *                         "overlap" | "invalid_argument" | "too_long" | "forbidden" | "not_found" |
 *                         "unauthenticated" | "internal",
 *                "message": "<user-readable text>",
 *                "fields"?: { "<field_name>": "<message>" } } }
 *
 * When the body is missing or malformed the HTTP status alone decides the kind.
 */
export type ApiErrorKind =
  | 'network'        // no response (offline, CORS, timeout)
  | 'unauthenticated' // 401: no session or session expired
  | 'forbidden'      // 403 (TL403)
  | 'not_found'      // 404 (TL404): missing, or not visible to this user
  | 'validation'     // 400 / 422 (22023, 22001, 23514, 23503)
  | 'conflict'       // 409 (23505 duplicate, 23001 dependency, 23P01 overlap)
  | 'rate_limited'   // 429: too many requests
  | 'server'         // 5xx (including 42501)
  | 'config'         // frontend misconfiguration
  | 'unknown'

export type ConflictReason = 'duplicate' | 'dependency' | 'overlap' | 'other'

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number
  readonly code?: string
  /** Server-provided text that is safe to show (business rules are written for users). */
  readonly serverMessage?: string
  readonly fields: Record<string, string>

  constructor(init: { kind: ApiErrorKind; status: number; message: string; code?: string; serverMessage?: string; fields?: Record<string, string> }) {
    super(init.message)
    this.name = 'ApiError'
    this.kind = init.kind
    this.status = init.status
    this.code = init.code
    this.serverMessage = init.serverMessage
    this.fields = init.fields ?? {}
  }

  get conflictReason(): ConflictReason {
    if (this.kind !== 'conflict') return 'other'
    if (this.code === 'duplicate') return 'duplicate'
    if (this.code === 'dependency') return 'dependency'
    if (this.code === 'overlap') return 'overlap'
    return 'other'
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError

export function kindFromStatus(status: number): ApiErrorKind {
  if (status === 401) return 'unauthenticated'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 429) return 'rate_limited'
  if (status === 408) return 'network' // the server gave up waiting for the request: same advice as a lost connection
  if (status === 400 || status === 422) return 'validation'
  if (status >= 500) return 'server'
  return 'unknown'
}

interface Envelope { error?: { code?: unknown; message?: unknown; fields?: unknown } }

/** Builds an ApiError from a failed HTTP response body (already parsed JSON or null). */
export function errorFromResponse(status: number, body: unknown): ApiError {
  const env = (body && typeof body === 'object' ? (body as Envelope).error : undefined) ?? {}
  const code = typeof env.code === 'string' ? env.code : undefined
  const serverMessage = typeof env.message === 'string' && env.message.trim() ? env.message.trim() : undefined
  const fields: Record<string, string> = {}
  if (env.fields && typeof env.fields === 'object') {
    for (const [k, v] of Object.entries(env.fields as Record<string, unknown>)) if (typeof v === 'string') fields[k] = v
  }
  const kind = kindFromStatus(status)
  return new ApiError({ kind, status, code, serverMessage, fields, message: serverMessage ?? `Request failed with status ${status}` })
}

const GENERIC: Record<ApiErrorKind, string> = {
  network: 'We could not reach TutorLink. Check your connection and try again.',
  unauthenticated: 'Your session has ended. Please log in again.',
  forbidden: 'You do not have permission to do that.',
  not_found: 'We could not find that. It may have been removed or is not available to you.',
  validation: 'Some details are not valid. Please check and try again.',
  conflict: 'That conflicts with something that already exists.',
  rate_limited: 'Too many requests. Please wait a moment and try again.',
  server: 'Something went wrong on our side. Please try again in a moment.',
  config: 'This build is not configured to reach the TutorLink service.',
  unknown: 'Something went wrong. Please try again.',
}

const CONFLICT: Record<ConflictReason, string> = {
  duplicate: 'That already exists, for example an open enquiry with this tutor.',
  dependency: 'That is still in use by something else, so it cannot be changed yet.',
  overlap: 'That time overlaps an existing slot.',
  other: GENERIC.conflict,
}

/**
 * Text for toasts and inline alerts. Business-rule and validation messages come from the database
 * and are written for users, so they are shown as-is. Server and network errors never leak details.
 */
export function userMessage(error: unknown): string {
  if (!isApiError(error)) return GENERIC.unknown
  if (error.kind === 'validation') return error.serverMessage ?? GENERIC.validation
  if (error.kind === 'conflict') return error.serverMessage ?? CONFLICT[error.conflictReason]
  if (error.kind === 'forbidden' || error.kind === 'not_found') return error.serverMessage ?? GENERIC[error.kind]
  return GENERIC[error.kind]
}

/** Field-level messages for forms: `fieldError(err, 'rating')`. */
export const fieldError = (error: unknown, field: string): string | undefined => (isApiError(error) ? error.fields[field] : undefined)
