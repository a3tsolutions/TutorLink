import type { ReactNode } from 'react'
import { StoreProvider } from '../db/store'

export default function DemoStoreProvider({ children }: { children: ReactNode }) {
  return <StoreProvider>{children}</StoreProvider>
}
