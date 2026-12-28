import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { vehicleStockKeys } from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import VehicleStockDetail from './VehicleStockDetail'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [{ id: 'site-wien' }, { id: 'site-graz' }] }) }))
vi.mock('@/api/client', async (original) => ({
  ...await original<typeof import('@/api/client')>(),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const vehicle = {
  id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, vin: 'WAUZZZ8K9BA000001', stock_status: 'IN_STOCK',
  location_id: 'lot-wien', location: { id: 'lot-wien', name: 'Hof Wien' }, mileage: 1000,
  reserved_for_customer: null, purchases: [], sales: [], workshop_orders: [],
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** After the move the detail answers 404, as the API does for a car at another than the active site. */
function mockApi() {
  let moved = false
  vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith('/move-targets')) {
      return json({ sites: [{ id: 'site-graz', name: 'Graz', lots: [{ id: 'lot-graz', name: 'Hof Graz' }] }] })
    }
    if (url.endsWith('/move-site')) {
      moved = true
      return json({}, 201)
    }
    if (url === '/api/vehicle-stock/veh-1' && !moved) return json(vehicle)
    return json({}, 404)
  })
}

describe('VehicleStockDetail after a site change (AUT-3590)', () => {
  afterEach(cleanup)

  it('WHEN the move succeeds and the detail answers 404 THEN the old lot and actions are gone', async () => {
    mockApi()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/vehicle-stock/veh-1']}>
          <Routes>
            <Route path="/vehicle-stock/:vehicleId" element={<VehicleStockDetail />} />
            <Route path="/vehicle-stock" element={<p>stock list</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Hof Wien')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.moveSite.action }))
    const site = await screen.findByRole('combobox', { name: deVehicleStock.moveSite.site })
    fireEvent.change(site, { target: { value: 'site-graz' } })
    fireEvent.change(screen.getByRole('combobox', { name: deVehicleStock.moveSite.lot }), {
      target: { value: 'lot-graz' },
    })
    fireEvent.click(screen.getByRole('button', { name: deVehicleStock.moveSite.submit }))

    expect(await screen.findByText('stock list')).toBeInTheDocument()
    expect(screen.queryByText('Hof Wien')).toBeNull()
    for (const name of [deVehicleStock.stockDetail.sell, deVehicleStock.stockDetail.stockPrep, deVehicleStock.moveSite.action]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    await waitFor(() => expect(client.getQueryData(vehicleStockKeys.detail('veh-1'))).toBeUndefined())
  })
})
