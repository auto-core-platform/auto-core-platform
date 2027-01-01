import { act, render, renderHook, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SalesOrderDetail from './SalesOrderDetail'
import { deSales } from '@/test/de-sales'
import { RecordPage } from '@/components/page/RecordPage'
import * as salesOrdersApi from '@/api/sales-orders'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { takeQueuedInvoiceDraftCreate } from '@/pages/sales/useInvoicePendingCreate'
import type { SalesOrder } from '@/api/types'
import { useSalesOrderActions } from './useSalesOrderActions'

const mockNavigate = vi.fn()

const partSupply = vi.hoisted(() => ({ lines: [] as unknown[] }))
vi.mock('@/api/part-supply', () => ({ usePartSupply: () => ({ data: { lines: partSupply.lines }, isError: false, refetch: vi.fn() }) }))
const stock = vi.hoisted(() => ({ rows: undefined as unknown }))
vi.mock('@/api/inventory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/inventory')>()),
  useInventoryStockAtSite: () => ({ data: stock.rows, isLoading: false, isError: false }),
}))
const counter = vi.hoisted(() => ({ status: { lines: [], cancellations: [], everythingThere: false } as unknown, demand: vi.fn() }))
vi.mock('@/api/counter-parts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/counter-parts')>()),
  useCounterStatus: () => ({ data: counter.status, isLoading: false, isError: false }),
  useCounterDemand: () => ({ data: [], refetch: counter.demand }),
}))
vi.mock('@/api/down-payments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/down-payments')>()),
  useDownPayments: () => ({ data: [], isLoading: false, error: null }),
}))
// Counts how often the frame of the page is drawn.
vi.mock('@/components/page/RecordPage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/page/RecordPage')>()
  return { ...actual, RecordPage: vi.fn(actual.RecordPage) }
})
vi.mock('@/api/sales-orders')
const auth = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING', mayInvoice: true }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => {
    const access = accessForRole(auth.role)
    if (auth.mayInvoice) return access
    return { ...access, permissions: new Set([...access.permissions].filter((id) => id !== 'sales.order.invoice')) }
  },
}))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const baseOrder = {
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
    email: 'test@example.com',
    phone: null,
    address_street: 'Main',
    address_zip: '1010',
    address_city: 'Wien',
    address_country: 'AT',
  },
  // The detail page edits the lines until the invoice exists, so the order needs a complete line.
  items: [
    {
      id: 'line-1',
      description: 'Ölfilter',
      quantity: '1',
      unit_price: '18.00',
      total: '18.00',
      tax_rate: 20,
      picked_quantity: '0',
    },
  ],
  invoice: null,
}

/** One of two filters came back (AUT-4534). */
const partlyReturned = {
  id: 'd-1',
  sales_order_id: 'so-1',
  delivery_number: 'LS-2026-000001',
  delivery_date: '2026-11-02',
  picked_up_by: 'Max Muster',
  lines: [
    {
      id: 'dl-1',
      sales_order_item_id: 'line-1',
      description: 'Ölfilter',
      part_number: 'OF-1025',
      unit: 'pcs',
      quantity: '2.000',
      returned_quantity: '1.000',
      open_quantity: '1.000',
      open_net: '72.00',
      books_stock: true,
    },
  ],
  returns: [{ id: 'r-1', delivery_line_id: 'dl-1', quantity: '1.000', return_date: '2026-11-04', reason: 'Falsches Teil' }],
  open_net: '72.00',
  open_gross: '86.40',
  return_offered: true,
}

/** Opens "⋯" of the page header and returns one of its entries. */
function menuItem(name: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: deSales.orders.detail.moreActions }), { key: 'Enter' })
  return screen.queryByRole('menuitem', { name })
}

/** Opens "⋯" of a line and returns "Position zurücksetzen". */
function lineReset(position: number) {
  const name = new RegExp(`Position ${position}\\): weitere Aktionen$`)
  fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })
  return screen.queryByRole('menuitem', { name: deSales.orders.detail.releaseLinePicks })
}

const lineState = (id: string) => screen.getByTestId(`sales-order-line-state-${id}`)

