import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import deCommon from '../../../../../locales/de/common.json'
import errorsDe from '../../../../../locales/de/errors.json'
import { deSales } from '@/test/de-sales'
import { InvoiceDraftEditorNavigationHost } from './invoice-draft-editor-navigation'
import InvoiceListPage from './InvoiceListPage'
import { queueInvoiceDraftCreate, takeQueuedInvoiceDraftCreate } from './useInvoicePendingCreate'

vi.mock('@/features/dashboard-widgets/AddToDashboardButton', () => ({ AddToDashboardButton: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('./InvoiceBacklogPanel', () => ({ InvoiceBacklogPanel: () => null }))
vi.mock('@/api/invoice-backlog', () => ({
  useBillableOrders: () => ({ data: undefined, isError: false }),
  useUnbilledDeliveries: () => ({ data: undefined, isError: false }),
}))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

const confirmed = {
  id: 'inv-9',
  status: 'DRAFT',
  invoice_number: null as string | null,
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer' },
  date: '2026-11-08T00:00:00.000Z',
  due_date: '2026-11-22T00:00:00.000Z',
  total_net: '10',
  total_tax: '2',
  total_gross: '12',
  items: [],
  sales_order_id: 'so-1',
}

let invoices = [] as Array<typeof confirmed>
let post: Response | Promise<Response> = http(500, {})
let posts: string[] = []
let listGate: Promise<Response> | null = null

const activatedSkeleton = () => document.querySelector('tbody .animate-pulse')

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        {/* Default router updates sit in startTransition and can stay uncommitted past findBy's 1s budget on a loaded runner. */}
        <MemoryRouter initialEntries={['/sales/invoices?sortField=status']} useTransitions={false}>
          <InvoiceDraftEditorNavigationHost />
          <Routes>
            <Route path="/sales/invoices" element={<InvoiceListPage />} />
            <Route path="/sales/invoices/:id/edit" element={<p>draft-editor</p>} />
          </Routes>
        </MemoryRouter>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  invoices = []
  posts = []
  listGate = null
  takeQueuedInvoiceDraftCreate()
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    const path = String(url)
    if (path === '/api/sales-orders/so-1/create-invoice' && init?.method === 'POST') {
      posts.push(path)
      return post
    }
    if (path.startsWith('/api/sales/invoices')) return listGate ?? http(200, invoices)
    return http(200, { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } })
  })
})

describe('InvoiceList pending draft (ADR-0036 R1)', () => {
  it('shows the customer without a number or a price, then opens the editor once', async () => {
    let release: (response: Response) => void = () => {}
    post = new Promise((resolve) => {
      release = resolve
    })
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    renderList()

    expect(await screen.findByText('Test Customer')).toBeInTheDocument()
    expect(screen.queryByText('RE-9')).not.toBeInTheDocument()
    expect(screen.queryByText(/0,00/)).not.toBeInTheDocument()
    expect(screen.queryByText('12,00')).not.toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Test Customer/ })).toHaveAttribute('aria-disabled', 'true')
    expect(within(screen.getByRole('row', { name: /Test Customer/ })).queryByRole('button')).not.toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Test Customer/ })).queryByRole('link')).not.toBeInTheDocument()

    await waitFor(() => expect(posts).toHaveLength(1))
    invoices = [{ ...confirmed, invoice_number: 'RE-9' }]
    await act(async () => {
      release(http(201, { id: 'inv-9' }))
    })

    try {
      expect(await screen.findByText('draft-editor', undefined, { timeout: 3000 })).toBeInTheDocument()
    } catch (error) {
      const alert = screen.queryByRole('alert')
      if (!alert) throw error
      throw new Error(`Draft create stayed on the list: ${alert.textContent}`, { cause: error })
    }
    expect(screen.getAllByText('draft-editor')).toHaveLength(1)
    expect(posts).toHaveLength(1)
  })

  it('keeps the row on 403 and shows the permission error, not the server body', async () => {
    post = http(403, { message: 'Geheim' })
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    renderList()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(errorsDe.codes.HTTP_403)
    expect(screen.queryByText('Geheim')).not.toBeInTheDocument()
    expect(screen.getByText('Test Customer')).toBeInTheDocument()
    expect(screen.queryByText('draft-editor')).not.toBeInTheDocument()
  })

  // AUT-2701: "Bearbeiten" after any refusal brings back the order picker on that customer; nothing is created again.
  it('AUT-2701: Bearbeiten after a 500 reopens the picker on the customer with the refusal and posts once', async () => {
    post = http(500, {})
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    renderList()

    fireEvent.click(await screen.findByRole('button', { name: deCommon.dataTable.loading.edit }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('invoice-picker-refused')).toHaveTextContent(deSales.invoices.list.createFailed)
    expect(within(dialog).getByRole('searchbox')).toHaveValue('Test Customer')
    await waitFor(() => expect(screen.queryByRole('button', { name: deCommon.dataTable.loading.edit })).not.toBeInTheDocument())
    expect(posts).toHaveLength(1)
  })

  it('opens the existing draft when the order already has an invoice (AUT-1595)', async () => {
    post = http(400, {
      code: 'SALES_ORDER_HAS_INVOICE',
      message: 'Order already has an invoice',
      params: { invoiceId: 'inv-existing' },
    })
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    renderList()

    expect(await screen.findByText('draft-editor', undefined, { timeout: 3000 })).toBeInTheDocument()
    expect(toast.info).toHaveBeenCalledWith(errorsDe.codes.SALES_ORDER_HAS_INVOICE)
  })

  it('shows the failure on the row when the order has an invoice the server did not name (AUT-1595)', async () => {
    post = http(400, { code: 'SALES_ORDER_HAS_INVOICE', message: 'Order already has an invoice' })
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    renderList()

    expect(await screen.findByRole('alert')).toHaveTextContent(errorsDe.codes.SALES_ORDER_HAS_INVOICE)
    expect(screen.queryByText('draft-editor')).not.toBeInTheDocument()
  })

  it('keeps the pending row visible when the first-load skeleton is already held', async () => {
    let releaseList!: (value: Response) => void
    vi.useFakeTimers()
    try {
      listGate = new Promise((done) => {
        releaseList = done
      })
      post = new Promise(() => {})
      renderList()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(INTERACTION_LOADING_TIMINGS.skeletonDelayMs)
      })
      expect(activatedSkeleton()).not.toBeNull()
      queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
      fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: deSales.invoices.list.columns.status }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })

      expect(screen.getByText('Test Customer')).toBeInTheDocument()
      expect(activatedSkeleton()).toBeNull()
      expect(posts).toHaveLength(1)
      releaseList(http(200, []))
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the first handoff when the same order is queued again before the list takes it', async () => {
    post = new Promise(() => {})
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Second Customer' })
    renderList()

    expect(await screen.findByText('Test Customer')).toBeInTheDocument()
    expect(screen.queryByText('Second Customer')).not.toBeInTheDocument()
    await waitFor(() => expect(posts).toHaveLength(1))
  })

  it('accepts a new handoff for that order once the list has taken the first', () => {
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Test Customer' })
    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Second Customer' })
    expect(takeQueuedInvoiceDraftCreate()).toEqual({ orderId: 'so-1', customerName: 'Test Customer' })

    queueInvoiceDraftCreate({ orderId: 'so-1', customerName: 'Second Customer' })
    expect(takeQueuedInvoiceDraftCreate()).toEqual({ orderId: 'so-1', customerName: 'Second Customer' })
  })
})
