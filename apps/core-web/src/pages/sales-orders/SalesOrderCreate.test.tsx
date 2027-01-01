import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SalesOrderCreate from './SalesOrderCreate'
import { toast } from 'sonner'
import { defaultQuoteValidUntil } from './sales-quote'
import * as salesOrdersApi from '@/api/sales-orders'
import * as inventoryApi from '@/api/inventory'
import * as customersApi from '@/api/customers'
import type { Customer } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { accessForRole } from '@/access/test-access'
import { createHttpError } from '@/lib/error-utils'
import deCommon from '../../../../../locales/de/common.json'
import deCustomers from '../../../../../locales/de/customers.json'

const mockNavigate = vi.fn()
const walkInSale = vi.fn()

vi.mock('@/api/sales-orders')
const customerBlock = vi.hoisted(() => ({ level: 'NONE' as 'NONE' | 'ALL' }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'OWNER' } }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/inventory')
vi.mock('@/api/customers')
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>(
    'react-router-dom',
  )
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

vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({
    value,
    onChange,
  }: {
    value?: Customer | null
    onChange: (customer: Customer | null) => void
  }) => (
    <div>
      <span data-testid="customer-search-value">
        {value ? `${value.first_name} ${value.last_name}`.trim() : 'No customer'}
      </span>
      <button
        type="button"
        onClick={() =>
          onChange({
            id: 'cust-1',
            type: 'PRIVATE',
            first_name: 'Ada',
            last_name: 'Lovelace',
            email: 'ada@example.com',
            block_level: customerBlock.level,
          })
        }
      >
        {deSales.orders.create.selectCustomer}
      </button>
      <button
        type="button"
        onClick={() =>
          onChange({ id: 'cust-2', type: 'PRIVATE', first_name: 'Grace', last_name: 'Hopper', block_level: 'NONE' })
        }
      >
        Select Grace
      </button>
    </div>
  ),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