describe('SalesOrderDetail create invoice', () => {
  afterEach(() => {
    cleanup()
    auth.mayInvoice = true
  })

  beforeEach(() => {
    takeQueuedInvoiceDraftCreate()
    vi.clearAllMocks()
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: baseOrder,
      isLoading: false,
    })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  it('explains that create invoice confirms a draft sales order', async () => {
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })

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

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.createInvoice }))

    expect(screen.getByText(deSales.orders.detail.createInvoiceDraftConfirm)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))
  })

  it('makes the next status the filled button without the right to invoice', () => {
    auth.mayInvoice = false
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('button', { name: deSales.orders.detail.advance.confirm })).toHaveClass('bg-primary')
    expect(screen.queryByRole('button', { name: deSales.orders.detail.createInvoice })).not.toBeInTheDocument()
  })

  it('WHEN the order is delivered THEN its note shows, the notes stay open and no step is left (AUT-4530)', () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: {
        ...baseOrder,
        status: 'DELIVERED',
        delivery: partlyReturned,
      },
      isLoading: false,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const card = screen.getByTestId('sales-order-delivery')
    for (const text of ['LS-2026-000001', '02.11.2026', 'Max Muster']) expect(card).toHaveTextContent(text)
    expect(screen.getByText(deSales.orders.detail.next.reason.delivered)).toBeInTheDocument()
    expect(screen.getByText(deSales.orders.detail.notesEmpty).closest('button')).not.toBeNull()
    for (const name of [deSales.orders.detail.createInvoice, deSales.orders.detail.handOver.action, deSales.orders.detail.checkout.action, deSales.downPayments.request]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it.each([
    ['partly returned', 'DELIVERED', partlyReturned, true],
    [
      'fully returned',
      'CANCELLED',
      {
        ...partlyReturned,
        lines: [{ ...partlyReturned.lines[0], returned_quantity: '2.000', open_quantity: '0.000', open_net: '0.00' }],
        returns: [{ ...partlyReturned.returns[0], id: 'r-2', return_date: '2026-11-05', reason: null }, ...partlyReturned.returns],
        open_net: '0.00',
        open_gross: '0.00',
        return_offered: false,
      },
      false,
    ],
  ])('WHEN a delivery is %s THEN its card lists the returns, and only an open one offers another (AUT-4534)', (_name, status, delivery, offered) => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...baseOrder, status, delivery }, isLoading: false })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const card = within(screen.getByTestId('sales-order-delivery'))
    const returns = card.getByRole('list', { name: deSales.orders.detail.deliveryCard.returns })
    expect(within(returns).getAllByRole('listitem')).toHaveLength(delivery.returns.length)
    expect(returns).toHaveTextContent('04.11.2026 · 1 Stk. · OF-1025 · Ölfilter')
    expect(returns).toHaveTextContent('Falsches Teil')
    expect(card.queryAllByText(/^Offen (netto|brutto) .*(72,00|86,40)/)).toHaveLength(offered ? 2 : 0)
    expect(card.queryAllByRole('button', { name: deSales.orders.detail.deliveryReturn.action })).toHaveLength(offered ? 1 : 0)
  })

  it('WHEN a collective invoice bills the delivery THEN the card links it and nothing is shown as still to pay (AUT-4537)', () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: {
        ...baseOrder,
        status: 'INVOICED',
        delivery: { ...partlyReturned, return_offered: false, invoice: { id: 'inv-9', invoice_number: 'RE-2026-0042' } },
      },
      isLoading: false,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const link = within(screen.getByTestId('sales-order-delivery')).getByRole('link', { name: 'Sammelrechnung RE-2026-0042' })
    expect(link).toHaveAttribute('href', '/sales/invoices/inv-9')
    expect(screen.queryByTestId('order-total-due')).toBeNull()
    expect(screen.queryByText(deSales.orders.detail.next.recordPayment)).toBeNull()
  })

  it.each([
    ['open order', { status: 'CONFIRMED', invoice: null }],
    ['locked order', { status: 'INVOICED', invoice: { id: 'inv-1', status: 'FINALIZED' } }],
  ])('WHEN an %s has a loaner fee THEN the total is the invoice total (AUT-4724)', (_name, state) => {
    const loanerLine = {
      ...baseOrder.items[0],
      description: 'Leihwagen',
      quantity: '3',
      unit_price: '29.17',
      total: '87.51',
      gross_unit_price: '35.00',
    }
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: { ...baseOrder, ...state, items: [loanerLine] },
      isLoading: false,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByTestId('order-total-gross')).toHaveTextContent('105,00')
  })

  it.each([
    ['a named customer', false],
    ['the walk-in customer', true],
  ])('offers exactly one way to change %s (AUT-3376)', (_name, walkIn) => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: { ...baseOrder, customer: { ...baseOrder.customer, is_walk_in: walkIn } },
      isLoading: false,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(Boolean(screen.queryByRole('button', { name: deSales.orders.detail.partiesChange }))).toBe(!walkIn)
    expect(Boolean(screen.queryByRole('button', { name: deSales.orders.walkIn.companyInvoice }))).toBe(walkIn)
  })

  it('disables create invoice with a reason for an order without items (AUT-1630)', () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: { ...baseOrder, items: [] },
      isLoading: false,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const button = screen.getByRole('button', { name: deSales.orders.detail.createInvoice })
    expect(button).toBeDisabled()
    expect(screen.getByText(deSales.orders.detail.next.reason.noItems)).toBeVisible()
  })

  it('hands the draft to the invoice list without posting from the order page', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.createInvoice }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(
      within(dialog).getByRole('button', { name: deSales.orders.detail.createInvoice }),
    )

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices', { replace: true })
    })
    expect(takeQueuedInvoiceDraftCreate()).toEqual({
      orderId: 'so-1',
      customerName: 'Test Customer',
    })
  })

  it('disables create invoice once the handoff has started', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.createInvoice }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.orders.detail.createInvoice }))

    // The editor saves pending lines first, so the hand-off follows asynchronously.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: deSales.orders.detail.createInvoice })).toBeDisabled(),
    )
    expect(takeQueuedInvoiceDraftCreate()).toEqual({
      orderId: 'so-1',
      customerName: 'Test Customer',
    })
  })

  it('navigates once when create invoice is requested again before the button can disable', () => {
    const { result } = renderHook(() => useSalesOrderActions(), {
      wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
    })
    const order = baseOrder as unknown as SalesOrder
    act(() => {
      result.current.createInvoice(order)
      result.current.createInvoice(order)
    })

    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices', { replace: true })
    expect(takeQueuedInvoiceDraftCreate()).toEqual({
      orderId: 'so-1',
      customerName: 'Test Customer',
    })
  })
})

