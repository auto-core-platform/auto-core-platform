import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SalesOrderDetail from './SalesOrderDetail'
import { isSalesOrderEditable, toItemsPayload } from './SalesOrderLinesEditor'
import * as salesOrdersApi from '@/api/sales-orders'
import deSales from '../../../../../locales/de/sales.json'
import { accessForRole } from '@/access/test-access'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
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
    expect(isSalesOrderEditable({ status: 'CONFIRMED', invoice: { id: 'i', invoice_number: 'R1', status: 'ISSUED' } })).toBe(false)
    expect(isSalesOrderEditable({ status: 'INVOICED', invoice: null })).toBe(false)
  })

  it('saves lines only, with ids, so customer and notes are never overwritten', () => {
    expect(
      toItemsPayload({
        customer_id: 'cust-1',
        vehicle_id: '',
        notes: 'stale',
        items: [{ order_item_id: 'l1', description: 'Öl', quantity: 3, unit_price: 9.5 }],
      }),
    ).toEqual({ items: [{ id: 'l1', description: 'Öl', quantity: 3, unit_price: 9.5 }] })
  })

  it('WHEN the member may not update orders THEN the lines stay read-only', () => {
    role = 'ACCOUNTING'
    renderDetail(order)
    expect(document.getElementById('line-0-quantity')).toBeNull()
    expect(screen.getByText('Bremsscheibe')).toBeInTheDocument()
  })
})

describe('SalesOrderDetail clearing a just typed discount (AUT-3353)', () => {
  beforeEach(() => {
    role = 'ADMIN'
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  const discountInput = () =>
    screen.getByRole('spinbutton', { name: deSales.orders.create.discountValueAria.replace('{{index}}', '1') })
  const createInvoiceButton = () => document.querySelector('[data-action-id="salesOrder.createInvoice"]')
  const wait = { timeout: 3000 }

  it('saves the cleared field without discount fields in the same session', async () => {
    const update = renderDetail(order)

    fireEvent.change(discountInput(), { target: { value: '10' } })
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), wait)
    // Let the save that the first response schedules run out, so only the clearing itself can send the second one.
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 250))

    fireEvent.change(discountInput(), { target: { value: '' } })
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2), wait)
    const [line] = update.mock.calls[1][0].data.items
    expect(line).not.toHaveProperty('line_discount_type')
    expect(line).not.toHaveProperty('line_discount_value')
  })

  it('allows the invoice again after an invalid value was cleared', async () => {
    const update = renderDetail(order)

    fireEvent.change(discountInput(), { target: { value: '150' } })
    await waitFor(() => expect(createInvoiceButton()).toBeDisabled(), wait)

    fireEvent.change(discountInput(), { target: { value: '' } })
    await waitFor(() => expect(createInvoiceButton()).toBeEnabled(), wait)
    expect(update).not.toHaveBeenCalled()
  })
})
