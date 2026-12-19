import { cleanup, fireEvent, render, screen, waitFor, within, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop'
import { mockListLayout, settleVirtualizerTimers } from '@/components/data-table/data-table-infinite-test-utils'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { deWorkshop } from '@/test/de-workshop'
import deCommon from '../../../../../locales/de/common.json'
import WorkshopOrderList from './WorkshopOrderList'

// Only the network boundary is faked. The real list, intake dialog, create mutation and orders query run together.
vi.mock('@/api/client', () => ({
  API_BASE_URL: 'http://127.0.0.1:3000',
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/auth/AuthProvider', () => ({
  useAuth: () => ({ claims: { role: 'ADMIN' } }),
}))

const oi = deWorkshop.orderIntake
const loading = deCommon.dataTable.loading

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const vehicle = {
  id: 'vehicle-1',
  make: 'Volkswagen',
  model: 'Golf VII',
  year: 2018,
  plate: 'W-12345AB',
  customer: { id: 'customer-1', first_name: 'Pilot', last_name: 'Customer', type: 'PRIVATE', address_street: 'Teststraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
}

function serverOrder(id: string, orderNumber: string) {
  return {
    id,
    order_number: orderNumber,
    createdAt: '2026-11-06T08:00:00.000Z',
    status: 'SCHEDULED',
    vehicle,
    customer: vehicle.customer,
    tasks: [],
  }
}

const httpResponse = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response

type FakeServer = {
  orders: ReturnType<typeof serverOrder>[]
  orderListGets: number
  postBodies: Record<string, unknown>[]
  /** Settles the next POST. Left null, the POST answers with the next entry of `postResults`. */
  postGate: Deferred<Response> | null
  postResults: Response[]
  /** Holds the next orders GET until released. */
  listGate: Deferred<void> | null
  /** Makes the next orders GET answer 500. */
  failNextList: boolean
}

let server: FakeServer
let queryClient: QueryClient

function installFakeServer() {
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const target = String(url)
    if (target.startsWith('/api/workshop/search')) {
      return httpResponse(200, { data: { vehicles: [vehicle], customers: [] } })
    }
    if (target.startsWith('/api/workshop/orders/capped-count')) {
      return httpResponse(200, { count: server.orders.length, isCapped: false })
    }
    if (target.startsWith('/api/workshop/orders')) {
      if (init?.method === 'POST') {
        server.postBodies.push(JSON.parse(String(init.body)))
        return server.postGate ? server.postGate.promise : (server.postResults.shift() as Response)
      }
      // The intake dialog's appointment lookup for the picked vehicle is not a list load.
      if (/[?&]vehicleId=/.test(target)) return httpResponse(200, { data: [], meta: { page: 1, pageSize: 50, total: 0, pageCount: 1 } })
      server.orderListGets += 1
      const gate = server.listGate
      server.listGate = null
      if (gate) await gate.promise
      if (server.failNextList) {
        server.failNextList = false
        return httpResponse(500, {})
      }
      const total = server.orders.length
      return httpResponse(200, { data: server.orders, meta: { page: 1, pageSize: 10, total, pageCount: 1 } })
    }
    return httpResponse(200, { data: [] })
  })
}

/** The order-number sort keeps the paged offset list, whose refetch lifecycle these tests cover (AUT-956). */
const OFFSET_LIST = '/workshop/orders?sortField=orderNo&sortDirection=asc'

function renderList(initialEntry = OFFSET_LIST) {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="/workshop/orders" element={<WorkshopOrderList />} />
              <Route path="/workshop/orders/:id" element={<h1>Order detail route</h1>} />
            </Routes>
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

/** Opens the real intake dialog, picks the vehicle and submits; the dialog stays until the server answered. */
async function submitIntake() {
  fireEvent.click(await screen.findByRole('button', { name: deWorkshop.orders.list.newOrder }))
  fireEvent.change(await screen.findByPlaceholderText(oi.searchPlaceholder), { target: { value: 'W-12345' } })
  fireEvent.click(await screen.findByRole('button', { name: /2018 Volkswagen Golf VII/i }))
  fireEvent.change(document.getElementById('order-intake-odometer') as HTMLInputElement, { target: { value: '12000' } })
  fireEvent.change(document.getElementById('order-intake-fuel') as HTMLInputElement, { target: { value: '50' } })
  fireEvent.click(screen.getByRole('button', { name: oi.createOrder }))
}

const pendingRows = () => screen.queryAllByText(loading.pendingRow)
const settle = () => act(() => new Promise((done) => setTimeout(done, 30)))

beforeEach(() => {
  server = { orders: [], orderListGets: 0, postBodies: [], postGate: null, postResults: [], listGate: null, failNextList: false }
  installFakeServer()
})

afterEach(() => {
  cleanup()
  vi.mocked(fetchWithAuth).mockReset()
})

describe('WorkshopOrderList create (AUT-2700)', () => {
  it('waits for the server, then closes the dialog and lists the new order without a placeholder row', async () => {
    renderList()
    await screen.findByText(deWorkshop.orders.list.emptyFiltered)

    server.postGate = deferred<Response>()
    await submitIntake()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(pendingRows()).toHaveLength(0)
    await waitFor(() => expect(screen.getByRole('button', { name: oi.createOrder })).toBeDisabled())
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(oi.reason.creating)

    server.orders = [serverOrder('order-new', 'WO-2026-0100')]
    server.postGate.resolve(httpResponse(201, serverOrder('order-new', 'WO-2026-0100')))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: 'Order detail route' })).toBeInTheDocument()
    expect(pendingRows()).toHaveLength(0)
    expect(server.postBodies).toEqual([expect.objectContaining({ customerId: 'customer-1', vehicleId: 'vehicle-1' })])
  })

  it.each([400, 409, 422])('keeps the dialog and its inputs after a %s, adds no row and never sends the create again', async (status) => {
    server.postResults = [httpResponse(status, { statusCode: status })]
    renderList()
    await screen.findByText(deWorkshop.orders.list.emptyFiltered)

    await submitIntake()
    expect(await screen.findByTestId('intake-create-error')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect((document.getElementById('order-intake-odometer') as HTMLInputElement).value).toBe('12000')
    expect(screen.queryByRole('button', { name: oi.retryCreate })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: loading.retry })).not.toBeInTheDocument()
    expect(pendingRows()).toHaveLength(0)
    await settle()
    expect(server.postBodies).toHaveLength(1)
  })

  it('offers the retry in the dialog after a 500 and lists the order once the retry works', async () => {
    server.postResults = [httpResponse(500, {}), httpResponse(201, serverOrder('order-new', 'WO-2026-0100'))]
    renderList()
    await screen.findByText(deWorkshop.orders.list.emptyFiltered)

    await submitIntake()
    fireEvent.click(await screen.findByRole('button', { name: oi.retryCreate }))
    server.orders = [serverOrder('order-new', 'WO-2026-0100')]
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: 'Order detail route' })).toBeInTheDocument()
    expect(server.postBodies).toHaveLength(2)
  })
})