function renderDetail() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales-orders/so-1']}>
        <Routes>
          <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('SalesOrderDetail states (AUT-659)', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  // Regression: the loading state was a bare text block instead of a skeleton.
  it('WHEN the sales order is loading THEN a Skeleton is shown instead of the loading text', async () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: undefined, isLoading: true })
    const { container } = renderDetail()

    expect(await screen.findByRole('status')).toHaveTextContent(deSales.orders.detail.loading)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  // Regression: the missing order was a bare text block, not the shared Empty.
  it('WHEN the sales order does not exist THEN the shared Empty is shown with the German text', async () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: undefined, isLoading: false })
    const { container } = renderDetail()

    await waitFor(() => expect(container.querySelector('[data-slot="empty"]')).not.toBeNull())
    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(deSales.orders.detail.notFound)
  })
})

describe('SalesOrderDetail delete header', () => {
  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: baseOrder,
      isLoading: false,
    })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    const mutateAsync = vi.fn().mockResolvedValue('so-1')
    asMock(salesOrdersApi.useDeleteSalesOrder).mockReturnValue({
      mutateAsync,
      isPending: false,
    })
  })

  it('confirms delete from the header and returns to the list', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route
              path="/sales-orders/:id"
              element={
                <>
                  <SalesOrderDetail />
                  <EntityActionConfirmHost />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(menuItem(deSales.shared.delete)!)
    const alert = await screen.findByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: deSales.shared.delete }))

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/sales-orders')
    })
  })
})

