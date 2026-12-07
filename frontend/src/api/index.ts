/**
 * Data-layer entry point.
 *
 *   import { httpApi } from '../api'
 *
 * The real HTTP service layer. Failures are errors; nothing falls back to sample data.
 */
import { createHttpApi, type TutorLinkApi } from './services'

export { API_BASE_URL, configProblem } from './config'
export { ApiError, fieldError, isApiError, userMessage } from './errors'
export { onUnauthorized, setAuthHeaderProvider } from './http'
export { hhmm, idOrNull, toId, toNumber } from './ids'
export type { Decimal, Id } from './ids'
export type { TutorLinkApi } from './services'
export * from './types'

/** The real service layer. */
export const httpApi: TutorLinkApi = createHttpApi()