describe('SalesOrderCreate autosave', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.clearAllMocks()
    mockNavigate.mockReset()
    asMock(inventoryApi.useInventoryStockAtSite).mockReturnValue({ data: [] })
    customerBlock.level = 'NONE'
    walkInSale.mockReset()
    asMock(salesOrdersApi.useWalkInSale).mockReturnValue({ mutateAsync: walkInSale, isPending: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(customersApi.useCustomer).mockReturnValue({ data: undefined, isLoading: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  const renderPage = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SalesOrderCreate />
        </MemoryRouter>
      </QueryClientProvider>,
    )

  it('shows the selected customer instead of a loading placeholder', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'so-1', order_number: 'SO-2026-0001' }),
      isPending: false,
    })

    renderPage()

    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('No customer')
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada Lovelace')
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
  })

  it('auto-saves a draft once a customer and a line exist, not for the customer alone', async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', order_number: 'SO-2026-0001' })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({
      mutateAsync: createMutation,
      isPending: false,
    })

    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    await new Promise((resolve) => setTimeout(resolve, 1100))
    expect(createMutation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))

    await waitFor(
      () => {
        expect(createMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            customer_id: 'cust-1',
          }),
        )
      },
      { timeout: 2000 },
    )

    expect(await screen.findByText(deCommon.documentSave.saved)).toBeInTheDocument()
  })

  it("AUT-4910: WHEN the customer's order number is typed THEN the draft saves it, also after the order exists", async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] }, isLoading: false })
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', order_number: 'SO-2026-0001' })
    const updateMutation = vi.fn().mockResolvedValue({ id: 'so-1', order_number: 'SO-2026-0001' })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderPage()

    const number = screen.getByLabelText(deSales.orders.customerNumber.label)
    expect(number).toHaveAttribute('maxlength', '100')
    fireEvent.change(number, { target: { value: ' PO-77 ' } })
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))
    await waitFor(() => expect(createMutation).toHaveBeenCalledWith(expect.objectContaining({ payerOrderNumber: 'PO-77' })), { timeout: 2000 })

    fireEvent.change(number, { target: { value: 'PO-78' } })
    await waitFor(
      () => expect(updateMutation).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ payerOrderNumber: 'PO-78' }) })),
      { timeout: 2000 },
    )
  })

  it("AUT-4910: WHEN another customer is chosen THEN the typed order number is cleared, but not on the first pick", () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    renderPage()
    const number = screen.getByLabelText(deSales.orders.customerNumber.label)
    const pickAda = screen.getByRole('button', { name: deSales.orders.create.selectCustomer })

    fireEvent.change(number, { target: { value: 'PO-77' } })
    fireEvent.click(pickAda)
    expect(number).toHaveValue('PO-77')
    fireEvent.click(pickAda)
    expect(number).toHaveValue('PO-77')
    fireEvent.click(screen.getByRole('button', { name: 'Select Grace' }))
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Grace Hopper')
    expect(number).toHaveValue('')
  })

  it('adds a picked part with the name as description and the part number once, separately', async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(screen.getByText('OIL-1'))

    expect(await screen.findByDisplayValue('Oil Filter')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('OIL-1 - Oil Filter')).not.toBeInTheDocument()
    expect(screen.getByTestId('sales-order-line-sku-0')).toHaveTextContent('OIL-1')
    expect(screen.getAllByText('OIL-1')).toHaveLength(1)
  })

  /** An owner with a fully blocked customer, one line and the override ticked with a reason. */
  const enterOverriddenOrder = (createMutation: ReturnType<typeof vi.fn>) => {
    customerBlock.level = 'ALL'
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    vi.useFakeTimers()

    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(screen.getByText('OIL-1'))
    fireEvent.click(screen.getByRole('checkbox', { name: deCustomers.block.overrideCheckbox }))
    fireEvent.change(screen.getByPlaceholderText(deCustomers.block.overrideReasonPlaceholder), {
      target: { value: 'Kulanz' },
    })
    return { quantity: screen.getByDisplayValue('1') }
  }
  const discountLabel = deSales.orders.create.discountValueAria.replace('{{index}}', '1')
  const settle = () => act(() => vi.advanceTimersByTimeAsync(2000))
  const clickDone = async () => {
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.done }))
    await settle()
  }

  it.each([
    ['withdraws the override', () => fireEvent.click(screen.getByRole('checkbox', { name: deCustomers.block.overrideCheckbox }))],
    ['keeps the override', () => undefined],
  ])('sends nothing when the owner %s after a "Done" with an invalid line (AUT-3361)', async (_name, then) => {
    const createMutation = vi.fn()
    const { quantity } = enterOverriddenOrder(createMutation)
    fireEvent.change(quantity, { target: { value: '' } })

    await clickDone()
    then()
    fireEvent.change(quantity, { target: { value: '2' } })
    await settle()

    expect(createMutation).not.toHaveBeenCalled()
  })

  it('keeps the entries and the idempotency key when "Done" with an override fails (AUT-3361)', async () => {
    const createMutation = vi.fn().mockRejectedValue(new Error('network'))
    const { quantity } = enterOverriddenOrder(createMutation)

    await clickDone()

    expect(createMutation).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue('Oil Filter')).toBeInTheDocument()

    // Held again: an edit alone sends nothing.
    fireEvent.change(quantity, { target: { value: '2' } })
    await settle()
    expect(createMutation).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: deSales.orders.detail.retrySave })).not.toBeInTheDocument()

    await clickDone()

    expect(createMutation).toHaveBeenCalledTimes(2)
    const [first, second] = createMutation.mock.calls.map(([payload]) => payload)
    expect(second.idempotencyKey).toBe(first.idempotencyKey)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  // The API serialises decimals as strings, and the stored row has to compare equal with the form (AUT-3361).
  it.each([
    ['the server rate', () => undefined],
    ['a line discount', () => fireEvent.change(screen.getByLabelText(discountLabel), { target: { value: '5' } })],
  ])('opens the order after the first "Done" saved it, with %s', async (_name, edit) => {
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1', tax_rate: '20' }] })
    enterOverriddenOrder(createMutation)
    edit()

    await clickDone()

    expect(createMutation).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/sales-orders/so-1')
    expect(asMock(salesOrdersApi.useUpdateSalesOrder).mock.results[0]?.value.mutateAsync).not.toHaveBeenCalled()
  })

  it('WHEN the first save fails THEN "Erneut speichern" sends the order again with the same key', async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    const createMutation = vi
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1', tax_rate: '20' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    vi.useFakeTimers()

    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(screen.getByText('OIL-1'))
    await settle()
    expect(createMutation).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.retrySave }))
    await settle()

    expect(createMutation).toHaveBeenCalledTimes(2)
    const [first, second] = createMutation.mock.calls.map(([payload]) => payload)
    expect(second.idempotencyKey).toBe(first.idempotencyKey)
    expect(screen.getByText(deCommon.documentSave.saved)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deSales.orders.detail.retrySave })).not.toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('flushes a pending autosave before navigating on Done', async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    vi.useFakeTimers()
    const createMutation = vi.fn().mockResolvedValue({
      id: 'so-1',
      order_number: 'SO-2026-0001',
    })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({
      mutateAsync: createMutation,
      isPending: false,
    })

    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(screen.getByText('OIL-1'))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(createMutation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.done }))

    await act(async () => {
      await Promise.resolve()
    })

    expect(createMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: 'cust-1',
      }),
    )
    expect(mockNavigate).toHaveBeenCalledWith('/sales-orders/so-1')
  })

  it('keeps the focus in a quantity input when a save assigns line ids', async () => {
    let resolveCreate: (value: unknown) => void = () => undefined
    const createMutation = vi.fn().mockReturnValue(new Promise((resolve) => (resolveCreate = resolve)))
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({
      mutateAsync: createMutation,
      isPending: false,
    })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })

    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    await waitFor(() => expect(createMutation).toHaveBeenCalledTimes(1), { timeout: 3000 })

    const quantity = document.getElementById('line-0-quantity')!
    quantity.focus()
    expect(quantity).toHaveFocus()

    await act(async () => {
      resolveCreate({ id: 'so-1', items: [{ id: 'line-1' }] })
    })

    expect(quantity.isConnected).toBe(true)
    expect(quantity).toHaveFocus()
  })
  const addLine = async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))
  }

  it('WHEN the saved part line is under the minimum THEN the new order says so (AUT-3378)', async () => {
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 20 }] },
      isLoading: false,
    })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        id: 'so-1',
        items: [{ id: 'l1', quantity: '1', total: '20', below_cost: true }],
      }),
      isPending: false,
    })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))

    expect(await screen.findByTestId('sales-order-price-warning', {}, { timeout: 3000 })).toHaveTextContent(
      deSales.orders.priceWarning.belowMinimum,
    )
  })

  it('adds a free line from the search text and focuses the price', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    expect(await screen.findByText(deSales.orders.create.noParts)).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(deSales.orders.create.searchPartsBySku), {
      target: { value: 'Altbatterie Pfand' },
    })
    fireEvent.click(await screen.findByText('Freie Position „Altbatterie Pfand“ hinzufügen'))

    const description = await screen.findByDisplayValue('Altbatterie Pfand')
    expect(description).toBeInTheDocument()
    const quantity = document.getElementById('line-0-quantity')!
    const price = document.getElementById('line-0-price')!
    expect(quantity).toHaveValue('1')
    await waitFor(() => expect(price).toHaveFocus())
  })

  it('WHEN labor is added for work without a vehicle THEN the line is saved as labor in hours (AUT-4369)', async () => {
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', order_number: 'SO-2026-0001' })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.change(await screen.findByPlaceholderText(deSales.orders.create.searchPartsBySku), {
      target: { value: 'Felge richten' },
    })
    fireEvent.click(await screen.findByText(deSales.orders.create.laborLine))

    expect(await screen.findByDisplayValue('Felge richten')).toBeInTheDocument()
    expect(screen.getByText(deSales.orders.create.laborMark)).toBeInTheDocument()
    await waitFor(() => expect(document.getElementById('line-0-quantity')).toHaveFocus())
    await waitFor(
      () =>
        expect(createMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            vehicle_id: null,
            items: [expect.objectContaining({ is_labor: true, description: 'Felge richten', quantity: 1 })],
          }),
        ),
      { timeout: 2000 },
    )
  })

  it('keeps the free line below the hits and reachable with the keyboard', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    await addLine()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    // Scoped to the search list: the discount type select of the existing line has options too.
    const options = await within(await screen.findByRole('listbox')).findAllByRole('option')
    expect(options).toHaveLength(3)
    expect(options[0]).toHaveTextContent('OIL-1')
    expect(options[1]).toHaveTextContent(deSales.orders.create.freeLine)
    expect(options[2]).toHaveTextContent(deSales.orders.create.laborLine)
  })

  it('offers a free line without search text and keeps it empty for entry', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText(deSales.orders.create.freeLine))

    await waitFor(() => expect(document.getElementById('line-0-price')).toHaveValue('0,00'))
    expect(document.getElementById('line-0-discount')).toHaveValue('')
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.orders.create.errors.descriptionRequired)
  })

  it('asks before Cancel discards unsaved lines and stays on Stay', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    await addLine()

    fireEvent.click(screen.getByRole('link', { name: deSales.shared.cancel }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(deSales.orders.create.leave.title)
    expect(mockNavigate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.leave.stay }))
    expect(mockNavigate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('link', { name: deSales.shared.cancel }))
    fireEvent.click(await screen.findByRole('button', { name: deSales.orders.create.leave.discard }))
    expect(mockNavigate).toHaveBeenCalledWith('/sales-orders')
  })

  it('asks before the back button leaves with unsaved lines', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    await addLine()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.backAria }))
    fireEvent.click(await screen.findByRole('button', { name: deSales.orders.create.leave.discard }))
    expect(mockNavigate).toHaveBeenCalledWith(-1)
  })

  it('asks before leaving when a line was added after the first autosave', async () => {
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    await addLine()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    await waitFor(() => expect(createMutation).toHaveBeenCalledTimes(1), { timeout: 3000 })
    await screen.findByText(deCommon.documentSave.saved)

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click((await screen.findAllByText('OIL-1')).at(-1) as HTMLElement)
    fireEvent.click(screen.getByRole('link', { name: deSales.shared.cancel }))

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(deSales.orders.create.leave.title)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('leaves without a prompt once the saved draft matches the form', async () => {
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    await addLine()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    await screen.findByText(deCommon.documentSave.saved)

    fireEvent.click(screen.getByRole('link', { name: deSales.shared.cancel }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales-orders'))
  })

  it('asks before the browser reloads with unsaved lines and not without lines', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    const view = renderPage()
    const empty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(empty)
    expect(empty.defaultPrevented).toBe(false)
    view.unmount()

    await addLine()
    const withLine = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(withLine)
    expect(withLine.defaultPrevented).toBe(true)
  })

  it('asks before an in-app link leaves with unsaved lines and Stay keeps them', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    await addLine()
    const link = document.createElement('a')
    link.href = '/customers'
    document.body.appendChild(link)

    fireEvent.click(link)
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(deSales.orders.create.leave.title)
    expect(mockNavigate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.leave.stay }))
    expect(screen.getAllByText('OIL-1').length).toBeGreaterThan(0)

    fireEvent.click(link)
    fireEvent.click(await screen.findByRole('button', { name: deSales.orders.create.leave.discard }))
    expect(mockNavigate).toHaveBeenCalledWith('/customers')
    link.remove()
  })

  it('leaves without a prompt when nothing was entered', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    renderPage()

    fireEvent.click(screen.getByRole('link', { name: deSales.shared.cancel }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales-orders'))
  })

  it('keeps the user on the page when Done is pressed with an invalid line', async () => {
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    await addLine()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.change(document.getElementById('line-0-quantity')!, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.done }))

    await act(async () => {
      await Promise.resolve()
    })
    expect(createMutation).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  const sale = (countryIso: 'AT' | 'DE', limitGross: string) => ({
    countryIso,
    limitGross,
    customer: { id: 'walk-in', type: 'PRIVATE', first_name: '', last_name: 'Laufkundschaft', is_walk_in: true },
  })
  const toggleWalkIn = async () => {
    fireEvent.click(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle }))
    await screen.findByTestId('walk-in-notice')
  }
  const addFreeLine = async (price: string) => {
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText(deSales.orders.create.freeLine))
    await waitFor(() => expect(document.getElementById('line-0-price')).not.toBeNull())
    fireEvent.change(document.getElementById('line-0-price')!, { target: { value: price } })
  }
  const doneButton = () => screen.getByRole('button', { name: deSales.orders.create.done })

  it('WHEN "Laufkundschaft" is ticked THEN the order saves for the walk-in customer without a customer search', async () => {
    const createMutation = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Wiper', price: 20 }] },
      isLoading: false,
    })
    walkInSale.mockResolvedValue(sale('AT', '400.00'))
    renderPage()

    await toggleWalkIn()

    expect(screen.queryByTestId('customer-search-value')).not.toBeInTheDocument()
    expect(screen.getByText(deSales.orders.walkIn.cashReceipt)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))
    await waitFor(
      () => expect(createMutation.mock.calls[0]?.[0]).toMatchObject({ customer_id: 'walk-in' }),
      { timeout: 2000 },
    )
  })

  it.each([
    ['AT', '400.00', '400', false],
    ['AT', '400.00', '400,01', true],
    ['DE', '250.00', '250', false],
    ['DE', '250.00', '250,01', true],
  ] as const)('%s limit %s: a walk-in sale of %s is refused: %s', async (country, limit, price, refused) => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    walkInSale.mockResolvedValue(sale(country, limit))
    renderPage()

    await toggleWalkIn()
    await addFreeLine(price)

    const reason = () => screen.queryByText(/Kunde mit Name und Adresse wählen/)
    await waitFor(() => expect(reason() !== null).toBe(refused))
    expect(doneButton().hasAttribute('disabled')).toBe(refused)
  })

  it('WHEN "Rechnung mit Firmendaten" is chosen THEN the page asks for a customer again', async () => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    walkInSale.mockResolvedValue(sale('DE', '250.00'))
    renderPage()
    await toggleWalkIn()
    expect(screen.queryByText(deSales.orders.walkIn.cashReceipt)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deSales.orders.walkIn.companyInvoice }))

    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('No customer')
    expect(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle })).not.toBeChecked()
  })

  it('WHEN the walk-in customer cannot be loaded THEN the customer search stays', async () => {
    walkInSale.mockRejectedValue(new Error('offline'))
    renderPage()

    fireEvent.click(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByTestId('customer-search-value')).toBeInTheDocument()
  })
})