describe('SalesOrderDetail header navigation', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: baseOrder,
      isLoading: false,
    })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  it('names the icon-only back link so it points to the sales order list', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('link', { name: deSales.orders.detail.backAria })).toHaveAttribute(
      'href',
      '/sales-orders',
    )
  })
})

describe('SalesOrderDetail picked quantity and reset picking', () => {
  const pickedOrder = {
    ...baseOrder,
    status: 'CONFIRMED',
    items: [
      {
        id: 'line-1',
        description: 'Brake pad',
        quantity: '3',
        picked_quantity: '2',
        unit_price: '10.00',
        total: '30.00',
        tax_rate: 20,
        catalog_item: { sku: 'BP-1' },
      },
      {
        id: 'line-2',
        description: 'Wiper',
        quantity: '1',
        picked_quantity: '0',
        unit_price: '5.00',
        total: '5.00',
        tax_rate: 20,
        catalog_item: { sku: 'WP-1' },
      },
    ],
  }
  const mutateAsync = vi.fn()

  beforeEach(() => {
    takeQueuedInvoiceDraftCreate()
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue('so-1')
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: pickedOrder, isLoading: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useReleaseSalesOrderPicks).mockReturnValue({ mutateAsync, isPending: false })
  })

  afterEach(() => {
    cleanup()
  })

  function renderWithConfirm() {
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
          <EntityActionConfirmHost />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('AUT-4778: WHEN a price is typed THEN the bar shows the new total and the page around the lines is not drawn again', () => {
    renderWithConfirm()
    const price = document.querySelector<HTMLInputElement>('input[id$="price"]')!
    const net = () => screen.getByTestId('document-totals').textContent
    fireEvent.change(price, { target: { value: '1' } })
    const before = net()
    const drawn = vi.mocked(RecordPage).mock.calls.length
    fireEvent.change(price, { target: { value: '12' } })
    expect(net()).not.toBe(before)
    expect(vi.mocked(RecordPage)).toHaveBeenCalledTimes(drawn)
  })

  it('says per line how much is set aside', () => {
    renderWithConfirm()

    expect(screen.getByRole('columnheader', { name: deSales.orders.detail.columns.state })).toBeInTheDocument()
    expect(lineState('line-1')).toHaveTextContent('2 von 3 bereit')
    expect(lineState('line-2')).toHaveTextContent(deSales.orders.detail.lineState.waiting)
  })

  it('says that a complete line is ready, and shows a dash for free text', () => {
    const [brake, wiper] = pickedOrder.items
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: {
        ...pickedOrder,
        items: [{ ...brake, picked_quantity: '3' }, { ...wiper, catalog_item: null, description: 'Kleinmaterial' }],
      },
      isLoading: false,
    })
    renderWithConfirm()

    expect(lineState('line-1').textContent).toBe(deSales.orders.detail.lineState.ready)
    expect(lineState('line-1').querySelector('svg')).not.toBeNull()
    expect(lineState('line-2').textContent).toBe('–')
  })

  it('WHEN the order is locked by an invoice THEN discount and unit show like in the open order (AUT-4718)', async () => {
    const [brake, wiper] = pickedOrder.items
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: {
        ...pickedOrder,
        status: 'INVOICED',
        invoice: { id: 'inv-1', invoice_number: 'RE-1', status: 'FINALIZED' },
        items: [
          { ...brake, catalog_item: { sku: 'BP-1', unit: 'l' }, line_discount_type: 'FLAT_AMOUNT', line_discount_value: '10' },
          { ...wiper, catalog_item: null },
        ],
      },
      isLoading: false,
    })
    renderWithConfirm()

    expect(screen.getByTestId('sales-order-discount-line-1')).toHaveTextContent('−10,00 €')
    expect(screen.getByTestId('sales-order-discount-line-2')).toHaveTextContent('–')
    expect(await screen.findByText('l')).toBeInTheDocument()
    expect(screen.queryByText('Stk.')).not.toBeInTheDocument()
    // Nothing is left to set aside once the invoice is out.
    expect(screen.queryByRole('columnheader', { name: deSales.orders.detail.columns.state })).not.toBeInTheDocument()
  })

  it('resets the picking of the whole order after confirmation', async () => {
    renderWithConfirm()

    fireEvent.click(menuItem(deSales.orders.detail.releasePicks)!)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.orders.detail.releasePicks }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'so-1', itemId: undefined })
    })
  })

  it('resets one line and offers the reset only for picked lines', async () => {
    renderWithConfirm()

    expect(lineReset(2)).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    fireEvent.click(lineReset(1)!)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.orders.detail.releasePicks }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'so-1', itemId: 'line-1' })
    })
  })

  it('offers no reset when nothing is picked', () => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({
      data: { ...pickedOrder, items: pickedOrder.items.map((item) => ({ ...item, picked_quantity: '0' })) },
      isLoading: false,
    })
    renderWithConfirm()

    // The main action stands in the bar and cancelling at the status, so the header has no "⋯" at all.
    expect(screen.queryByRole('button', { name: deSales.orders.detail.moreActions })).not.toBeInTheDocument()
    expect(lineReset(1)).not.toBeInTheDocument()
  })
})

