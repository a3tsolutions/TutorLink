/**
 * The single place that calls fetch. Pages and components never use fetch directly.
 *
 * Authentication is the backend's job. This client assumes the backend keeps the session in an
 * HttpOnly cookie (credentials: 'include'), so no token is ever readable by page scripts. If the
 * backend later chooses bearer tokens instead, supply them through setAuthHeaderProvider(); no
 * token format is assumed here. The client never sends a user id as proof of identity.
 */
import { API_BASE_URL, API_TIMEOUT_MS, configProblem } from './config'
import { ApiError, errorFromResponse } from './errors'

type Query = Record<string, string | number | boolean | null | undefined>

export interface RequestOptions {
  query?: Query
  body?: unknown
  form?: FormData
  signal?: AbortSignal
  /** Auth endpoints: a 401 there means "wrong credentials" or "nobody signed in", not "session expired". */
  skipUnauthorizedHook?: boolean
}

type AuthHeaderProvider = () => Record<string, string> | undefined
let authHeaders: AuthHeaderProvider = () => undefined
export const setAuthHeaderProvider = (fn: AuthHeaderProvider) => { authHeaders = fn }

const unauthorizedListeners = new Set<() => void>()
/** Called once per 401 so the app can clear its session state and send the user to /login. */
export function onUnauthorized(fn: () => void): () => void {
  unauthorizedListeners.add(fn)
  return () => { unauthorizedListeners.delete(fn) }
}

function buildUrl(path: string, query?: Query): string {
  const url = new URL(`${API_BASE_URL}${path}`, window.location.origin)
  if (query) for (const [k, v] of Object.entries(query)) if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, String(v))
  return url.toString()
}

/** Marks a response body that was present but not valid JSON (for example an HTML error page from a proxy). */
const MALFORMED = Symbol('malformed-body')

async function parseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return null
  const text = await res.text()
  if (!text) return null
  try { return JSON.parse(text) } catch { return MALFORMED }
}

async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, opts: RequestOptions = {}): Promise<T> {
  const problem = configProblem()
  if (problem) throw new ApiError({ kind: 'config', status: 0, message: problem })

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS)
  if (opts.signal?.aborted) controller.abort()
  else opts.signal?.addEventListener('abort', () => controller.abort(), { once: true })

  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      credentials: 'include',
      signal: controller.signal,
      headers: { Accept: 'application/json', ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...authHeaders() },
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    })
  } catch (e) {
    clearTimeout(timer)
    if (opts.signal?.aborted) throw e // caller cancelled: let it handle AbortError
    throw new ApiError({ kind: 'network', status: 0, message: e instanceof Error ? e.message : 'Network error' })
  }

  // The timeout stays armed until the body has been read, so a stalled response cannot hang forever.
  let body: unknown
  try {
    body = await parseBody(res)
  } catch (e) {
    if (opts.signal?.aborted) throw e
    throw new ApiError({ kind: 'network', status: 0, message: e instanceof Error ? e.message : 'Network error' })
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    const err = errorFromResponse(res.status, body === MALFORMED ? null : body)
    if (err.kind === 'unauthenticated' && !opts.skipUnauthorizedHook) unauthorizedListeners.forEach((fn) => fn())
    throw err
  }
  // A success status with an unreadable body is a contract failure, not an empty result: never hand it to a screen as data.
  if (body === MALFORMED) throw new ApiError({ kind: 'server', status: res.status, message: 'The server sent a response that could not be read.' })
  return body as T
}

export const http = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>) => request<T>('POST', path, { ...opts, body }),
  postForm: <T>(path: string, form: FormData, opts?: Omit<RequestOptions, 'body' | 'form'>) => request<T>('POST', path, { ...opts, form }),
  put: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>) => request<T>('PUT', path, { ...opts, body }),
  patch: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>) => request<T>('PATCH', path, { ...opts, body }),
  delete: <T>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts),
}
