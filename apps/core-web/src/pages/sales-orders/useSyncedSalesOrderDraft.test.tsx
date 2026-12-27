import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as salesOrdersApi from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { accessForRole } from '@/access/test-access'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
import { deSales } from '@/test/de-sales'
import { SalesOrderLinesEditor } from './SalesOrderLinesEditor'

vi.mock('@/api/sales-orders')
const noParts = () => ({ data: { data: [] }, isError: false })
vi.mock('@/api/inventory', () => ({
  useInventory: () => noParts(),
  useSalesOrderParts: () => noParts(),
  useInventoryStockAtSite: () => ({ data: [] }),
}))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-1' } }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const row = (id: string, description: string, price: number) => ({
  id,
  catalog_item_id: null,
  description,
  quantity: '1',
  unit_price: String(price),
  total: String(price),
  tax_rate: '20',
  picked_quantity: '0',
})

const orderWith = (items: ReturnType<typeof row>[], updatedAt: string) =>
  ({
    id: 'so-1',
    status: 'DRAFT',
    updatedAt,
    notes: null,
    customer: { id: 'cust-1' },
    items,
    invoice: null,
  }) as unknown as SalesOrder

const loaded = orderWith([row('l1', 'Bremsscheibe', 80)], '2026-12-01T10:00:00.000Z')
const stale = Object.assign(new Error('stale'), { status: 409, data: { code: 'SALES_ORDER_STALE' } })
const update = vi.fn()

function renderEditor(serverNow: SalesOrder) {
  vi.mocked(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update } as never)
  vi.mocked(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn() } as never)
  vi.mocked(salesOrdersApi.useReleaseSalesOrderPicks).mockReturnValue({ mutateAsync: vi.fn() } as never)
  vi.mocked(salesOrdersApi.salesOrderDetailQueryOptions).mockReturnValue({
    queryKey: ['sales-order', 'so-1'],
    queryFn: () => Promise.resolve(serverNow),
  } as never)
  const client = new QueryClient()
  const page = (order: SalesOrder) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sales-orders/so-1']}>
        <Routes>
          <Route
            path="/sales-orders/:id"
            element={
              <>
                <Link to="/sales-orders">back</Link>
                <SalesOrderLinesEditor order={order} onBlockedChange={() => undefined} />
              </>
            }
          />
          <Route path="/sales-orders" element={<p>list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(page(loaded))
  /** The live refetch delivers another version of the order. */
  return (next: SalesOrder) => view.rerender(page(next))
}

const price = (line = 0) => document.getElementById(`line-${line}-price`) as HTMLInputElement
const type = (input: HTMLInputElement, value: string) => {
  input.focus()
  fireEvent.change(input, { target: { value } })
}
const leave = () => fireEvent.click(screen.getByRole('link', { name: 'back' }))
const WAIT = { timeout: 4000 }