describe('SalesOrderDetail "Bereitgelegt" without a scanner (AUT-3372)', () => {
  const line = (id: string, picked: string) => ({
    id,
    catalog_item_id: `cat-${id}`,
    description: id,
    quantity: '3',
    picked_quantity: picked,
    unit_price: '10.00',
    total: '30.00',
    tax_rate: 20,
    catalog_item: { sku: id },
  })
  const order = { ...baseOrder, status: 'CONFIRMED', items: [line('line-1', '1'), line('line-2', '3')] }
  const pick = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    pick.mockResolvedValue('so-1')
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.usePickSalesOrder).mockReturnValue({ mutateAsync: pick, isPending: false })
  })

  afterEach(() => {
    cleanup()
    auth.role = 'ADMIN'
  })

  const show = (overrides: Record<string, unknown> = {}) => {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...order, ...overrides }, isLoading: false })
    renderDetail()
  }
  const draftInvoice = { invoice: { id: 'inv-1', status: 'DRAFT' } }
  const lineButtons = () => screen.queryAllByRole('button', { name: deSales.orders.detail.pickLine })
  const allButton = () => screen.queryByRole('button', { name: deSales.orders.detail.pickAll })

  it.each([
    ['in the line editor', {}],
    ['with an invoice draft', draftInvoice],
  ])('picks one line or all of them %s', async (_name, overrides) => {
    show(overrides)

    expect(lineButtons()).toHaveLength(1)
    fireEvent.click(lineButtons()[0])
    await waitFor(() => expect(pick).toHaveBeenCalledWith({ orderId: 'so-1', itemId: 'line-1' }))
    fireEvent.click(allButton()!)
    await waitFor(() => expect(pick).toHaveBeenCalledWith({ orderId: 'so-1', itemId: undefined }))
    expect(toast.success).toHaveBeenCalledWith(deSales.orders.detail.picksSaved)
  })

  it('shows the refusal of the server', async () => {
    const data = { code: 'SALES_PICK_INSUFFICIENT_AVAILABLE' }
    pick.mockRejectedValue(Object.assign(new Error('refused'), { status: 422, data }))
    show()

    fireEvent.click(allButton()!)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nicht genug freier Bestand zum Kommissionieren.'))
  })

  it('offers nothing when every line is picked or has no article', () => {
    show({ items: [line('line-2', '3'), { ...line('line-3', '0'), catalog_item_id: null }] })

    expect(lineButtons()).toHaveLength(0)
    expect(allButton()).not.toBeInTheDocument()
  })

  it('offers no picking on a quote (AUT-3370)', () => {
    show({ status: 'QUOTE' })

    expect(lineButtons()).toHaveLength(0)
    expect(allButton()).not.toBeInTheDocument()
  })

  it('offers no picking to accounting', () => {
    auth.role = 'ACCOUNTING'
    show()

    expect(lineState('line-1')).toHaveTextContent('1 von 3 bereit')
    expect(lineButtons()).toHaveLength(0)
    expect(allButton()).not.toBeInTheDocument()
  })

  it.each([
    ['an invoiced order', { status: 'INVOICED', invoice: { id: 'inv-1', status: 'FINALIZED' } }],
    ['an issued invoice', { invoice: { id: 'inv-1', status: 'ISSUED' } }],
    ['a quote', { status: 'QUOTE' }],
    ['a cancelled order', { status: 'CANCELLED' }],
  ])('drops the state column on %s', (_name, overrides) => {
    show({ ...overrides, items: [line('line-1', '0')] })

    expect(screen.queryByRole('columnheader', { name: deSales.orders.detail.columns.state })).not.toBeInTheDocument()
    expect(screen.queryByTestId('sales-order-line-state-line-1')).not.toBeInTheDocument()
    expect(allButton()).not.toBeInTheDocument()
  })
})

