import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SalesOrderDetail from './SalesOrderDetail'
import { isSalesOrderEditable, toItemsPayload } from './SalesOrderLinesEditor'
import { deSales } from '@/test/de-sales'
import * as salesOrdersApi from '@/api/sales-orders'
import { accessForRole } from '@/access/test-access'
import type { SalesOrder } from '@/api/types'

let role: 'ADMIN' | 'ACCOUNTING' = 'ADMIN'
vi.mock('@/api/sales-orders')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

const order = {
  id: 'so-1',
  order_number: 'SO-2026-0001',
  status: 'DRAFT',
  createdAt: '2026-09-21T00:00:00.000Z',
  notes: null,
  customer: {
    id: 'cust-1',
    type: 'PRIVATE',
    first_name: 'Test',
    last_name: 'Customer',
    email: 'a@b.c',
    phone: null,
    address_street: 'Main',
    address_zip: '1010',
    address_city: 'Wien',
    address_country: 'AT',
  },
  items: [
    {
      id: 'l1',
      catalog_item_id: null,
      description: 'Bremsscheibe',
      quantity: '1',
      unit_price: '80',
      total: '80',
      tax_rate: '20',
      picked_quantity: '0',
    },
  ],
  total_amount: '80',
  invoice: null,
} as unknown as SalesOrder

function renderDetail(data: SalesOrder, update = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'l1' }] })) {
  asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data, isLoading: false })
  asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update, isPending: false })
  asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(salesOrdersApi.useReleaseSalesOrderPicks).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  asMock(salesOrdersApi.useDeleteSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales-orders/so-1']}>
        <Routes>
          <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return update
}

describe('SalesOrderDetail line editor (AUT-1620)', () => {
  beforeEach(() => {
    role = 'ADMIN'
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  it('is editable only while no invoice exists', () => {
    expect(isSalesOrderEditable({ status: 'DRAFT', invoice: null })).toBe(true)
    expect(isSalesOrderEditable({ status: 'CONFIRMED', invoice: { id: 'i', invoice_number: 'R1' } })).toBe(false)
    expect(isSalesOrderEditable({ status: 'INVOICED', invoice: null })).toBe(false)
  })

  it('saves lines only, with ids, so customer and notes are never overwritten', () => {
    expect(
      toItemsPayload({
        customer_id: 'cust-1',
        notes: 'stale',
        items: [{ order_item_id: 'l1', description: 'Öl', quantity: 3, unit_price: 9.5 }],
      }),
    ).toEqual({ items: [{ id: 'l1', description: 'Öl', quantity: 3, unit_price: 9.5 }] })
  })

  it('WHEN a draft without invoice is opened THEN the lines are inputs and a change autosaves lines only', async () => {
    const update = renderDetail(order)
    const qty = screen.getAllByRole('spinbutton')[0]
    expect(qty).toHaveValue(1)
    fireEvent.change(qty, { target: { value: '4' } })
    await waitFor(() => expect(update).toHaveBeenCalled(), { timeout: 3000 })
    const call = update.mock.calls[0][0]
    expect(call.id).toBe('so-1')
    expect(call.data).toEqual({ items: [expect.objectContaining({ id: 'l1', quantity: 4, unit_price: 80 })] })
  })

  it('WHEN an invoice exists THEN the lines are read-only and the reason is offered', () => {
    const update = renderDetail({ ...order, status: 'CONFIRMED', invoice: { id: 'inv-1', invoice_number: 'R1' } } as SalesOrder)
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
    expect(screen.getByTestId('sales-order-locked-notice')).toHaveTextContent(deSales.orders.detail.lockedTitle)
    expect(screen.getByRole('button', { name: deSales.orders.detail.lockedAria })).toBeInTheDocument()
    expect(update).not.toHaveBeenCalled()
  })

  it('WHEN the member may not update orders THEN the lines stay read-only', () => {
    role = 'ACCOUNTING'
    renderDetail(order)
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
    expect(screen.getByText('Bremsscheibe')).toBeInTheDocument()
  })

  it('WHEN the order has no lines THEN the empty state is shown', async () => {
    renderDetail({ ...order, items: [] } as SalesOrder)
    expect(screen.getByText(deSales.orders.create.noItemsAddItem)).toBeInTheDocument()
    await act(async () => {})
  })
})
