import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import type { EffectiveCapabilities } from '@/api/auth-session'
import { deVehicles } from '@/test/de-vehicles'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DashboardWidgetsScopeContext } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import { DashboardKpiRow } from './DashboardKpiRow'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  fetchWithAuth: vi.fn(),
  capabilities: null as EffectiveCapabilities | null,
  tyreEnabled: false,
  access: null as Access | null,
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access ?? accessForRole(null) }))

vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { effectiveCapabilities: mocks.capabilities, tyrePrepareListEnabled: mocks.tyreEnabled, activeSiteId: 'site-1' } }),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))

const AT_CAPABILITIES: EffectiveCapabilities = { nova: true, pickerl57a: true, huAu: false, kaufvertragAt: true, willhabenExport: true }
const PICKERL_TITLE = /Pickerl fällig in \d+ Tagen/

function LocationProbe() {
  return <span data-testid="location">{useLocation().pathname}</span>
}

function renderRow() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DashboardKpiRow />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Lets queued effects and fetches run so an absent request can be asserted. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

function pickerlRequests() {
  return mocks.fetchWithAuth.mock.calls
    .map(([url]) => url as string)
    .filter((url) => url.includes('/vehicles/pickerl-due'))
}

beforeEach(() => {
  mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: [], meta: { total: 4 }, summary: { over_90_count: 2, over_90_cost_basis: '10.00' } })))
})

afterEach(() => {
  mocks.tyreEnabled = false
  mocks.access = null
  cleanup()
  vi.clearAllMocks()
})

describe('dashboard KPI row Pickerl cards (AUT-686)', () => {
  it('renders the three Pickerl due cards and requests them when pickerl57a is on', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('SALES')

    renderRow()

    await waitFor(() => expect(screen.getAllByText(PICKERL_TITLE)).toHaveLength(3))
    expect(pickerlRequests()).not.toHaveLength(0)
  })

  it('hides the Pickerl due cards and sends no Pickerl request for ACCOUNTING', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('ACCOUNTING')

    renderRow()

    await settle()
    expect(screen.queryByText(PICKERL_TITLE)).not.toBeInTheDocument()
    expect(pickerlRequests()).toEqual([])
  })

  it.each([false, null])('hides the Pickerl due cards and sends no Pickerl request when pickerl57a is %s', async (enabled) => {
    mocks.capabilities = enabled === null ? null : { ...AT_CAPABILITIES, pickerl57a: enabled, huAu: false }
    mocks.access = accessForRole('SALES')

    renderRow()

    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByText(PICKERL_TITLE)).not.toBeInTheDocument()
    expect(pickerlRequests()).toEqual([])
  })
})

describe('dashboard KPI row Gewährleistung cards (AUT-1782)', () => {
  const GW_TITLE = /Gewährleistung endet in \d+ Tagen/
  const gwRequests = () => mocks.fetchWithAuth.mock.calls.map(([url]) => url as string).filter((url) => url.includes('gewaehrleistung-due'))

  it('renders the three Gewährleistung cards linking to the list with ?days= for SALES', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('SALES')

    renderRow()

    await waitFor(() => expect(screen.getAllByText(GW_TITLE)).toHaveLength(3))
    const hrefs = screen.getAllByRole('link', { name: GW_TITLE }).map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual([30, 60, 90].map((days) => `/vehicles/gewaehrleistung-due?days=${days}`))
    expect(gwRequests().some((url) => url.includes('endsWithinDays=30'))).toBe(true)
  })

  it('hides the Gewährleistung cards and sends no request for ACCOUNTING (403 role)', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('ACCOUNTING')

    renderRow()

    await settle()
    expect(screen.queryByText(GW_TITLE)).not.toBeInTheDocument()
    expect(gwRequests()).toEqual([])
  })
})

describe('dashboard KPI row aged stock card (AUT-1776)', () => {
  const stockAgeRequests = () => mocks.fetchWithAuth.mock.calls.map(([url]) => url as string).filter((url) => url.includes('stock-age'))

  it('shows the aged stock card and requests stock-age for ACCOUNTING (AUT-3609)', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('ACCOUNTING')

    renderRow()

    expect(await screen.findByText(deVehicles.dashboardWidgets.agedStockTitle)).toBeInTheDocument()
    await waitFor(() => expect(stockAgeRequests()).not.toHaveLength(0))
  })

  it('hides the aged stock card and sends no stock-age request for TECH', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('TECH')

    renderRow()

    await settle()
    expect(screen.queryByText(deVehicles.dashboardWidgets.agedStockTitle)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
    expect(stockAgeRequests()).toEqual([])
  })

  it('still shows the aged stock card and requests stock-age for SALES', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('SALES')

    renderRow()

    await waitFor(() => expect(stockAgeRequests()).not.toHaveLength(0))
  })
})

