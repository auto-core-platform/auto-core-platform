import { cleanup, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import deVehiclesJson from '../../../../../locales/de/vehicles.json'
import VehicleList from './VehicleList'
import { parseVehicleKind } from '@/lib/vehicle-kind'

// Only the network boundary is faked: the real list, kind filter and vehicles queries run together (AUT-1758).
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
const access = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(access.role) }
})

const kinds = deVehiclesJson.list.kind
const httpResponse = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response

const customerVehicle = { id: 'veh-c1', make: 'Skoda', model: 'Octavia', year: 2021, vin: 'TMBJJ7NE0M0123456', plate: 'W-12345', inventory_role: 'CUSTOMER', customer: { id: 'c1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Berger' } }
const stockVehicle = { id: 'veh-s1', make: 'Fiat', model: '500 Hybrid', year: 2024, vin: null, plate: null, inventory_role: 'USED', customer: null }

let requests: string[]
let failList = false
let listRows: unknown[] | null = null

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="url">{location.search}</output>
}

function renderList(entry = '/vehicles') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[entry]}>
            <LocationProbe />
            <Routes>
              <Route path="/vehicles" element={<VehicleList />} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

let restoreLayout: () => void

beforeEach(() => {
  requests = []
  failList = false
  listRows = null
  access.role = 'ADMIN'
  restoreLayout = mockListLayout()
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const target = String(url)
    if (!target.startsWith('/api/vehicles')) return httpResponse(200, { data: [] })
    const params = new URL(target, 'http://x').searchParams
    if (target.startsWith('/api/vehicles/capped-count')) return httpResponse(200, { count: 1, isCapped: false })
    requests.push(target)
    if (failList) return httpResponse(500, { message: 'boom' })
    const kind = params.get('vehicleKind')
    const rows = kind === 'stock' ? [stockVehicle] : kind === 'customer' ? [customerVehicle] : [customerVehicle, stockVehicle]
    return httpResponse(200, { data: listRows ?? rows, meta: { hasNextPage: false, nextCursor: null } })
  })
})

afterEach(async () => {
  cleanup()
  restoreLayout()
  await settleVirtualizerTimers()
  vi.mocked(fetchWithAuth).mockReset()
})

// Scenario flows (default, switch, URL restore, empty) live in e2e/vehicles-kind-filter.spec.ts; this file keeps role and error cases.
describe('VehicleList kind filter (AUT-1758)', () => {
  it('asks the API for retired vehicles under the decommissioned filter (AUT-3642)', async () => {
    renderList('/vehicles?kind=decommissioned')

    await screen.findByRole('radio', { name: kinds.decommissioned })
    await vi.waitFor(() => expect(requests.some((url) => url.includes('vehicleKind=decommissioned'))).toBe(true))
    expect(screen.getByRole('radio', { name: kinds.decommissioned })).toHaveAttribute('aria-checked', 'true')
    expect(parseVehicleKind('decommissioned')).toBe('decommissioned')
  })

  it('shows the stock badge without a link when the user may not open vehicle stock', async () => {
    access.role = 'TECH'
    renderList('/vehicles?kind=all')

    const row = (await screen.findByText('Fiat 500 Hybrid')).closest('tr')!
    expect(within(row).getByText(deVehiclesJson.list.stockBadge)).toBeInTheDocument()
    expect(within(row).queryByRole('link', { name: /Bestandsfahrzeug/ })).not.toBeInTheDocument()
  })

  it('WHEN VIN, plate and customer are empty THEN VIN and holder show one muted dash, the plate "ohne Kennzeichen" and no "k. A." (AUT-1763, AUT-2486)', async () => {
    listRows = [{ ...stockVehicle, id: 'veh-e1', make: 'Fiat', model: 'Panda', inventory_role: 'CUSTOMER' }]
    renderList('/vehicles?kind=customer')

    const row = (await screen.findByText('Fiat Panda')).closest('tr')!
    const dashes = within(row).getAllByText('—')
    expect(dashes).toHaveLength(2)
    dashes.forEach((dash) => expect(dash).toHaveClass('text-muted-foreground'))
    expect(within(row).getByText('ohne Kennzeichen')).toBeInTheDocument()
    expect(within(row).queryByText('k. A.')).not.toBeInTheDocument()
  })

  it('does not break the filter when the list request fails', async () => {
    failList = true
    renderList('/vehicles?kind=stock')

    expect(await screen.findByText(deCommon.dataTable.loading.loadFailed)).toBeInTheDocument()
    expect(requests.length).toBeGreaterThan(0)
    expect(screen.getByRole('radio', { name: kinds.stock })).toBeChecked()
  })

  it('treats an unknown kind in the URL as the customer default', () => {
    expect(parseVehicleKind('bogus')).toBe('customer')
    expect(parseVehicleKind(null)).toBe('customer')
    expect(parseVehicleKind('stock')).toBe('stock')
  })
})
