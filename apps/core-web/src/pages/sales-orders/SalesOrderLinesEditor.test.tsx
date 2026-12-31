import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SalesOrderDetail from './SalesOrderDetail'
import { isSalesOrderEditable, SalesOrderLockedNotice, toItemsPayload } from './SalesOrderLinesEditor'
import * as salesOrdersApi from '@/api/sales-orders'
import deSales from '../../../../../locales/de/sales.json'
import deFinance from '../../../../../locales/de/finance.json'
import { accessForRole } from '@/access/test-access'
import { guardedNavigation } from '@/lib/navigation-guard'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
import type { SalesOrder } from '@/api/types'
import { i18n } from '@/lib/i18n'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createSalesOrderInvoiceAction } from '@/features/actions/sales-order-row-actions'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'

let role: 'ADMIN' | 'ACCOUNTING' = 'ADMIN'
vi.mock('@/api/part-supply', () => ({ usePartSupply: () => ({ data: undefined, isError: false, refetch: vi.fn() }) }))
let onOrderParts: unknown[] = []
vi.mock('@/api/part-cancellations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/part-cancellations')>()),
  useOnOrderParts: () => ({ data: onOrderParts }),
  useSendCancellationWish: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/api/counter-parts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/counter-parts')>()),
  useCounterStatus: () => ({ data: { lines: [], cancellations: [], everythingThere: false }, isLoading: false, isError: false }),
  useCounterDemand: () => ({ data: [], refetch: vi.fn() }),
}))
vi.mock('@/api/down-payments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/down-payments')>()),
  useDownPayments: () => ({ data: [], isLoading: false, error: null }),
}))
vi.mock('@/api/sales-orders')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }))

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
        <EntityActionConfirmHost />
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

  it('names the group and rule of a stored line (AUT-4354)', async () => {
    const line = { ...order.items[0], price_source: 'GROUP_RULE', price_group_code: 'WERK', price_rule_name: 'Bremsen' }
    renderDetail({ ...order, items: [line] } as SalesOrder)
    expect(await screen.findByTestId('parts-price-note')).toHaveTextContent(/WERK · Bremsen/)
  })

  it('is editable only while no invoice exists', () => {
    expect(isSalesOrderEditable({ status: 'DRAFT', invoice: null })).toBe(true)
    expect(isSalesOrderEditable({ status: 'CONFIRMED', invoice: { id: 'i', invoice_number: 'R1', status: 'ISSUED' } })).toBe(false)
    expect(isSalesOrderEditable({ status: 'INVOICED', invoice: null })).toBe(false)
    expect(isSalesOrderEditable({ status: 'DELIVERED', invoice: null })).toBe(false)
  })

  it('WHEN the order is delivered THEN the notice says that the notes stay open (AUT-4530)', async () => {
    render(<SalesOrderLockedNotice order={{ status: 'DELIVERED', invoice: null }} />)
    expect(screen.queryByText(deSales.orders.detail.lockedTitle)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.lockedAria }))
    expect(await screen.findByText(deSales.orders.detail.lockedDeliveredHint)).toBeInTheDocument()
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

  it('WHEN the quantity is emptied and the page is left THEN it asks with line and field, and "stay" focuses it', async () => {
    const update = renderDetail(order)
    const quantity = document.getElementById('line-0-quantity') as HTMLInputElement
    fireEvent.change(quantity, { target: { value: '' } })
    const proceed = vi.fn()
    guardedNavigation(proceed)

    const reason = deSales.orders.detail.leave.line
      .replace('{{line}}', '1')
      .replace('{{reason}}', deSales.orders.detail.leave.quantityMissing)
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(reason)
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.leave.stay }))

    await waitFor(() => expect(quantity).toHaveFocus())
    expect(proceed).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  const typeDiscount = (value: string) =>
    fireEvent.change(document.getElementById('line-0-discount') as HTMLInputElement, { target: { value } })

  it.each(['10%', 'abc'])(
    'WHEN the unreadable discount "%s" is typed and the page is left THEN it asks and keeps the page',
    async (value) => {
      const update = renderDetail(order)
      typeDiscount(value)
      const proceed = vi.fn()
      guardedNavigation(proceed)

      expect(await screen.findByRole('alertdialog')).toHaveTextContent(deSales.orders.create.errors.discountInvalid)
      expect(proceed).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    },
  )

  it('WHEN a discount is typed on a line without one and the page is left THEN it is saved as percent', async () => {
    const update = renderDetail(order)
    typeDiscount('10')
    const proceed = vi.fn()
    guardedNavigation(proceed)

    await waitFor(() => expect(proceed).toHaveBeenCalledTimes(1))
    expect(update).toHaveBeenCalledWith({
      id: 'so-1',
      data: {
        items: [expect.objectContaining({ id: 'l1', line_discount_type: 'PERCENTAGE', line_discount_value: 10 })],
      },
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('WHEN an untouched order is left THEN it does not ask', () => {
    renderDetail(order)
    const proceed = vi.fn()
    guardedNavigation(proceed)
    expect(proceed).toHaveBeenCalledTimes(1)
  })
})

describe('SalesOrderDetail clearing a just typed discount (AUT-3353)', () => {
  beforeEach(() => {
    role = 'ADMIN'
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  const discountInput = () =>
    screen.getByRole('textbox', { name: deSales.orders.create.discountValueAria.replace('{{index}}', '1') })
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
    await waitFor(() => expect(createInvoiceButton()).toHaveAccessibleDescription(deSales.orders.detail.next.reason.lines.invalid), wait)

    fireEvent.change(discountInput(), { target: { value: '' } })
    await waitFor(() => expect(createInvoiceButton()).toBeEnabled(), wait)
    expect(update).not.toHaveBeenCalled()
  })
})

describe('SalesOrderDetail price warnings (AUT-3378)', () => {
  beforeEach(() => {
    role = 'ADMIN'
    vi.clearAllMocks()
  })
  afterEach(cleanup)

  const cheap = { ...order.items[0], unit_price: '20', total: '20', below_cost: true }
  const gift = { ...order.items[0], id: 'l2', description: 'Zugabe', unit_price: '0', total: '0', below_cost: false }
  const withLines = (...items: unknown[]) => ({ ...order, items }) as SalesOrder
  const warnings = () => screen.queryAllByTestId('sales-order-price-warning').map((node) => node.textContent)
  const createInvoiceButton = () => document.querySelector('[data-action-id="salesOrder.createInvoice"]') as HTMLButtonElement

  it('WHEN stored lines are under the minimum or free THEN each line says so', () => {
    renderDetail(withLines(cheap, gift))
    expect(warnings()).toEqual([deSales.orders.priceWarning.belowMinimum, deSales.orders.priceWarning.zero])
  })

  it('WHEN the lines are read-only THEN they carry the warning too', () => {
    role = 'ACCOUNTING'
    renderDetail(withLines(cheap))
    expect(warnings()).toEqual([deSales.orders.priceWarning.belowMinimum])
  })

  it('WHEN typed input is not saved yet THEN no invoice is offered from the stored lines', async () => {
    const update = renderDetail(order)
    fireEvent.change(document.getElementById('line-0-discount') as HTMLInputElement, { target: { value: '70' } })
    expect(createInvoiceButton()).toBeDisabled()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 3000 })
  })

  it('WHEN Cmd+K creates the invoice before the autosave THEN it saves first and names the lines', async () => {
    asMock(salesOrdersApi.salesOrderDetailQueryOptions).mockReturnValue({
      queryKey: ['saved-order'],
      queryFn: async () => withLines(cheap),
    })
    const update = renderDetail(order)
    fireEvent.change(document.getElementById('line-0-price') as HTMLInputElement, { target: { value: '20' } })
    // What Cmd+K runs: the same action on the order as last read, which still has the old price.
    const action = createSalesOrderInvoiceAction(i18n.getFixedT(null, 'sales'))
    act(() => executeEntityAction(action, order, { navigate: vi.fn(), onCreateInvoice: vi.fn() }))

    const dialog = await screen.findByRole('alertdialog')
    expect(update).toHaveBeenCalledTimes(1)
    expect(dialog).toHaveTextContent(`Bremsscheibe: ${deSales.orders.priceWarning.belowMinimum}`)
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('WHEN the invoice is created THEN it asks once and names the lines', async () => {
    renderDetail(withLines(cheap, gift))
    fireEvent.click(createInvoiceButton())
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(`Bremsscheibe: ${deSales.orders.priceWarning.belowMinimum}`)
    expect(dialog).toHaveTextContent(`Zugabe: ${deSales.orders.priceWarning.zero}`)
    // The open question lives outside the page: close it, or the next render still shows it.
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })
})

describe('SalesOrderDetail removing a line (AUT-3384)', () => {
  beforeEach(() => {
    role = 'ADMIN'
    vi.clearAllMocks()
    onOrderParts = []
  })
  afterEach(cleanup)

  const stored = (id: string, description: string, extra: Record<string, unknown> = {}) => ({
    ...order.items[0],
    id,
    description,
    ...extra,
  })
  const three = (first: Record<string, unknown> = {}) =>
    ({
      ...order,
      status: 'CONFIRMED',
      items: [
        stored('l1', 'Bremsscheibe', {
          quantity: '3',
          unit_price: '80',
          line_discount_type: 'PERCENTAGE',
          line_discount_value: '5',
          ...first,
        }),
        stored('l2', 'Bremsbelag'),
        stored('l3', 'Wischer'),
      ],
    }) as unknown as SalesOrder

  /** Answers like the API: every sent line comes back, new ones with an id. */
  const answering = () =>
    vi.fn().mockImplementation(async ({ data }: { data: { items: { id?: string }[] } }) => ({
      id: 'so-1',
      items: data.items.map((item, index) => ({ ...item, id: item.id ?? `new-${index}` })),
    }))

  const descriptions = () =>
    Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea[id$="-description"]'), (input) => input.value)
  /** "Position entfernen" stands in "⋯" of the line; it runs once the menu has closed. */
  const removeLine = async (index: number) => {
    const menu = deSales.orders.detail.lineMenu.replace('{{label}}', `${descriptions()[index]} (Position ${index + 1})`)
    fireEvent.keyDown(screen.getByRole('button', { name: menu }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: deSales.orders.create.removeLineAction }))
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    // The focus goes back to the button in a task of its own, and the step runs with it.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
  }
  const undoOf = (call: number) => {
    const options = asMock(toast.success).mock.calls[call][1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe(deSales.orders.detail.undoRemove)
    act(() => options.action.onClick())
  }
  const wait = { timeout: 3000 }

  it('WHEN a line is removed THEN it says so without asking and "Undo" restores it before the save', async () => {
    const update = renderDetail(three(), answering())
    await removeLine(0)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(descriptions()).toEqual(['Bremsbelag', 'Wischer'])
    expect(toast.success).toHaveBeenCalledWith(deSales.orders.detail.lineRemoved, expect.anything())
    undoOf(0)

    expect(descriptions()).toEqual(['Bremsscheibe', 'Bremsbelag', 'Wischer'])
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 250))
    expect(update).not.toHaveBeenCalled()
  })

  it('WHEN "Undo" follows the autosave THEN part, quantity, price, discount and position are saved again', async () => {
    const update = renderDetail(three({ catalog_item_id: 'part-9' }), answering())
    await removeLine(0)
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), wait)

    undoOf(0)

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2), wait)
    const sent = update.mock.calls[1][0].data.items
    expect(sent.map((item: { description: string }) => item.description)).toEqual([
      'Bremsscheibe',
      'Bremsbelag',
      'Wischer',
    ])
    expect(sent[0]).toMatchObject({
      catalog_item_id: 'part-9',
      quantity: 3,
      unit_price: 80,
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 5,
    })
    // The stored line is gone, so it goes back as a new one.
    expect(sent[0]).not.toHaveProperty('id')
  })

  it('WHEN two removals are undone in the order they happened THEN the old order is back', async () => {
    renderDetail(three(), answering())
    await removeLine(0)
    await removeLine(0)
    expect(descriptions()).toEqual(['Wischer'])

    undoOf(0)
    expect(descriptions()).toEqual(['Bremsscheibe', 'Wischer'])
    undoOf(1)
    expect(descriptions()).toEqual(['Bremsscheibe', 'Bremsbelag', 'Wischer'])
  })

  it('WHEN "Undo" is pressed twice THEN the line comes back once', async () => {
    renderDetail(three(), answering())
    await removeLine(1)
    undoOf(0)
    undoOf(0)
    expect(descriptions()).toEqual(['Bremsscheibe', 'Bremsbelag', 'Wischer'])
  })

  it('WHEN a picked line is removed THEN it asks first that the parts go back to the bin', async () => {
    const update = renderDetail(three({ picked_quantity: '2' }), answering())
    await removeLine(0)

    const hint = deSales.orders.detail.removePickedHint.replace('{{quantity}}', '2')
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(hint)
    expect(hint).toContain('geht zurück ins Fach')
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(descriptions()).toHaveLength(3)
    expect(toast.success).not.toHaveBeenCalled()

    await removeLine(0)
    fireEvent.click(await screen.findByRole('button', { name: deSales.orders.detail.removePickedConfirm }))
    expect(descriptions()).toEqual(['Bremsbelag', 'Wischer'])
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), wait)
    undoOf(0)
    expect(descriptions()).toEqual(['Bremsscheibe', 'Bremsbelag', 'Wischer'])
  })

  it('WHEN a line on order is removed THEN only the existing question is asked and no "Undo" follows', async () => {
    onOrderParts = [
      {
        purchaseOrderItemId: 'poi-1',
        workshopLineItemId: null,
        salesOrderItemId: 'l1',
        partName: 'Bremsscheibe',
        sku: 'BS-1',
        vendorName: 'Lieferant',
        state: 'ORDERED',
        expectedDate: null,
        quantity: '1',
        unit: 'pcs',
      },
    ]
    renderDetail(three(), answering())
    await removeLine(0)

    fireEvent.click(await screen.findByRole('button', { name: deFinance.partCancellation.removeLine }))
    expect(descriptions()).toEqual(['Bremsbelag', 'Wischer'])
    expect(toast.success).not.toHaveBeenCalled()
  })
})