describe('SalesOrderCreate with a blocked invoice recipient (AUT-3337)', () => {
  const refusal = createHttpError('The paying customer is blocked for new orders.', 400, {
    code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
    params: { name: 'Synthetic Bau GmbH', blockReason: 'Zahlungsverzug' },
  })
  const settle = () => act(() => vi.advanceTimersByTimeAsync(2000))
  const done = () => screen.getByRole('button', { name: deSales.orders.create.done })
  const payerTexts = deSales.orders.create.payerBlock

  /** Picks a customer and a line; the first create is refused because of the stored recipient. */
  const refusedOrder = async () => {
    vi.clearAllMocks()
    customerBlock.level = 'NONE'
    asMock(inventoryApi.useInventoryStockAtSite).mockReturnValue({ data: [] })
    asMock(customersApi.useCustomer).mockReturnValue({ data: undefined, isLoading: false })
    asMock(customersApi.useCustomers).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    const createMutation = vi
      .fn()
      .mockRejectedValueOnce(refusal)
      .mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1', tax_rate: '20' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createMutation, isPending: false })
    vi.useFakeTimers()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SalesOrderCreate />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(screen.getByText('OIL-1'))
    await settle()
    return createMutation
  }

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('WHEN the stored recipient is blocked THEN the page offers the ways out and holds the draft', async () => {
    const createMutation = await refusedOrder()

    expect(screen.getByTestId('payer-block')).toBeInTheDocument()
    expect(done()).toBeDisabled()
    expect(screen.getByText(payerTexts.ownerReason)).toBeInTheDocument()
    fireEvent.change(screen.getByDisplayValue('1'), { target: { value: '2' } })
    await settle()
    expect(createMutation).toHaveBeenCalledTimes(1)
  })

  it('WHEN another payer is chosen THEN "Done" creates the order with it', async () => {
    const createMutation = await refusedOrder()

    fireEvent.click(screen.getByRole('button', { name: payerTexts.customerPays }))
    fireEvent.click(done())
    await settle()

    expect(createMutation).toHaveBeenLastCalledWith(expect.objectContaining({ billToCustomerId: 'cust-1' }))
    expect(mockNavigate).toHaveBeenCalledWith('/sales-orders/so-1')
  })

  it('WHEN another customer is picked as payer THEN "Done" creates the order with that one', async () => {
    const createMutation = await refusedOrder()
    asMock(customersApi.useCustomers).mockReturnValue({
      data: { data: [{ id: 'cust-2', type: 'COMPANY', company_name: 'Synthetic Leasing GmbH' }] },
      isLoading: false,
    })

    fireEvent.click(within(screen.getByTestId('payer-block')).getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: /Synthetic Leasing GmbH/ }))
    fireEvent.click(done())
    await settle()

    expect(createMutation).toHaveBeenLastCalledWith(expect.objectContaining({ billToCustomerId: 'cust-2' }))
  })

  it('WHEN the owner gives a reason THEN "Done" sends the exception', async () => {
    const createMutation = await refusedOrder()

    fireEvent.click(screen.getByRole('checkbox', { name: deCustomers.block.overrideCheckbox }))
    fireEvent.change(screen.getByPlaceholderText(deCustomers.block.overrideReasonPlaceholder), {
      target: { value: 'Kulanz' },
    })
    fireEvent.click(done())
    await settle()

    expect(createMutation).toHaveBeenLastCalledWith(
      expect.objectContaining({ overrideCustomerBlock: true, blockOverrideReason: 'Kulanz' }),
    )
    expect(createMutation.mock.calls.at(-1)?.[0]).not.toHaveProperty('billToCustomerId')
  })
})

