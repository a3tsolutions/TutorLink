import { createContext } from 'react'
import { httpApi, type TutorLinkApi } from '../api'

export interface ApiContextValue { api: TutorLinkApi; version: number }

export const ApiContext = createContext<ApiContextValue | null>(null)
export const HTTP_CONTEXT: ApiContextValue = { api: httpApi, version: 0 }