describe('dashboard KPI row error states (AUT-1253)', () => {
  const WORKSHOP_CAPABILITIES = AT_CAPABILITIES

  beforeEach(() => {
    mocks.capabilities = WORKSHOP_CAPABILITIES
    mocks.access = { ...accessForRole(null), permissions: new Set(['vehicle.pickerl.read', 'vehicle_stock.report.read']) }
  })

  it('shows an error with retry instead of 0 when the Pickerl and stock endpoints fail, and recovers on retry', async () => {
    let failing = true
    mocks.fetchWithAuth.mockImplementation(async (url: string) => {
      if (failing) return new Response('{}', { status: 500 })
      if (url.includes('stock-age')) {
        return new Response(JSON.stringify({ data: [], summary: { over_90_count: 7, over_90_cost_basis: '1000.00' } }))
      }
      return new Response(JSON.stringify({ data: [], meta: { total: 4 } }))
    })

    renderRow()

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Erneut versuchen' })).toHaveLength(4))
    const retryButtons = screen.getAllByRole('button', { name: 'Erneut versuchen' })
    expect(screen.queryByText('0')).not.toBeInTheDocument()
    expect(screen.queryByText(/€\s?0,00/)).not.toBeInTheDocument()

    failing = false
    fireEvent.click(retryButtons[0])
    await waitFor(() => expect(screen.getAllByText('4').length).toBeGreaterThan(0))
    // only the retried Pickerl card recovered; the other three cards stay in error
    expect(screen.getAllByRole('button', { name: 'Erneut versuchen' })).toHaveLength(3)
  })

  it('still renders a real zero as 0', async () => {
    mocks.fetchWithAuth.mockImplementation(async () => new Response(JSON.stringify({ data: [], meta: { total: 0 }, summary: { over_90_count: 0, over_90_cost_basis: '0.00' } })))

    renderRow()

    await waitFor(() => expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(3))
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })
})

describe('dashboard KPI row tyre-prepare and keyboard retry (AUT-1253)', () => {
  it('shows an error with retry instead of "0 von 0 offen" when the tyre-prepare list fails', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.tyreEnabled = true
    const permissions = new Set(accessForRole('ADMIN').permissions)
    permissions.delete('report.workshop_kpi.read')
    // the management cards have their own suite (ManagementCards.test.tsx)
    permissions.delete('report.revenue.read')
    permissions.delete('finance.receivables.read')
    mocks.access = { ...accessForRole('ADMIN'), permissions }
    mocks.fetchWithAuth.mockImplementation(async (url: string) => {
      if (url.includes('/tyre-sets/prepare')) return new Response('{}', { status: 500 })
      return new Response(JSON.stringify({ data: [], meta: { total: 4 }, summary: { over_90_count: 2, over_90_cost_basis: '10.00' } }))
    })

    renderRow()

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Erneut versuchen' })).toHaveLength(1))
    expect(screen.queryByText(/0 von 0/)).not.toBeInTheDocument()
  })

  it('does not navigate away when Enter or Space is pressed on the stock-age retry button', async () => {
    mocks.capabilities = { ...AT_CAPABILITIES, pickerl57a: false, huAu: false }
    mocks.access = accessForRole('SALES')
    mocks.fetchWithAuth.mockImplementation(async () => new Response('{}', { status: 500 }))

    renderRow()

    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' })
    fireEvent.keyDown(retry, { key: 'Enter' })
    fireEvent.keyDown(retry, { key: ' ' })

    expect(screen.getByTestId('location')).toHaveTextContent('/')
    expect(screen.getByTestId('location')).not.toHaveTextContent('vehicle-stock')
  })
})

describe('dashboard KPI row hidden management cards (AUT-2851)', () => {
  it('renders none of them and requests none of their figures', async () => {
    mocks.capabilities = AT_CAPABILITIES
    mocks.access = accessForRole('ADMIN')
    mocks.fetchWithAuth.mockImplementation(async (url: string) =>
      new Response(JSON.stringify(url.includes('hidden-cards') ? { hidden: ['revenue', 'receivables', 'workshopSites', 'workshopKpi'] } : { data: [], meta: { total: 4 }, summary: { over_90_count: 2, over_90_cost_basis: '10.00' } })),
    )

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <DashboardWidgetsScopeContext.Provider value={{ userKey: 'user-1', tenantId: 'tenant-1' }}>
          <MemoryRouter>
            <DashboardKpiRow />
          </MemoryRouter>
        </DashboardWidgetsScopeContext.Provider>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(screen.getAllByText(PICKERL_TITLE)).toHaveLength(3))
    await settle()
    for (const card of ['dashboard-revenue', 'dashboard-receivables', 'dashboard-workshop-sites']) {
      expect(screen.queryByTestId(card)).not.toBeInTheDocument()
    }
    const requested = mocks.fetchWithAuth.mock.calls.map(([url]) => url as string)
    expect(requested.filter((url) => /dashboard-revenue|receivables\/summary/.test(url))).toEqual([])
  })
})