describe('two people in one sales order (AUT-3355)', () => {
  beforeEach(() => {
    update.mockReset()
    vi.mocked(toast.error).mockClear()
  })
  afterEach(cleanup)

  it('own new line already stored, response lost → one line', async () => {
    const stored = orderWith([row('l1', 'Bremsscheibe', 80), row('n1', 'BMW Filter', 0)], '2026-12-01T10:01:00.000Z')
    update.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(stale).mockResolvedValue(stored)
    renderEditor(stored)

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.change(screen.getByPlaceholderText(deSales.orders.create.searchPartsBySku), { target: { value: 'BMW Filter' } })
    fireEvent.click(screen.getByRole('option', { name: /BMW Filter/ }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), WAIT)
    type(price(1), '12')
    await waitFor(() => expect(update).toHaveBeenCalledTimes(3), WAIT)

    expect(update.mock.calls[2][0].data).toMatchObject({
      expectedUpdatedAt: stored.updatedAt,
      items: [{ id: 'l1' }, { id: 'n1', description: 'BMW Filter', unit_price: 12 }],
    })
    expect(screen.queryByTestId('sales-order-conflict')).not.toBeInTheDocument()
    expect(document.querySelectorAll('textarea[id$="-description"]')).toHaveLength(2)
  })

  it('WHEN the other lines are merged in THEN no save starts and the rejection is reported once (AUT-3353)', async () => {
    update.mockRejectedValue(stale)
    renderEditor(orderWith([row('l1', 'Bremsscheibe', 111), row('l2', 'BMW Filter', 12)], '2026-12-01T10:01:00.000Z'))

    type(price(), '90')
    await screen.findByTestId('sales-order-conflict', undefined, WAIT)
    await waitFor(() => expect(price(1)).toHaveValue('12,00'))
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 250))

    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('WHEN a conflict is open THEN leaving asks, "stay" keeps the entry and the focus stays on the field', async () => {
    update.mockRejectedValue(stale)
    renderEditor(orderWith([row('l1', 'Bremsscheibe', 111)], '2026-12-01T10:01:00.000Z'))

    type(price(), '90')
    await screen.findByTestId('sales-order-conflict', undefined, WAIT)
    await waitFor(() => expect(price()).toHaveFocus())
    leave()
    fireEvent.click(await screen.findByRole('button', { name: deSales.orders.detail.leave.stay }))

    expect(price()).toHaveValue('90,00')
    expect(screen.queryByText('list')).not.toBeInTheDocument()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it.each(['9', '9,,'])('WHEN the conflict arrives while "%s" is typed THEN the field keeps text and caret', async (typed) => {
    update.mockImplementation(async () => {
      throw stale
    })
    const theirs = [row('l1', 'Bremsscheibe', 111), row('l2', 'BMW Filter', 12)]
    renderEditor(orderWith(theirs, '2026-12-01T10:01:00.000Z'))
    const field = price()

    type(field, '9')
    field.setSelectionRange(1, 1)
    await waitFor(() => expect(update).toHaveBeenCalled(), WAIT)
    // Typed on while the answer and the other person's lines are on their way.
    fireEvent.change(field, { target: { value: typed } })
    await screen.findByTestId('sales-order-conflict', undefined, WAIT)
    await waitFor(() => expect(price(1)).toHaveValue('12,00'))

    expect(price()).toBe(field)
    expect(field).toHaveFocus()
    expect(field).toHaveValue(typed)
    expect([field.selectionStart, field.selectionEnd]).toEqual([typed.length, typed.length])
    fireEvent.change(field, { target: { value: '95' } })
    expect(field).toHaveValue('95')
  })

  it('WHEN leaving before a stale save was sent THEN the navigation waits for it and asks', async () => {
    update.mockRejectedValue(stale)
    renderEditor(orderWith([row('l1', 'Bremsscheibe', 111)], '2026-12-01T10:01:00.000Z'))

    type(price(), '90')
    leave()

    fireEvent.click(await screen.findByRole('button', { name: deSales.orders.detail.leave.discard }, WAIT))
    expect(await screen.findByText('list')).toBeInTheDocument()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('WHEN leaving right after an edit THEN it is saved first and the page is left without asking', async () => {
    update.mockResolvedValue(orderWith([row('l1', 'Bremsscheibe', 90)], '2026-12-01T10:01:00.000Z'))
    renderEditor(loaded)

    type(price(), '90')
    leave()

    expect(await screen.findByText('list')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('WHEN a discount is unreadable and the other person saves THEN the typed text stays and leaving asks', async () => {
    const receive = renderEditor(loaded)
    const discount = document.getElementById('line-0-discount') as HTMLInputElement

    type(discount, 'abc')
    receive(orderWith([row('l1', 'Bremsscheibe', 111)], '2026-12-01T10:01:00.000Z'))
    leave()

    expect(discount).toHaveValue('abc')
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(update).not.toHaveBeenCalled()
  })
})
