import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import SalesOrderCreate from './SalesOrderCreate'
import * as salesOrdersApi from '@/api/sales-orders'
import * as inventoryApi from '@/api/inventory'
import * as customersApi from '@/api/customers'
import * as partsPricingApi from '@/api/parts-pricing'
import type { Customer } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { accessForRole } from '@/access/test-access'

vi.mock('@/api/sales-orders')
vi.mock('@/api/inventory')
vi.mock('@/api/customers')
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'OWNER' } }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/parts-pricing', async () => ({
  ...(await vi.importActual<typeof import('@/api/parts-pricing')>('@/api/parts-pricing')),
  resolvePartsPrices: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

/** Ada and Bob have a fixed discount; Gina and Gil have none, but share a price group with 20 %. */
const FIXED: Record<string, string | null> = { Ada: '15', Bob: '10', Gina: null, Gil: null }
const RESOLVED: Record<string, string> = { Ada: '15', Bob: '10', Gina: '20', Gil: '20' }

vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ value, onChange }: { value?: Customer | null; onChange: (customer: Customer) => void }) => (
    <div>
      <span data-testid="customer-search-value">{value?.first_name ?? '-'}</span>
      {['Ada', 'Bob', 'Gina', 'Gil'].map((name) => (
        <button
          key={name}
          type="button"
          onClick={() =>
            onChange({
              id: name,
              first_name: name,
              last_name: 'Test',
              type: 'PRIVATE',
              block_level: 'NONE',
              parts_discount_percent: FIXED[name],
            } as Customer)
          }
        >
          {name}
        </button>
      ))}
    </div>
  ),
}))

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const discountOf = (line: number) =>
  screen.getByRole<HTMLInputElement>('textbox', {
    name: deSales.orders.create.discountValueAria.replace('{{index}}', String(line)),
  }).value
const D = deSales.orders.discounts

type SavedPayload = { customer_id?: string; items: Array<{ line_discount_value?: number }> }
const createOrder = vi.fn()
const updateOrder = vi.fn()
/** The server answers with line ids, so the lines on the page become stored ones. */
const saved = async (data: SavedPayload) => ({ id: 'so-1', items: data.items.map((_, index) => ({ id: `line-${index + 1}` })) })
const AUTOSAVE = { timeout: 4000 }

