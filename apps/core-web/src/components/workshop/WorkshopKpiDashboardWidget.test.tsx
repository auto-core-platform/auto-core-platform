import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { WorkshopKpiDashboardWidget } from './WorkshopKpiDashboardWidget'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ current: {} as Record<string, unknown>, refetch: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true, permissions: new Set(['report.workshop_kpi.read']) }) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [] }) }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: () => mocks.current }))

function renderWidget() {
  render(
    <MemoryRouter>
      <WorkshopKpiDashboardWidget />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('workshop KPI dashboard card states (AUT-1253)', () => {
  it('shows an error with retry, not the empty text, when loading fails', async () => {
    mocks.current = { isLoading: false, isError: true, data: undefined, refetch: mocks.refetch }
    renderWidget()

    expect(await screen.findByText('Konnte nicht geladen werden')).toBeInTheDocument()
    expect(screen.queryByText(/Noch keine Workshop-Daten/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('shows the empty text without error when there is no data', async () => {
    mocks.current = { isLoading: false, isError: false, data: undefined, refetch: mocks.refetch }
    renderWidget()

    expect(await screen.findByText(/Noch keine Workshop-Daten/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })
})
