import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deVehiclesJson from '../../../../../locales/de/vehicles.json'
import VehicleList from './VehicleList'
import { parseVehicleKind } from './useVehicleKind'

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
    return httpResponse(200, { data: rows, meta: { hasNextPage: false, nextCursor: null } })
  })
})

afterEach(async () => {
  cleanup()
  restoreLayout()
  await settleVirtualizerTimers()
  vi.mocked(fetchWithAuth).mockReset()
})

const kindRequests = () => requests.map((url) => new URL(url, 'http://x').searchParams.get('vehicleKind'))

describe('VehicleList kind filter (AUT-1758)', () => {
  it('defaults to customer vehicles and asks the server for them', async () => {
    renderList()

    await screen.findByText('Skoda Octavia')
    expect(screen.queryByText('Fiat 500 Hybrid')).not.toBeInTheDocument()
    expect(kindRequests().every((kind) => kind === 'customer')).toBe(true)
    expect(screen.getByRole('radio', { name: kinds.customer })).toBeChecked()
    expect(screen.getByTestId('url')).toHaveTextContent('')
  })

  it('shows stock rows with a Bestand badge that links to the stock detail, and keeps kind in the URL', async () => {
    renderList()
    await screen.findByText('Skoda Octavia')

    fireEvent.click(screen.getByRole('radio', { name: kinds.stock }))

    const row = (await screen.findByText('Fiat 500 Hybrid')).closest('tr')!
    const badgeLink = within(row).getByRole('link', { name: deVehiclesJson.list.stockBadgeAria.replace('{{vehicle}}', 'Fiat 500 Hybrid') })
    expect(badgeLink).toHaveAttribute('href', '/vehicle-stock/veh-s1')
    expect(badgeLink).toHaveTextContent(deVehiclesJson.list.stockBadge)
    expect(within(row).queryByText('—')).not.toBeInTheDocument()
    expect(kindRequests()).toContain('stock')
    await waitFor(() => expect(screen.getByTestId('url')).toHaveTextContent('kind=stock'))
  })

  it('restores the kind from the URL and shows both kinds for "all"', async () => {
    renderList('/vehicles?kind=all')

    await screen.findByText('Fiat 500 Hybrid')
    expect(screen.getByText('Skoda Octavia')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: kinds.all })).toBeChecked()
    expect(kindRequests()).toContain('all')
  })

  it('shows the stock badge without a link when the user may not open vehicle stock', async () => {
    access.role = 'TECH'
    renderList('/vehicles?kind=all')

    const row = (await screen.findByText('Fiat 500 Hybrid')).closest('tr')!
    expect(within(row).getByText(deVehiclesJson.list.stockBadge)).toBeInTheDocument()
    expect(within(row).queryByRole('link', { name: /Bestandsfahrzeug/ })).not.toBeInTheDocument()
  })

  it('shows the empty state when no vehicle of the kind exists', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const target = String(url)
      if (target.startsWith('/api/vehicles/capped-count')) return httpResponse(200, { count: 0, isCapped: false })
      if (!target.startsWith('/api/vehicles')) return httpResponse(200, { data: [] })
      return httpResponse(200, { data: [], meta: { hasNextPage: false, nextCursor: null } })
    })
    renderList('/vehicles?kind=stock')

    await waitFor(() => expect(screen.queryByText('Skoda Octavia')).not.toBeInTheDocument())
    expect(screen.getByRole('radio', { name: kinds.stock })).toBeChecked()
    expect(screen.queryAllByRole('row').length).toBeLessThanOrEqual(2)
  })

  it('does not break the filter when the list request fails', async () => {
    failList = true
    renderList('/vehicles?kind=stock')

    await waitFor(() => expect(requests.length).toBeGreaterThan(0))
    expect(screen.getByRole('radio', { name: kinds.stock })).toBeChecked()
    expect(screen.getByRole('radio', { name: kinds.customer })).toBeInTheDocument()
  })

  it('treats an unknown kind in the URL as the customer default', () => {
    expect(parseVehicleKind('bogus')).toBe('customer')
    expect(parseVehicleKind(null)).toBe('customer')
    expect(parseVehicleKind('stock')).toBe('stock')
  })
})