describe('SalesOrderCreate customer discount (AUT-3381)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asMock(inventoryApi.useInventoryStockAtSite).mockReturnValue({ data: [] })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: {
        data: [
          { id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 20 },
          { id: 'part-2', sku: 'AIR-1', name: 'Air Filter', price: 20 },
        ],
      },
      isLoading: false,
    })
    asMock(customersApi.useCustomer).mockReturnValue({ data: undefined, isLoading: false })
    createOrder.mockImplementation(saved)
    updateOrder.mockImplementation(({ data }: { data: SavedPayload }) => saved(data))
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: createOrder })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: updateOrder })
    asMock(salesOrdersApi.useWalkInSale).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        customer: { id: 'walk-in', type: 'PRIVATE', first_name: 'Walk', last_name: 'In', is_walk_in: true },
        countryIso: 'DE',
        limitGross: '250.00',
      }),
      isPending: false,
    })
    asMock(partsPricingApi.resolvePartsPrices).mockImplementation(
      async ({ customer_id, part_ids }: { customer_id: string; part_ids: string[] }) =>
        part_ids.map((id) => ({
          catalog_item_id: id,
          unit_price: '20.00',
          discount_percent: RESOLVED[customer_id] ?? '0',
          price_source: 'CUSTOMER_DISCOUNT',
        })),
    )
  })
  afterEach(cleanup)

  const renderWithLine = async (name = 'Ada', discount = '15,00') => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SalesOrderCreate />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    pick(name)
    await addLine()
    await waitFor(() => expect(discountOf(1)).toBe(discount))
  }
  const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const addLine = async (sku = /OIL-1/) => {
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByRole('option', { name: sku }))
  }
  /** Waits until the line is stored and has its id. */
  const autosaved = async () => {
    await waitFor(() => expect(createOrder).toHaveBeenCalled(), AUTOSAVE)
    await act(async () => {})
  }
  const dialog = () => screen.findByRole('alertdialog')

  it('puts the customer discount on a new stock line, still editable', async () => {
    await renderWithLine()
    const input = screen.getByRole('textbox', {
      name: deSales.orders.create.discountValueAria.replace('{{index}}', '1'),
    })
    fireEvent.change(input, { target: { value: '5' } })
    fireEvent.blur(input)
    expect(discountOf(1)).toBe('5,00')
  })

  it('sets every line from one input', async () => {
    await renderWithLine()
    await addLine(/AIR-1/)

    fireEvent.change(screen.getByLabelText(D.allLabel), { target: { value: '7,5' } })
    fireEvent.click(screen.getByRole('button', { name: D.apply }))

    await waitFor(() => expect([discountOf(1), discountOf(2)]).toEqual(['7,50', '7,50']))
  })

  it('offers one discount for all lines only from two lines on', async () => {
    await renderWithLine()
    expect(screen.queryByLabelText(D.allLabel)).not.toBeInTheDocument()
    await addLine(/AIR-1/)
    expect(screen.getByLabelText(D.allLabel)).toBeInTheDocument()
  })

  it('marks the discount of a line only while it is not valid', async () => {
    await renderWithLine()
    const field = () => screen.getByRole('textbox', { name: deSales.orders.create.discountValueAria.replace('{{index}}', '1') })
    expect(field()).not.toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(field(), { target: { value: '150' } })
    await waitFor(() => expect(field()).toHaveAttribute('aria-invalid', 'true'))
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.orders.create.errors.discountInvalid)
  })

  it('refuses more than 100 percent for all lines', async () => {
    await renderWithLine()
    await addLine(/AIR-1/)
    fireEvent.change(screen.getByLabelText(D.allLabel), { target: { value: '101' } })
    expect(screen.getByRole('button', { name: D.apply })).toBeDisabled()
    expect(screen.getByText(deSales.orders.create.errors.discountInvalid)).toBeInTheDocument()
    expect(discountOf(1)).toBe('15,00')
  })

  it('asks on a customer change and adjusts the discounts of stored lines', async () => {
    await renderWithLine()
    await autosaved()
    pick('Bob')
    expect(await dialog()).toHaveTextContent('Neuer Kunde: 10 % Rabatt.')
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')

    fireEvent.click(screen.getByRole('button', { name: D.adjust }))
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Bob')
    await waitFor(() => expect(discountOf(1)).toBe('10,00'))
    await waitFor(
      () => expect(updateOrder.mock.lastCall?.[0].data).toMatchObject({ customer_id: 'Bob', items: [{ line_discount_value: 10 }] }),
      AUTOSAVE,
    )
  })

  it('asks about discounts set for all lines too', async () => {
    await renderWithLine()
    await addLine(/AIR-1/)
    fireEvent.change(screen.getByLabelText(D.allLabel), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: D.apply }))
    await autosaved()
    pick('Bob')
    await dialog()
    fireEvent.click(screen.getByRole('button', { name: D.adjust }))
    await waitFor(() => expect(discountOf(1)).toBe('10,00'))
  })

  it('takes the new customer’s price group into the question and the adjustment', async () => {
    await renderWithLine()
    await autosaved()
    pick('Gina')
    expect(await dialog()).toHaveTextContent('Neuer Kunde: 20 % Rabatt.')
    fireEvent.click(screen.getByRole('button', { name: D.adjust }))
    await waitFor(() => expect(discountOf(1)).toBe('20,00'))
  })

  it('does not ask when both customers get the same group price', async () => {
    await renderWithLine('Gina', '20,00')
    await autosaved()
    pick('Gil')
    await waitFor(() => expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Gil'))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(discountOf(1)).toBe('20,00')
  })

  it('asks after a walk-in sale whose line is already stored', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SalesOrderCreate />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle }))
    await screen.findByTestId('walk-in-notice')
    await addLine()
    await autosaved()
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.walkIn.companyInvoice }))
    pick('Ada')

    expect(await dialog()).toHaveTextContent('Neuer Kunde: 15 % Rabatt.')
    fireEvent.click(screen.getByRole('button', { name: D.adjust }))
    await waitFor(() => expect(discountOf(1)).toBe('15,00'))
  })

  it('keeps the discounts when asked to', async () => {
    await renderWithLine()
    await autosaved()
    pick('Bob')
    await dialog()
    fireEvent.click(screen.getByRole('button', { name: D.keep }))

    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Bob')
    await waitFor(
      () => expect(updateOrder.mock.lastCall?.[0].data).toMatchObject({ customer_id: 'Bob', items: [{ line_discount_value: 15 }] }),
      AUTOSAVE,
    )
    expect(discountOf(1)).toBe('15,00')
  })

  it('keeps the old customer when the question is cancelled', async () => {
    await renderWithLine()
    pick('Bob')
    await dialog()
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')
    expect(discountOf(1)).toBe('15,00')
  })

  it('keeps the old customer when the new customer’s prices cannot be loaded', async () => {
    await renderWithLine()
    asMock(partsPricingApi.resolvePartsPrices).mockRejectedValue(new Error('offline'))
    pick('Bob')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it.each([
    ['adjust', D.adjust, ''],
    ['keep', D.keep, '15,00'],
  ])('stays a walk-in sale after "%s" on the "Laufkundschaft" question', async (_answer, button, discount) => {
    await renderWithLine()
    await autosaved()
    fireEvent.click(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle }))
    await dialog()
    fireEvent.click(screen.getByRole('button', { name: button }))

    expect(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle })).toBeChecked()
    expect(screen.getByTestId('walk-in-notice')).toBeInTheDocument()
    await waitFor(() => expect(updateOrder.mock.lastCall?.[0].data).toMatchObject({ customer_id: 'walk-in' }), AUTOSAVE)
    expect(discountOf(1)).toBe(discount)
  })

  it('unticks "Laufkundschaft" when its discount question is cancelled', async () => {
    await renderWithLine()
    fireEvent.click(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle }))
    await dialog()
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))

    expect(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle })).not.toBeChecked()
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')
    expect(discountOf(1)).toBe('15,00')
  })
})
