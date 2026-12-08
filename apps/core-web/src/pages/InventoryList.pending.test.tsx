import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../locales/de/common.json'
import deInventory from '../../../../locales/de/inventory.json'
import InventoryList from './InventoryList'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))
const access = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(access.role) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const dialogCopy = deInventory.addItemDialog
const loading = deCommon.dataTable.loading

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const httpResponse = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response

const serverItem = {
  id: 'srv-1',
  sku: 'OF-9',
  name: 'Ölfilter',
  brand: 'Bosch',
  price: 19.5,
  status: 'IN_STOCK',
  quantity_available: 3,
  warehouse_location: 'A-1',
}

let postGate: Deferred<Response> | null
let listGate: Promise<Response> | null
let items: Array<typeof serverItem>

const activatedSkeleton = () => document.querySelector('tbody .animate-pulse')

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="route">{location.pathname}{location.search}</output>
}

function renderList() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={['/inventory?sortField=status']}>
            <InventoryList />
            <LocationProbe />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)

beforeEach(() => {
  access.role = 'ADMIN'
  postGate = null
  listGate = null
  items = []
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.startsWith('/api/brands')) {
      return httpResponse(200, { data: [], meta: { total: 0, page: 1, limit: 10, totalPages: 1 } })
    }
    if (path.startsWith('/api/inventory/locations')) return httpResponse(200, [])
    if (path.startsWith('/api/inventory/price-operations')) return httpResponse(200, { data: [], meta: { hasNextPage: false, nextCursor: null } })
    if (init?.method === 'POST' && path === '/api/inventory') {
      return postGate ? postGate.promise : httpResponse(201, serverItem)
    }
    if (path.startsWith('/api/inventory')) {
      if (listGate) {
        const gate = listGate
        listGate = null
        return gate
      }
      return httpResponse(200, {
        data: items,
        meta: { total: items.length, page: 1, pageSize: 10, pageCount: 1 },
      })
    }
    return httpResponse(200, { data: [] })
  })
})

afterEach(() => {
  cleanup()
  vi.mocked(fetchWithAuth).mockReset()
})

