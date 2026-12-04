import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import AdminDisputesPanel from './AdminDisputesPanel'

vi.mock('../../api', () => ({ apiIsLive: true, PAGE_SIZE_MAX: 100 }))
vi.mock('../../data/ApiProvider', () => ({ useApi: () => ({ admin: { createDisputeFromReport: vi.fn() } }) }))
vi.mock('../../data/useAction', () => ({ useAction: () => vi.fn() }))
vi.mock('../../data/usePagedQuery', () => ({ usePagedQuery: () => ({ status: 'success', data: [], refetch: vi.fn(), hasMore: false }) }))

describe('AdminDisputesPanel', () => {
  it('renders the empty state and admin report-intake form', () => {
    const html = renderToStaticMarkup(createElement(AdminDisputesPanel))
    expect(html).toContain('No dispute cases')
    expect(html).toContain('Create a dispute from a report')
    expect(html).toContain('Reporter user ID')
  })
})
