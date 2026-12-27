import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

const DISCOUNTS: Record<string, string | null> = { Ada: '15', Bob: '10' }

vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ value, onChange }: { value?: Customer | null; onChange: (customer: Customer) => void }) => (
    <div>
      <span data-testid="customer-search-value">{value?.first_name ?? '-'}</span>
      {['Ada', 'Bob'].map((name) => (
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
              parts_discount_percent: DISCOUNTS[name],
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

describe('SalesOrderCreate customer discount (AUT-3381)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asMock(inventoryApi.useInventoryStockAtSite).mockReturnValue({ data: [] })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 20 }] },
      isLoading: false,
    })
    asMock(customersApi.useCustomer).mockReturnValue({ data: undefined, isLoading: false })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'so-1', items: [] }),
    })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(salesOrdersApi.useWalkInSale).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        customer: { id: 'walk-in', type: 'PRIVATE', first_name: 'Walk', last_name: 'In', is_walk_in: true },
        countryIso: 'DE',
        limitGross: '250.00',
      }),
      isPending: false,
    })
    asMock(partsPricingApi.resolvePartsPrices).mockImplementation(async ({ customer_id }: { customer_id: string }) => [
      {
        catalog_item_id: 'part-1',
        unit_price: '20.00',
        discount_percent: DISCOUNTS[customer_id] ?? '0',
        price_source: 'CUSTOMER_DISCOUNT',
      },
    ])
  })
  afterEach(cleanup)

  const renderWithLine = async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SalesOrderCreate />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ada' }))
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByText('OIL-1'))
    await waitFor(() => expect(discountOf(1)).toBe('15,00'))
  }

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
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.create.addLine }))
    fireEvent.click(await screen.findByRole('option', { name: /OIL-1/ }))

    fireEvent.change(screen.getByLabelText(D.allLabel), { target: { value: '7,5' } })
    fireEvent.click(screen.getByRole('button', { name: D.apply }))

    await waitFor(() => expect([discountOf(1), discountOf(2)]).toEqual(['7,50', '7,50']))
  })

  it('refuses more than 100 percent for all lines', async () => {
    await renderWithLine()
    fireEvent.change(screen.getByLabelText(D.allLabel), { target: { value: '101' } })
    expect(screen.getByRole('button', { name: D.apply })).toBeDisabled()
    expect(screen.getByText(deSales.orders.create.errors.discountInvalid)).toBeInTheDocument()
    expect(discountOf(1)).toBe('15,00')
  })

  it('asks on a customer change and adjusts the discounts', async () => {
    await renderWithLine()
    fireEvent.click(screen.getByRole('button', { name: 'Bob' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent(D.changeTitle)
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')

    fireEvent.click(screen.getByRole('button', { name: D.adjust }))
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Bob')
    await waitFor(() => expect(discountOf(1)).toBe('10,00'))
  })

  it('keeps the discounts when asked to', async () => {
    await renderWithLine()
    fireEvent.click(screen.getByRole('button', { name: 'Bob' }))
    fireEvent.click(screen.getByRole('button', { name: D.keep }))

    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Bob')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(discountOf(1)).toBe('15,00')
  })

  it('keeps the old customer when the question is cancelled', async () => {
    await renderWithLine()
    fireEvent.click(screen.getByRole('button', { name: 'Bob' }))
    fireEvent.click(screen.getByRole('button', { name: deSales.shared.cancel }))
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')
    expect(discountOf(1)).toBe('15,00')
  })

  it('unticks "Laufkundschaft" when its discount question is cancelled', async () => {
    await renderWithLine()
    const walkIn = screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle })
    fireEvent.click(walkIn)
    fireEvent.click(await screen.findByRole('button', { name: deSales.shared.cancel }))

    expect(screen.getByRole('checkbox', { name: deSales.orders.walkIn.toggle })).not.toBeChecked()
    expect(screen.getByTestId('customer-search-value')).toHaveTextContent('Ada')
    expect(discountOf(1)).toBe('15,00')
  })
})