describe('SalesOrderDetail part supply (AUT-3297)', () => {
  afterEach(() => {
    cleanup()
    auth.role = 'ADMIN'
    partSupply.lines = []
    counter.status = { lines: [], cancellations: [], everythingThere: false }
  })

  it.each([
    ['ADMIN', 'the line editor'],
    ['ACCOUNTING', 'the read-only lines'],
  ] as const)('WHEN a part is on order THEN %s sees it in %s', (role, _lines) => {
    auth.role = role
    counter.status = {
      lines: [{ salesOrderItemId: 'line-1', description: 'Ölfilter', state: 'ORDERED', quantity: '1', readyQuantity: '0', missingQuantity: '1', onOrderQuantity: '1', preparedOrderId: null, storagePlace: null }],
      cancellations: [],
      everythingThere: false,
    }
    partSupply.lines = [{ lineId: 'line-1', transfers: [], orders: [{ purchaseOrderId: 'po-1', orderNumber: 'PO-2026-0007', vendorName: 'Hella', expectedDate: null, overdue: false }] }]
    const items = [{ ...baseOrder.items[0], catalog_item_id: 'part-1', catalog_item: { sku: 'OF-1' } }]
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...baseOrder, items }, isLoading: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })

    renderDetail()

    expect(lineState('line-1')).toHaveTextContent(deSales.orders.detail.lineState.ordered)
    // Supplier, order number and day stand once, beside the lines.
    const card = within(screen.getByTestId('sales-order-counter-parts'))
    expect(card.getByTestId('line-supply')).toHaveTextContent('Bestellt bei Hella·PO-2026-0007·kein Termin')
    expect(screen.getAllByTestId('line-supply')).toHaveLength(1)
  })
})

describe('SalesOrderDetail confirm and order (AUT-4741)', () => {
  afterEach(() => {
    cleanup()
    stock.rows = undefined
  })

  it('WHEN a part is missing THEN one click confirms, locks the button and says when no supplier order could be prepared', async () => {
    let confirmed = (_id: string) => {}
    const mutateAsync = vi.fn(() => new Promise<string>((resolve) => (confirmed = resolve)))
    asMock(salesOrdersApi.useAdvanceSalesOrderStatus).mockReturnValue({ mutateAsync, isPending: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    stock.rows = [{ catalog_item_id: 'part-1', quantity_available: 0, sales_holds: [] }]
    counter.demand.mockResolvedValue({ data: [], isError: false })
    const items = [{ ...baseOrder.items[0], catalog_item_id: 'part-1', catalog_item: { sku: 'OF-1' } }]
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...baseOrder, items }, isLoading: false })
    renderDetail()

    // The name of the status button carries the status.
    expect(screen.getByRole('button', { name: 'Status: Entwurf, ändern' })).toBeInTheDocument()
    const button = () => screen.getByRole('button', { name: deSales.counterParts.confirmAndOrder })
    await act(async () => void fireEvent.click(button()))
    expect(mutateAsync).toHaveBeenCalledWith({ orderId: 'so-1', status: 'CONFIRMED' })
    expect(button()).toBeDisabled()
    expect(counter.demand).not.toHaveBeenCalled()

    await act(async () => confirmed('so-1'))
    expect(toast.error).toHaveBeenCalledWith(deSales.counterParts.notPrepared)
    expect(button()).toBeEnabled()
  })
})