describe('SalesOrderCreate as a quote (AUT-3370)', () => {
  const create = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    customerBlock.level = 'NONE'
    create.mockResolvedValue({ id: 'so-1', order_number: 'SO-1', items: [{ id: 'line-1' }] })
    asMock(inventoryApi.useInventoryStockAtSite).mockReturnValue({ data: [] })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 }] },
      isLoading: false,
    })
    asMock(customersApi.useCustomer).mockReturnValue({ data: undefined, isLoading: false })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: create, isPending: false })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(salesOrdersApi.useWalkInSale).mockReturnValue({ mutateAsync: walkInSale, isPending: false })
  })

  afterEach(cleanup)

  const renderQuote = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/sales-orders/new?quote=1']}>
          <SalesOrderCreate />
        </MemoryRouter>
      </QueryClientProvider>,
    )

  const validity = () => screen.getByLabelText(new RegExp(deSales.orders.quote.validUntil))

  const fill = async () => {
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.selectCustomer }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))
  }

  it('WHEN a quote is captured THEN it is saved with a validity 14 days ahead', async () => {
    renderQuote()
    expect(screen.getByRole('heading', { name: deSales.orders.quote.createTitle })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSales.orders.create.doneQuote })).toBeInTheDocument()
    expect(validity()).toHaveValue(defaultQuoteValidUntil().split('-').reverse().join('.'))

    await fill()

    await waitFor(
      () => expect(create).toHaveBeenCalledWith(expect.objectContaining({ quote_valid_until: defaultQuoteValidUntil() })),
      { timeout: 3000 },
    )
  })

  it('WHEN the validity is empty THEN nothing is saved and the reason is shown', async () => {
    renderQuote()
    fireEvent.change(validity(), { target: { value: '' } })
    await fill()
    await new Promise((resolve) => setTimeout(resolve, 1100))

    expect(create).not.toHaveBeenCalled()
    expect(screen.getAllByText(deSales.orders.quote.validityNeeded).length).toBeGreaterThan(0)
  })

  it('WHEN the saved quote is emptied and cancelled THEN it is deleted and the page is left', async () => {
    const remove = vi.fn().mockResolvedValue({ id: 'so-1' })
    asMock(salesOrdersApi.useDeleteSalesOrder).mockReturnValue({ mutateAsync: remove, isPending: false })
    const update = vi.fn().mockResolvedValue({ id: 'so-1', items: [] })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update, isPending: false })
    renderQuote()
    await fill()
    await screen.findByText(deCommon.documentSave.saved, undefined, { timeout: 3000 })

    fireEvent.keyDown(screen.getByRole('button', { name: /\(Position 1\): weitere Aktionen$/ }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: deSales.orders.create.removeLineAction }))
    await waitFor(() => expect(update).toHaveBeenCalled(), { timeout: 3000 })
    await screen.findByText(deCommon.documentSave.saved)
    fireEvent.click(screen.getByRole('link', { name: deSales.shared.cancel }))

    await waitFor(() => expect(remove).toHaveBeenCalledWith('so-1'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/sales-orders'))
  })
})
