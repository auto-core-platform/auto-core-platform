import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import deFinance from '../../../../../locales/de/finance.json'
import errorsDe from '../../../../../locales/de/errors.json'
import PurchaseOrderCreate from './PurchaseOrderCreate'
import PurchaseOrderList from './PurchaseOrderList'
import { usePurchaseOrderDraft } from './usePurchaseOrderDraft'
import * as pendingCreate from './usePurchaseOrderPendingCreate'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const confirmed = {
  id: 'po-1',
  vendor_id: 'vendor-1',
  vendor: {
    id: 'vendor-1',
    name: 'Nordteile',
    email: 'nord@example.test',
    account_number: 'K-88',
    createdAt: '2026-11-08T00:00:00.000Z',
    updatedAt: '2026-11-08T00:00:00.000Z',
  },
  status: 'DRAFT',
  order_number: 'PO-9',
  items: [],
  createdAt: '2026-11-08T00:00:00.000Z',
}

let orders = [confirmed]
let post: Response | Promise<Response> = http(500, {})
let posts: unknown[] = []
let listGate: Promise<Response> | null = null

const pastSkeleton = () => act(() => new Promise((done) => setTimeout(done, 350)))
const activatedSkeleton = () => document.querySelector('tbody .animate-pulse')

/** A non-cursor sort keeps the paged offset list whose refetch lifecycle these tests cover (AUT-961). */
const OFFSET_LIST = '/purchase-orders?sortField=vendor&sortDirection=asc'

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">
          <MemoryRouter initialEntries={[OFFSET_LIST]}>
            <Routes>
              <Route path="/purchase-orders" element={<PurchaseOrderList />} />
              <Route path="/purchase-orders/new" element={<PurchaseOrderCreate />} />
              <Route path="/purchase-orders/:id" element={<p>confirmed-order</p>} />
            </Routes>
            <LocationProbe />
          </MemoryRouter>
        </DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  orders = []
  posts = []
  listGate = null
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path.startsWith('/api/purchase-orders') && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)))
      return post
    }
    if (path.startsWith('/api/purchase-orders')) {
      return listGate ?? http(200, { data: orders, meta: { total: orders.length, page: 1, pageSize: 10, pageCount: 1 } })
    }
    return http(200, [])
  })
})

