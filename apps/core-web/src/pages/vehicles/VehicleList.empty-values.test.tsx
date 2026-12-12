import { cleanup, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import { buildDataTableCsvFromDom } from '@/components/data-table/data-table-csv'
import { EmptyValue } from '@/components/ui/empty-value'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import VehicleList from './VehicleList'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})

const emptyVehicle = { id: 'veh-1', make: 'Fiat', model: 'Panda', year: 2020, vin: null, plate: null, inventory_role: 'CUSTOMER', customer: null }
const res = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response

let restoreLayout: () => void

beforeEach(() => {
  restoreLayout = mockListLayout()
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const target = String(url)
    if (target.startsWith('/api/vehicles/capped-count')) return res({ count: 1, isCapped: false })
    if (!target.startsWith('/api/vehicles')) return res({ data: [] })
    return res({ data: [emptyVehicle], meta: { hasNextPage: false, nextCursor: null } })
  })
})

afterEach(async () => {
  cleanup()
  restoreLayout()
  await settleVirtualizerTimers()
  vi.mocked(fetchWithAuth).mockReset()
})

describe('VehicleList empty values (AUT-1763)', () => {
  it('WHEN VIN, plate and customer are empty THEN each shows one muted dash and no "k. A."', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SavedViewsProvider userKey="u">
          <DashboardWidgetsProvider userKey="u">
            <MemoryRouter initialEntries={['/vehicles']}>
              <Routes>
                <Route path="/vehicles" element={<VehicleList />} />
              </Routes>
            </MemoryRouter>
          </DashboardWidgetsProvider>
        </SavedViewsProvider>
      </QueryClientProvider>,
    )

    const row = (await screen.findByText('Fiat Panda')).closest('tr')!
    const dashes = within(row).getAllByText('—')
    expect(dashes).toHaveLength(3)
    dashes.forEach((dash) => expect(dash).toHaveClass('text-muted-foreground'))
    expect(within(row).queryByText('k. A.')).not.toBeInTheDocument()
  })

  it('WHEN a cell holds the empty dash THEN the CSV cell is empty', () => {
    const columns = [{ id: 'plate', accessorFn: () => '', columnDef: { meta: { label: 'Kennzeichen' } } }] as unknown as Parameters<typeof buildDataTableCsvFromDom>[0]
    const { container } = render(
      <div data-table-row="true">
        <div data-column-id="plate">
          <EmptyValue />
        </div>
      </div>,
    )
    const csv = buildDataTableCsvFromDom(columns, Array.from(container.querySelectorAll('[data-table-row]')))
    expect(csv).not.toContain('—')
    expect(csv.trim()).toBe('Kennzeichen')
  })
})
