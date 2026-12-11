import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { useMySites } from '@/api/sites'
import { useAuthSession } from '@/api/auth-session'
import { useWorkshopKpiReport } from '@/api/workshop-kpi-reports'
import WorkshopKpiReportsPage from './WorkshopKpiReportsPage'
import { workshopKpiReportPath } from './workshop-kpi-url'

vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))

function Search() {
  return <span data-testid="search">{useLocation().search}</span>
}

function setup(url: string) {
  vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }, { id: 'site-2', name: 'Graz' }] } as never)
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
  vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)
  render(<MemoryRouter initialEntries={[url]}><WorkshopKpiReportsPage /><Search /></MemoryRouter>)
}

describe('workshopKpiReportPath', () => {
  it('encodes range, site and grouping', () => {
    expect(workshopKpiReportPath({ siteId: 's1', from: '2026-12-01', to: '2026-12-06', groupBy: 'mechanic' })).toBe(
      '/workshop/reports/kpis?from=2026-12-01&to=2026-12-06&siteId=s1&groupBy=mechanic',
    )
  })
})

describe('WorkshopKpiReportsPage URL state', () => {
  it('loads range, site and grouping from the URL', () => {
    setup('/workshop/reports/kpis?from=2026-12-01&to=2026-12-06&siteId=site-2&groupBy=week')
    expect(useWorkshopKpiReport).toHaveBeenCalledWith({ siteId: 'site-2', from: '2026-12-01', to: '2026-12-06', groupBy: 'week' })
  })

  it('ignores invalid parameters and falls back to the defaults', () => {
    setup('/workshop/reports/kpis?from=bad&groupBy=year')
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.objectContaining({ siteId: 'site-1', groupBy: 'mechanic' }))
    expect(vi.mocked(useWorkshopKpiReport).mock.calls.at(-1)?.[0].from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('writes a changed date into the URL', () => {
    setup('/workshop/reports/kpis?from=2026-12-01&to=2026-12-06')
    fireEvent.change(document.getElementById('workshop-report-to') as HTMLInputElement, { target: { value: '2026-12-10' } })
    expect(screen.getByTestId('search').textContent).toContain('to=2026-12-10')
    expect(screen.getByTestId('search').textContent).toContain('from=2026-12-01')
  })
})