describe('PurchaseOrderList create behind a pending row (ADR-0036 R1)', () => {
  it('shows the vendor without an order number, then opens the server order once', async () => {
    let release: (response: Response) => void = () => {}
    post = new Promise((resolve) => {
      release = resolve
    })
    pendingCreate.queuePurchaseOrderCreate({ vendorId: 'vendor-1', vendorName: 'Nordteile' })
    renderList()

    expect(await screen.findByText('Nordteile', undefined, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByText('PO-9')).not.toBeInTheDocument()
    expect(screen.queryByText(deFinance.purchaseOrders.list.deleted)).not.toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Nordteile/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByRole('link', { name: 'PO-9' })).not.toBeInTheDocument()

    orders = [confirmed]
    release(http(201, { id: 'po-1' }))

    expect(await screen.findByText('confirmed-order')).toBeInTheDocument()
    expect(screen.getAllByText('confirmed-order')).toHaveLength(1)
  })

  it('keeps the shell on 403 and does not show the server body or open an order', async () => {
    post = http(403, { message: 'Geheim' })
    pendingCreate.queuePurchaseOrderCreate({ vendorId: 'vendor-1', vendorName: 'Nordteile' })
    renderList()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(errorsDe.codes.HTTP_403)
    expect(screen.queryByText('Geheim')).not.toBeInTheDocument()
    expect(screen.getByText('Nordteile')).toBeInTheDocument()
    expect(screen.queryByText('confirmed-order')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('PO-9')).not.toBeInTheDocument())
  })

  it('AUT-3282: a coded refusal names its reason instead of the generic text', async () => {
    post = http(409, { code: 'PURCHASE_ORDER_VENDOR_INACTIVE', message: 'x' })
    pendingCreate.queuePurchaseOrderCreate({ vendorId: 'vendor-1', vendorName: 'Nordteile' })
    renderList()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(errorsDe.codes.PURCHASE_ORDER_VENDOR_INACTIVE)
    expect(alert).not.toHaveTextContent(deFinance.purchaseOrders.create.createFailed)
  })

  // AUT-2701: "Bearbeiten" after any refusal returns to the vendor step with the vendor picked and the refusal shown.
  it('AUT-2701: Bearbeiten after a 500 opens the vendor step with the refusal and creates nothing again', async () => {
    post = http(500, {})
    pendingCreate.queuePurchaseOrderCreate({ vendorId: 'vendor-1', vendorName: 'Nordteile' })
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: deCommon.dataTable.loading.edit }))

    expect(await screen.findByTestId('po-create-refused')).toHaveTextContent(deFinance.purchaseOrders.create.createFailed)
    expect(screen.getByTestId('location')).toHaveTextContent('/purchase-orders/new?vendorId=vendor-1')
    expect(posts).toHaveLength(1)
  })

  it('shows the pending order while the first list load is still unresolved', async () => {
    let releaseList!: (value: Response) => void
    vi.useFakeTimers()
    try {
      listGate = new Promise((done) => { releaseList = done })
      post = new Promise(() => {})
      renderList()
      await act(async () => { await vi.advanceTimersByTimeAsync(INTERACTION_LOADING_TIMINGS.skeletonDelayMs) })
      expect(activatedSkeleton()).not.toBeNull()
      pendingCreate.queuePurchaseOrderCreate({ vendorId: 'vendor-1', vendorName: 'Nordteile' })
      fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: deFinance.columns.vendor }))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })

      expect(screen.getByText('Nordteile')).toBeInTheDocument()
      expect(activatedSkeleton()).toBeNull()
      expect(screen.queryByText('PO-9')).not.toBeInTheDocument()
      expect(posts).toHaveLength(1)
      releaseList(http(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('queues one order when the handoff runs twice, and the list posts once', async () => {
    const queued = vi.spyOn(pendingCreate, 'queuePurchaseOrderCreate')
    post = new Promise(() => {})
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const { result, unmount } = renderHook(() => usePurchaseOrderDraft(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>{children}</MemoryRouter>
        </QueryClientProvider>
      ),
    })
    await act(async () => {
      await result.current.triggerAutoSave({ vendorId: 'vendor-1', vendorName: 'Nordteile' }, { immediate: true })
      await result.current.triggerAutoSave({ vendorId: 'vendor-1', vendorName: 'Nordteile' }, { immediate: true })
    })
    expect(queued).toHaveBeenCalledTimes(1)
    unmount()

    renderList()
    expect(await screen.findByText('Nordteile')).toBeInTheDocument()
    await pastSkeleton()
    expect(posts).toHaveLength(1)
    queued.mockRestore()
  })

  it.each([80, 250])(
    'paints populated rows promptly and clears busy state after GET /api/purchase-orders resolves at %i ms (AUT-1025 Scenario 4)',
    async (delayMs) => {
      let releaseList!: (value: Response) => void
      vi.useFakeTimers()
      try {
        listGate = new Promise((done) => {
          releaseList = done
        })
        renderList()

        await act(async () => {
          await vi.advanceTimersByTimeAsync(delayMs)
        })
        releaseList(
          http(200, {
            data: [confirmed],
            meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
          }),
        )
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0)
        })

        expect(screen.getByRole('link', { name: 'PO-9' })).toBeInTheDocument()
        expect(screen.getByText('Nordteile')).toBeInTheDocument()
        expect(activatedSkeleton()).toBeNull()
        expect(screen.getByRole('table')).not.toHaveAttribute('aria-busy', 'true')
      } finally {
        vi.useRealTimers()
      }
    },
  )
})

describe('PurchaseOrderList search hit (AUT-3296)', () => {
  it('names why a hit matches, and nothing on a row without a reason', async () => {
    orders = [
      { ...confirmed, search_match: 'LS-4711' },
      { ...confirmed, id: 'po-2', order_number: 'PO-10' },
    ] as (typeof confirmed)[]
    renderList()

    expect(await screen.findAllByText('Treffer: LS-4711', undefined, { timeout: 3000 })).not.toHaveLength(0)
    expect(screen.getByRole('row', { name: /PO-10/ })).not.toHaveTextContent('Treffer:')
  })
})

describe('PurchaseOrderList supplier hint (AUT-3294)', () => {
  it('WHEN a sent order changed and the vendor was not told THEN the row says so', async () => {
    orders = [{ ...confirmed, status: 'SENT', supplier_change_pending: true } as typeof confirmed]
    renderList()
    await pastSkeleton()

    expect(await screen.findAllByText(deFinance.purchaseOrders.list.supplierNotInformed)).not.toHaveLength(0)
  })
})
