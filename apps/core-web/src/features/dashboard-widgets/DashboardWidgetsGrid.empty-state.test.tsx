import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toAccess, type Access } from '@/access/access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardWidgetsGrid } from './DashboardWidgetsGrid'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  widgets: [] as DashboardWidget[],
  neverConfigured: false,
  access: null as unknown as Access,
  addWidget: vi.fn(),
  seedWidgets: vi.fn(),
}))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: null } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))
vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))
vi.mock('./DashboardWidgetsProvider', () => ({
  useDashboardWidgets: () => ({
    widgets: mocks.widgets,
    removeWidget: vi.fn(),
    addWidget: mocks.addWidget,
    seedWidgets: mocks.seedWidgets,
    neverConfigured: mocks.neverConfigured,
  }),
}))

function accessWith(...permissions: string[]): Access {
  return toAccess({ permissions, uiProfile: 'STANDARD', permissionsVersion: 'v' })
}

function renderGrid() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DashboardWidgetsGrid sourcesByKey={dashboardWidgetSourcesByKey} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.widgets = []
  mocks.neverConfigured = false
  mocks.access = accessWith('workshop.order.read', 'customer.read')
  mocks.addWidget.mockReset()
  mocks.seedWidgets.mockReset()
})
afterEach(cleanup)

describe('dashboard empty state and role defaults', () => {
  it('WHEN the dashboard is empty THEN a "Widget hinzufügen" button opens the source picker on the page', () => {
    renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Widget hinzufügen' }))
    expect(screen.getByRole('dialog').textContent).toContain('Werkstattaufträge')
    expect(screen.getByRole('button', { name: 'Werkstattaufträge' }).textContent).toBe('Werkstattaufträge')
  })

  it('WHEN a source is picked THEN a list widget of that source is added and the picker closes', async () => {
    renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Widget hinzufügen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Kunden' }))
    expect(mocks.addWidget).toHaveBeenCalledWith(
      expect.objectContaining({ sourceKey: 'customers', href: '/customers', displayType: 'list' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('WHEN a role may not read a source THEN the picker does not offer it (role matrix)', () => {
    renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Widget hinzufügen' }))
    expect(screen.queryByRole('button', { name: 'Eingangsrechnungen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Fahrzeuge' })).toBeNull()
  })

  it('WHEN the user never configured the dashboard THEN role defaults are put in once the access is known', () => {
    mocks.neverConfigured = true
    renderGrid()
    expect(mocks.seedWidgets).toHaveBeenCalledTimes(1)
    const seeded = mocks.seedWidgets.mock.calls[0][0] as DashboardWidget[]
    expect(seeded.map((widget) => widget.templateKey)).toEqual(['workshopToday', 'workshopReady', 'workshopOverdue'])
  })

  it('WHEN the access is not loaded yet THEN nothing is seeded', () => {
    mocks.neverConfigured = true
    mocks.access = { ...accessWith(), ready: false }
    renderGrid()
    expect(mocks.seedWidgets).not.toHaveBeenCalled()
  })

  it('WHEN a default widget has live numbers THEN its title is translated and links to the filtered list', async () => {
    mocks.widgets = [
      {
        id: 'w1',
        name: 'workshopToday',
        templateKey: 'workshopToday',
        sourceKey: 'workshop-orders',
        sourceLabel: 'workshop-orders',
        href: '/workshop/orders?filter_statuses=SCHEDULED&filter_scheduled_from=today&filter_scheduled_before=tomorrow',
        displayType: 'metric',
        createdAt: '2026-12-07T00:00:00.000Z',
      },
    ]
    mocks.fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: 'o1', status: 'SCHEDULED' }, { id: 'o2', status: 'SCHEDULED' }], meta: { total: 2 } }),
    })
    renderGrid()
    expect(await screen.findByText('Heute geplant')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('2')).toBeTruthy())
    const url = new URL(mocks.fetchWithAuth.mock.calls[0][0] as string, 'http://localhost')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED')
    expect(url.searchParams.get('scheduledFrom')).toMatch(/T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })
})