describe('WorkshopOrderList filter change', () => {
  const changeSearch = async () => {
    fireEvent.change(await screen.findByPlaceholderText(deWorkshop.orders.list.searchPlaceholder), { target: { value: 'Golf' } })
  }

  // Regression guard for scenarios 3 and 4 through the real orders query: dropping keepPreviousData loses the stale
  // preview (busy table, status text) even though the retained rows still show.
  it('keeps the previous page busy and locked while a filter change loads, then swaps in the new page', async () => {
    server.orders = [serverOrder('order-old', 'WO-2026-0001')]
    renderList()
    await screen.findByText('WO-2026-0001')

    server.orders = [serverOrder('order-new', 'WO-2026-0002')]
    server.listGate = deferred<void>()
    const release = server.listGate
    await changeSearch()

    await waitFor(() => expect(server.orderListGets).toBe(2))
    expect(await screen.findByText(loading.stalePreview)).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('WO-2026-0001')).toBeInTheDocument()

    release.resolve()
    expect(await screen.findByText('WO-2026-0002')).toBeInTheDocument()
    expect(screen.queryByText('WO-2026-0001')).not.toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false')
    expect(screen.queryByText(loading.stalePreview)).not.toBeInTheDocument()
  })

  it('keeps the last page and offers Retry when the filter change fails, then recovers', async () => {
    server.orders = [serverOrder('order-old', 'WO-2026-0001')]
    renderList()
    await screen.findByText('WO-2026-0001')

    server.failNextList = true
    await changeSearch()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(loading.loadFailed)
    expect(screen.getByText('WO-2026-0001')).toBeInTheDocument()

    server.orders = [serverOrder('order-new', 'WO-2026-0002')]
    fireEvent.click(within(alert).getByRole('button', { name: loading.retry }))
    expect(await screen.findByText('WO-2026-0002')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('WorkshopOrderList first load', () => {
  // The skeleton gate must stay silent for a fast response: no skeleton node may ever be added, and the rows
  // show the moment the data lands instead of waiting on the gate.
  it('never mounts a skeleton and shows the rows at once when the first page arrives within 200 ms', async () => {
    server.orders = [serverOrder('order-old', 'WO-2026-0001')]
    server.listGate = deferred<void>()
    const release = server.listGate
    let skeletonSeen = false
    const observer = new MutationObserver(() => {
      if (document.querySelector('.animate-pulse')) skeletonSeen = true
    })
    observer.observe(document.body, { childList: true, subtree: true })

    renderList()
    await act(() => new Promise((done) => setTimeout(done, 100)))
    release.resolve()

    expect(await screen.findByText('WO-2026-0001')).toBeInTheDocument()
    await act(() => new Promise((done) => setTimeout(done, 500)))
    observer.disconnect()
    expect(skeletonSeen).toBe(false)
    expect(screen.getByText('WO-2026-0001')).toBeInTheDocument()
  })
})

describe('WorkshopOrderList infinite mode create (AUT-956)', () => {
  let restoreLayout: () => void
  beforeEach(() => {
    restoreLayout = mockListLayout()
  })
  afterEach(() => restoreLayout())
  afterAll(settleVirtualizerTimers)

  it('opens the new order and resets the cached list, so the way back shows it without "Liste aktualisieren" (AUT-2497)', async () => {
    server.orders = [serverOrder('order-old', 'WO-2026-0001')]
    renderList('/workshop/orders')
    expect(await screen.findByText('WO-2026-0001')).toBeInTheDocument()

    server.postResults = [httpResponse(201, serverOrder('order-new', 'WO-2026-0100'))]
    server.orders = [serverOrder('order-new', 'WO-2026-0100'), serverOrder('order-old', 'WO-2026-0001')]
    await submitIntake()

    expect(await screen.findByRole('heading', { name: 'Order detail route' })).toBeInTheDocument()
    const cached = queryClient.getQueryCache().findAll({ queryKey: workshopKeys.orderCursorLists() })
    expect(cached.length).toBeGreaterThan(0)
    expect(cached.every((query) => query.state.data === undefined)).toBe(true)
    const counts = queryClient.getQueryCache().findAll({ queryKey: workshopKeys.orderCappedCounts() })
    expect(counts.length).toBeGreaterThan(0)
    expect(counts.every((query) => query.state.data === undefined)).toBe(true)
    expect(screen.queryByRole('button', { name: deCommon.dataTable.refreshList })).not.toBeInTheDocument()
  })
})
