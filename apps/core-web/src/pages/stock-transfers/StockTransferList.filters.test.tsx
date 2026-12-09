import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import StockTransferList from './StockTransferList'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/api/inventory', async () => {
  const actual = await vi.importActual<typeof import('@/api/inventory')>('@/api/inventory')
  return {
    ...actual,
    useInventory: () => ({
      data: { data: [{ id: 'item-1', sku: 'OF-1', name: 'Ölfilter' }] },
      isFetching: false,
    }),
  }
})
const authSession = vi.hoisted(() => ({ activeSiteId: null as string | null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { userId: 'user-1', activeRole: 'ADMIN', activeSiteId: authSession.activeSiteId } }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const base = {
  fromSiteId: 'site-w', fromSiteName: 'Wien', toSiteId: 'site-g', toSiteName: 'Graz',
  version: 1, requestedByUserId: 'user-1', createdAt: '2026-11-08T00:00:00.000Z', updatedAt: '2026-11-08T00:00:00.000Z',
  lines: [{ id: 'line-1', requestedQty: 2 }],
}
const transfers = [
  { ...base, id: 't1', transferNumber: 'TR-1', status: 'REQUESTED' },
  { ...base, id: 't2', transferNumber: 'TR-2', status: 'APPROVED' },
  { ...base, id: 't3', transferNumber: 'TR-3', status: 'SHIPPED' },
  { ...base, id: 't4', transferNumber: 'TR-4', status: 'COMPLETED' },
  { ...base, id: 't5', transferNumber: 'TR-5', status: 'CANCELLED' },
]
let list: unknown[] = transfers

function Loc() {
  const location = useLocation()
  return <p data-testid="loc">{decodeURIComponent(location.search)}</p>
}

function renderList(url = '/stock-transfers') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <MemoryRouter initialEntries={[url]}>
          <Loc />
          <Routes>
            <Route path="/stock-transfers" element={<StockTransferList />} />
          </Routes>
        </MemoryRouter>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  list = transfers
  authSession.activeSiteId = null
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
    const path = String(url)
    if (path.startsWith('/api/stock-transfers')) return http(200, list)
    if (path === '/api/me/sites') return http(200, [])
    return http(200, [])
  })
})

describe('StockTransferList status and todo filters (AUT-1665)', () => {
  it('WHEN the list opens without filter THEN completed and cancelled are hidden and Offen is pressed', async () => {
    renderList()
    await screen.findByText('TR-1')
    expect(screen.getByText('TR-3')).toBeInTheDocument()
    expect(screen.queryByText('TR-4')).not.toBeInTheDocument()
    expect(screen.queryByText('TR-5')).not.toBeInTheDocument()
    expect(screen.getByTestId('stock-transfer-quick-filter-open')).toHaveAttribute('aria-pressed', 'true')
  })

  it('WHEN Abgeschlossen is selected THEN it is added to the open set and kept in the URL', async () => {
    renderList()
    fireEvent.click(await screen.findByTestId('stock-transfer-quick-filter-COMPLETED'))
    expect(await screen.findByText('TR-4')).toBeInTheDocument()
    expect(screen.queryByText('TR-5')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('filter_status=REQUESTED,APPROVED,SHIPPED,COMPLETED'))
  })

  it('WHEN the URL carries a status THEN a reload shows exactly it', async () => {
    renderList('/stock-transfers?filter_status=CANCELLED')
    expect(await screen.findByText('TR-5')).toBeInTheDocument()
    expect(screen.queryByText('TR-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('stock-transfer-quick-filter-CANCELLED')).toHaveAttribute('aria-pressed', 'true')
  })

  it('WHEN Alle is clicked THEN every status shows', async () => {
    renderList()
    fireEvent.click(await screen.findByTestId('stock-transfer-quick-filter-all'))
    expect(await screen.findByText('TR-5')).toBeInTheDocument()
    expect(screen.getByText('TR-4')).toBeInTheDocument()
  })

  it('WHEN the active site is Wien THEN Zu erledigen counts and shows only the Wien steps', async () => {
    authSession.activeSiteId = 'site-w'
    renderList()
    const todo = await screen.findByTestId('stock-transfer-quick-filter-todo')
    await waitFor(() => expect(todo).toHaveTextContent('Zu erledigen (2)'))
    fireEvent.click(todo)
    await waitFor(() => expect(screen.queryByText('TR-3')).not.toBeInTheDocument())
    expect(screen.getByText('TR-1')).toBeInTheDocument()
    expect(screen.getByText('TR-2')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('filter_todo=1'))
  })

  it('WHEN the active site is Graz THEN Zu erledigen shows the shipped transfer to receive', async () => {
    authSession.activeSiteId = 'site-g'
    renderList('/stock-transfers?filter_todo=1')
    expect(await screen.findByText('TR-3')).toBeInTheDocument()
    expect(screen.queryByText('TR-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('stock-transfer-quick-filter-todo')).toHaveTextContent('Zu erledigen (1)')
  })

  it('WHEN nothing matches THEN the empty state shows and Zurücksetzen restores the default', async () => {
    list = [transfers[3]]
    renderList()
    expect(await screen.findByText(deCommon.dataTable.noResults)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('stock-transfer-quick-filter-all'))
    expect(await screen.findByText('TR-4')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.reset }))
    await waitFor(() => expect(screen.getByTestId('loc')).not.toHaveTextContent('filter_status'))
    expect(await screen.findByText(deCommon.dataTable.noResults)).toBeInTheDocument()
  })
})
