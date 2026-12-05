import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { WorkshopKpiDashboardWidget } from './WorkshopKpiDashboardWidget'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))

afterEach(cleanup)

describe('WorkshopKpiDashboardWidget', () => {
  it('renders a safe empty state when there are no report rows', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('ADMIN'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, data: undefined } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.getByText('Noch keine Workshop-Daten für diesen Monat.')).toBeInTheDocument()
    expect(screen.getByText('Zum Workshop-Bericht')).toBeInTheDocument()
  })

  it('does not request or show workshop KPIs for roles without report access', () => {
    vi.mocked(useAccess).mockReturnValue(accessForRole('TECH'))
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1' } } as never)
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, data: undefined } as never)

    render(<MemoryRouter><WorkshopKpiDashboardWidget /></MemoryRouter>)

    expect(screen.queryAllByText('Workshop diesen Monat')).toHaveLength(0)
    expect(useWorkshopKpiReport).toHaveBeenCalledWith(expect.anything(), false)
  })
})
