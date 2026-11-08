/**
 * Data-layer entry point.
 *
 *   import { api, DATA_MODE } from '../api'
 *
 * 'api'  -> real HTTP service layer. Failures are errors; nothing falls back to demo data.
 * 'demo' -> the browser-only demo database (src/db). The demo adapter that implements TutorLinkApi
 *           is added in Phase 3; until then screens still read the existing demo store directly.
 */
import { DATA_MODE } from './config'
import { createHttpApi, type TutorLinkApi } from './services'

export { API_BASE_URL, DATA_MODE, IS_DEMO, configProblem } from './config'
export { ApiError, fieldError, isApiError, userMessage } from './errors'
export { onUnauthorized, setAuthHeaderProvider } from './http'
export { hhmm, idOrNull, toId, toNumber } from './ids'
export type { Decimal, Id } from './ids'
export type { TutorLinkApi } from './services'
export * from './types'

/** Real service layer. Only meaningful when DATA_MODE === 'api'. */
export const httpApi: TutorLinkApi = createHttpApi()

export const apiIsLive = DATA_MODE === 'api'
