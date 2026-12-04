import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { AdminTutorTrialPair } from '../../api'
import { useTab } from '../../components/dashboard/DashboardShell'
import { ADMIN_TAB_VALUES, TutorTrialPairsTable } from './AdminDashboard'

function AdminTabProbe() {
  const [tab] = useTab('overview', ADMIN_TAB_VALUES)
  return createElement('span', null, tab)
}

describe('admin dashboard tabs', () => {
  it('keeps the Tutor pairs URL tab selected instead of falling back to Overview', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/admin?tab=tutorPairs'] }, createElement(AdminTabProbe)))
    expect(html).toContain('tutorPairs')
  })
})

describe('TutorTrialPairsTable', () => {
  it('renders tutor names with their distinct scheduled parent-pair counts', () => {
    const rows: AdminTutorTrialPair[] = [
      { tutor_id: '12', tutor_name: 'Tanvi Shah', distinct_parent_tutor_pairs: 2 },
      { tutor_id: '13', tutor_name: 'Noor Ali', distinct_parent_tutor_pairs: 0 },
    ]

    const html = renderToStaticMarkup(createElement(TutorTrialPairsTable, { rows }))

    expect(html).toContain('aria-label="Tutor trial pairs"')
    expect(html).toContain('Tanvi Shah')
    expect(html).toContain('Noor Ali')
    expect(html).toMatch(/Tanvi Shah[\s\S]*?<\/th><td[^>]*>2<\/td>/)
    expect(html).toMatch(/Noor Ali[\s\S]*?<\/th><td[^>]*>0<\/td>/)
  })
})