describe('SalesOrderDetail live refresh (AUT-4719)', () => {
  afterEach(cleanup)

  it.each([
    ['an invoice', { invoice: { id: 'inv-1', invoice_number: null, draft_number: 'RE-D-1', status: 'DRAFT' } }],
    ['its first follow-up order', { follow_ups: [{ id: 'so-2', order_number: 'SO-2026-0002' }] }],
  ])('WHEN the order gets %s while a note is typed THEN the text stays', (_name, change) => {
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...baseOrder, notes: 'Alt' }, isLoading: false })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const page = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const { rerender } = render(page())
    fireEvent.click(screen.getByRole('button', { name: 'Alt' }))
    const field = screen.getByRole('textbox', { name: deSales.orders.detail.notesAria })
    fireEvent.change(field, { target: { value: 'Halb getippt' } })

    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...baseOrder, notes: 'Alt', ...change }, isLoading: false })
    rerender(page())

    expect(screen.getByRole('textbox', { name: deSales.orders.detail.notesAria })).toBe(field)
    expect(field).toHaveValue('Halb getippt')
  })
})

describe("SalesOrderDetail customer's order number (AUT-4910)", () => {
  const T = deSales.orders.customerNumber
  const mutateAsync = vi.fn()

  afterEach(cleanup)

  beforeEach(() => {
    vi.clearAllMocks()
    auth.role = 'ADMIN'
    mutateAsync.mockResolvedValue(baseOrder)
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync, isPending: false })
    asMock(salesOrdersApi.useCreateInvoiceFromOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  function show(state: object) {
    asMock(salesOrdersApi.useSalesOrder).mockReturnValue({ data: { ...baseOrder, ...state }, isLoading: false })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/so-1']}>
          <Routes>
            <Route path="/sales-orders/:id" element={<SalesOrderDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }
  const card = () => screen.getByTestId('customer-order-number')
  const payer = { ...baseOrder.customer, id: 'fleet', requires_order_number: true }

  it.each([
    ['delivered', { status: 'DELIVERED', delivery: partlyReturned }],
    ['a quote', { status: 'QUOTE' }],
    ['billed by a draft', { status: 'CONFIRMED', invoice: { id: 'inv-1', status: 'DRAFT' } }],
  ])('WHEN the order is %s THEN the number can still be entered', async (_name, state) => {
    show(state)
    fireEvent.click(within(card()).getByRole('button', { name: T.empty }))
    const field = within(card()).getByRole('textbox', { name: T.label })
    expect(field).toHaveAttribute('maxlength', '100')
    fireEvent.change(field, { target: { value: 'PO-9' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { payerOrderNumber: 'PO-9' } }))
  })

  it('WHEN the invoice is issued THEN the number is only shown', () => {
    show({ status: 'INVOICED', invoice: { id: 'inv-1', status: 'FINALIZED' }, payer_order_number: 'PO-9' })
    expect(card()).toHaveTextContent('PO-9')
    expect(within(card()).queryByRole('button')).toBeNull()
  })

  it('WHEN the invoice is issued and no number was given THEN nothing is shown', () => {
    show({ status: 'INVOICED', invoice: { id: 'inv-1', status: 'FINALIZED' }, customer: payer })
    expect(screen.queryByTestId('customer-order-number')).toBeNull()
    expect(screen.queryByText(T.missing)).toBeNull()
  })

  it.each([
    ['the customer asks for a number', { customer: payer }, true],
    ['the other recipient asks for a number', { bill_to_customer: payer }, true],
    ['only the person who picks up would ask', { customer: payer, bill_to_customer: { ...baseOrder.customer, id: 'other' } }, false],
    ['the number is there', { customer: payer, payer_order_number: 'PO-9' }, false],
    ['the order is cancelled', { customer: payer, status: 'CANCELLED' }, false],
  ])('WHEN %s THEN the missing notice follows the invoice recipient', (_name, state, shown) => {
    show(state)
    expect(screen.queryAllByText(T.missing)).toHaveLength(shown ? 1 : 0)
  })
})