describe('InventoryList create behind a pending row (ADR-0036 R1)', () => {
  // Scenario 5: a pending row has no article number, price or actions, and the server row replaces it once.
  it('shows a pending row without number, price or actions, then swaps in the server row once', async () => {
    vi.useFakeTimers()
    let releaseList!: (value: Response) => void
    try {
      listGate = new Promise((done) => { releaseList = done })
      postGate = deferred<Response>()
      renderList()
      fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.change(screen.getByLabelText(dialogCopy.sku), { target: { value: 'OF-9' } })
      fireEvent.change(screen.getByLabelText(dialogCopy.name), { target: { value: 'Ölfilter' } })
      fireEvent.change(screen.getByLabelText(dialogCopy.costPrice), { target: { value: '8.5' } })
      fireEvent.change(screen.getByLabelText(dialogCopy.retailPrice), { target: { value: '19.5' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(INTERACTION_LOADING_TIMINGS.skeletonDelayMs) })
      expect(activatedSkeleton()).not.toBeNull()

      fireEvent.click(screen.getByRole('button', { name: dialogCopy.submit }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })

      const [pending] = bodyRows()
      expect(activatedSkeleton()).toBeNull()
      expect(screen.getAllByText(loading.pendingRow)).toHaveLength(1)
      expect(pending).toHaveTextContent('Ölfilter')
      expect(pending).not.toHaveTextContent('OF-9')
      expect(pending).not.toHaveTextContent('19,50')
      expect(pending).not.toHaveTextContent('8,50')
      expect(pending).toHaveAttribute('aria-disabled', 'true')
      expect(within(pending!).queryAllByRole('button')).toHaveLength(0)
      expect(within(pending!).queryAllByRole('link')).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }

    releaseList(httpResponse(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } }))
    items = [serverItem]
    await act(async () => postGate?.resolve(httpResponse(201, serverItem)))

    await waitFor(() => expect(screen.queryAllByText(loading.pendingRow)).toHaveLength(0))
    const rows = bodyRows().filter((row) => row.textContent?.includes('Ölfilter'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('OF-9')
    expect(rows[0]).toHaveTextContent('19,50')
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  // AUT-1464: the created toast offers a one-click way to the new item.
  it('offers an "Open" action on the created toast that opens the new item', async () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
    fireEvent.change(await screen.findByLabelText(dialogCopy.sku), { target: { value: 'OF-9' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.name), { target: { value: 'Ölfilter' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.costPrice), { target: { value: '8.5' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.retailPrice), { target: { value: '19.5' } })
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.submit }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const options = vi.mocked(toast.success).mock.calls[0]![1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe(dialogCopy.open)
    act(() => options.action.onClick())
    expect(screen.getByTestId('route')).toHaveTextContent('/inventory/srv-1/ledger?sku=OF-9')
  })

  // AUT-1464: opening stock travels with the create (one request, one booking on the server).
  it('sends no initial_stock when the opening stock is left empty', async () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
    fireEvent.change(await screen.findByLabelText(dialogCopy.sku), { target: { value: 'OF-9' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.name), { target: { value: 'Ölfilter' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.costPrice), { target: { value: '8.5' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.retailPrice), { target: { value: '19.5' } })
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.submit }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    const post = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String(post![1]!.body))).not.toHaveProperty('initial_stock')
  })

  it('hides the opening stock for roles without stock.receive', async () => {
    access.role = 'SALES'
    renderList()
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
    await screen.findByLabelText(dialogCopy.sku)
    expect(screen.queryByText(dialogCopy.initialStock.heading)).toBeNull()
    expect(screen.queryByLabelText(dialogCopy.initialStock.quantity)).toBeNull()
  })

  it('refuses a quantity without a bin and sends nothing', async () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
    fireEvent.change(await screen.findByLabelText(dialogCopy.sku), { target: { value: 'OF-9' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.name), { target: { value: 'Ölfilter' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.costPrice), { target: { value: '8.5' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.retailPrice), { target: { value: '19.5' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.initialStock.quantity), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.submit }))

    expect(toast.error).toHaveBeenCalledWith(dialogCopy.initialStock.incomplete)
    expect(vi.mocked(fetchWithAuth).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })

  // AUT-1460: a lost response (no HTTP status) reopens with the entries and no field marked.
  it('reopens a row whose response was lost with its entries and no field error', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
      if (init?.method === 'POST' && String(url) === '/api/inventory') throw new TypeError('Failed to fetch')
      if (String(url).startsWith('/api/inventory/price-operations')) return httpResponse(200, { data: [], meta: { hasNextPage: false, nextCursor: null } })
      if (String(url).startsWith('/api/inventory/locations')) return httpResponse(200, [])
      if (String(url).startsWith('/api/inventory')) return httpResponse(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } })
      return httpResponse(200, { data: [] })
    })
    renderList()
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
    fireEvent.change(await screen.findByLabelText(dialogCopy.sku), { target: { value: 'UIA-1' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.name), { target: { value: 'Bremsbelag' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.costPrice), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.retailPrice), { target: { value: '9' } })
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.submit }))

    fireEvent.click(await screen.findByRole('button', { name: dialogCopy.editAgain }))
    expect(await screen.findByLabelText(dialogCopy.sku)).toHaveValue('UIA-1')
    expect(screen.getByLabelText(dialogCopy.costPrice)).toHaveValue(5)
    expect(screen.getByLabelText(dialogCopy.sku)).not.toHaveAttribute('aria-invalid')
    expect(screen.getByLabelText(dialogCopy.costPrice)).not.toHaveAttribute('aria-invalid')
  })

  // AUT-1460: the brand chosen before the refusal is restored on reopen.
  it('restores the chosen brand when a refused create is edited again', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
      const path = String(url)
      if (init?.method === 'POST' && path === '/api/inventory') return httpResponse(409, { statusCode: 409, message: 'Conflict' })
      if (path.startsWith('/api/brands')) return httpResponse(200, { data: [{ id: 7, name: 'Bosch', isVehicleMake: false, isPartManufacturer: true }], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })
      if (path.startsWith('/api/inventory/price-operations')) return httpResponse(200, { data: [], meta: { hasNextPage: false, nextCursor: null } })
      if (path.startsWith('/api/inventory/locations')) return httpResponse(200, [])
      if (path.startsWith('/api/inventory')) return httpResponse(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } })
      return httpResponse(200, { data: [] })
    })
    renderList()
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.trigger }))
    fireEvent.change(await screen.findByLabelText(dialogCopy.sku), { target: { value: 'UIA-1' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.name), { target: { value: 'Bremsbelag' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.costPrice), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText(dialogCopy.retailPrice), { target: { value: '9' } })
    fireEvent.click((await screen.findAllByRole('combobox'))[0]!)
    fireEvent.click(await screen.findByText('Bosch'))
    fireEvent.click(screen.getByRole('button', { name: dialogCopy.submit }))

    fireEvent.click(await screen.findByRole('button', { name: dialogCopy.editAgain }))
    expect((await screen.findAllByRole('combobox'))[0]).toHaveTextContent('Bosch')
    expect(screen.getByText(dialogCopy.errors.skuTaken)).toBeInTheDocument()
  })
})
