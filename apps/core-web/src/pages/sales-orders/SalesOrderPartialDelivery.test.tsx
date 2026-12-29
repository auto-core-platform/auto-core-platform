import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import SalesOrderDetail from './SalesOrderDetail'
import type { SalesOrderTotals } from './SalesOrderTotalsBar'
import { deSales } from '@/test/de-sales'
import * as salesOrdersApi from '@/api/sales-orders'
import * as inventoryApi from '@/api/inventory'
import { accessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { takeQueuedInvoiceDraftCreate } from '@/pages/sales/useInvoicePendingCreate'

const auth = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' }))
vi.mock('@/api/down-payments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/down-payments')>()),
  useDownPayments: () => ({ data: [], isLoading: false, error: null }),
}))
vi.mock('@/api/sales-orders')
// The line editor has its own tests; this spec is about the steps of the order, so only its totals stay.
vi.mock('./SalesOrderLinesEditor', () => ({
  isSalesOrderEditable: () => true,
  SalesOrderLinesEditor: ({ renderTotals }: { renderTotals: (totals: SalesOrderTotals) => ReactNode }) =>
    renderTotals({ summary: { net: 36, gross: 43.2, buckets: [{ rate: 20, tax: 7.2 }], complete: true } as SalesOrderTotals['summary'], subtotal: 36, discount: 0 }),
  SalesOrderLockedNotice: () => null,
}))
vi.mock('@/api/inventory')
vi.mock('@/api/counter-parts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/counter-parts')>()),
  useCounterStatus: () => ({ data: { lines: [], cancellations: [], everythingThere: false }, isLoading: false, isError: false }),
  useCounterDemand: () => ({ data: [], refetch: vi.fn() }),
}))
vi.mock('@/api/part-supply', () => ({ usePartSupply: () => ({ data: { lines: [] }, isError: false, refetch: vi.fn() }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))

const line = (id: string, part: string, sku: string) => ({
  id,
  catalog_item_id: part,
  catalog_item: { sku },
  description: sku,
  quantity: '1',
  unit_price: '18.00',
  total: '18.00',
  tax_rate: 20,
  picked_quantity: '0',
})

const order = {
  id: 'so-1',
  order_number: 'SO-2026-0001',
  status: 'CONFIRMED',
  site_id: 'site-1',
  createdAt: '2026-09-21T00:00:00.000Z',
  notes: null,
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', block_level: 'NONE' },
  items: [line('a', 'filter', 'OF-1025-VAL'), line('b', 'pads', 'BP-1008-MAN')],
  invoice: null as null | { id: string; status: string },
}

function mockOrder(overrides: Record<string, unknown> = {}) {
  vi.mocked(salesOrdersApi.useSalesOrder).mockReturnValue({
    data: { ...order, ...overrides },
    isLoading: false,
  } as ReturnType<typeof salesOrdersApi.useSalesOrder>)
}

function mockStock(filter: number, pads: number) {
  vi.mocked(inventoryApi.useInventoryStockAtSite).mockReturnValue({
    data: [
      { catalog_item_id: 'filter', quantity_available: filter },
      { catalog_item_id: 'pads', quantity_available: pads },
    ],
  } as ReturnType<typeof inventoryApi.useInventoryStockAtSite>)
}

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales-orders/so-1']}>
        <Routes>
          <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          <Route path="*" element={<p>invoice list</p>} />
        </Routes>
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )

const button = () => screen.queryByRole('button', { name: deSales.orders.detail.partial.action })

describe('Partial delivery on the sales order (AUT-3373)', () => {
  beforeEach(() => {
    auth.role = 'ADMIN'
    takeQueuedInvoiceDraftCreate()
    vi.mocked(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    mockOrder()
    mockStock(5, 0)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN one part is missing THEN the confirmed action hands a partial invoice to the invoice list', async () => {
    renderPage()
    fireEvent.click(button()!)
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(deSales.orders.detail.partial.confirm)
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.orders.detail.createInvoice }))

    await waitFor(() => expect(screen.getByText('invoice list')).toBeInTheDocument())
    expect(takeQueuedInvoiceDraftCreate()).toMatchObject({ orderId: 'so-1', partial: true })
  })

  it.each([
    ['nothing is in stock', () => mockStock(0, 0)],
    ['everything is in stock', () => mockStock(5, 5)],
    ['an invoice already exists', () => mockOrder({ invoice: { id: 'inv-1', status: 'DRAFT' } })],
    ['the role may not invoice', () => void (auth.role = 'ACCOUNTING')],
  ])('WHEN %s THEN the action is not offered', (_name, arrange) => {
    arrange()
    renderPage()
    expect(button()).not.toBeInTheDocument()
  })

  it('WHEN the order has a follow-up order THEN it links to it', () => {
    mockOrder({ follow_ups: [{ id: 'so-2', order_number: 'SO-2026-0002' }] })
    renderPage()
    expect(screen.getByRole('link', { name: 'Folgeauftrag SO-2026-0002' })).toHaveAttribute('href', '/sales-orders/so-2')
  })

  it('WHEN the order is a follow-up THEN it links back to the original', () => {
    mockOrder({ follow_up_of: { id: 'so-0', order_number: 'SO-2026-0000' } })
    renderPage()
    expect(screen.getByRole('link', { name: 'Rest aus SO-2026-0000' })).toHaveAttribute('href', '/sales-orders/so-0')
  })
})
