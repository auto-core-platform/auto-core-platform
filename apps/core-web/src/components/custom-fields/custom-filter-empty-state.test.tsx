import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import CustomerList from '@/pages/customers/CustomerList'
import VehicleList from '@/pages/vehicles/VehicleList'
import { deCustomers } from '@/test/de-customers'
import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import enCustomers from '../../../../../locales/en/customers.json'
import enVehicles from '../../../../../locales/en/vehicles.json'

// Only the network boundary and the session are faked: list, custom field filters and table run together.
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { customFieldsEnabled: true } }),
}))
vi.mock('@/api/custom-fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/custom-fields')>()),
  useCustomFieldDefinitions: () => ({
    data: [{ id: 'def-fleet', key: 'flotte', label: 'Flotte', type: 'TEXT', options: null, archived: false, show_as_column: false }],
  }),
}))

const FILTERED = '?cf.flotte%5Bcontains%5D=nirgends'

let requests: URL[]
let restoreLayout: () => void

function LocationProbe() {
  return <output data-testid="url">{useLocation().search}</output>
}

function renderList(path: '/customers' | '/vehicles', search = '') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[`${path}${search}`]}>
            <LocationProbe />
            <Routes>
              <Route path="/customers" element={<CustomerList />} />
              <Route path="/vehicles" element={<VehicleList />} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  requests = []
  restoreLayout = mockListLayout()
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const target = new URL(String(url), 'http://x')
    requests.push(target)
    const body = target.pathname.endsWith('/capped-count')
      ? { count: 0, isCapped: false }
      : { data: [], meta: { hasNextPage: false, nextCursor: null } }
    return { ok: true, status: 200, json: async () => body } as Response
  })
})

afterEach(async () => {
  cleanup()
  restoreLayout()
  await settleVirtualizerTimers()
  vi.mocked(fetchWithAuth).mockReset()
})

describe.each([
  { path: '/customers' as const, filtered: deCustomers.list.emptyFiltered, empty: deCustomers.list.empty },
  { path: '/vehicles' as const, filtered: deVehicles.list.emptyFiltered, empty: deVehicles.list.empty },
])('empty $path list with a custom field filter (AUT-3528)', ({ path, filtered, empty }) => {
  it('names the filter and the reset button removes it', async () => {
    renderList(path, FILTERED)
    expect(await screen.findByText(filtered)).toBeTruthy()
    expect(screen.queryByText(empty)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.resetFilters }))

    expect(await screen.findByText(empty)).toBeTruthy()
    expect(screen.queryByText(filtered)).toBeNull()
    expect(screen.getByTestId('url').textContent).toBe('')
    expect(requests.some((request) => request.searchParams.has('cf.flotte[contains]'))).toBe(true)
  })

  it('keeps the first-record empty state without a filter', async () => {
    renderList(path)
    expect(await screen.findByText(empty)).toBeTruthy()
    expect(screen.queryByText(filtered)).toBeNull()
  })
})

it('has English texts for both filtered empty states (AUT-3528)', () => {
  expect(enCustomers.list.emptyFiltered).toBe('No customers match the filter')
  expect(enVehicles.list.emptyFiltered).toBe('No vehicles match the filter')
})
