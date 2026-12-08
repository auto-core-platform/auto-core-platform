import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { vi, describe, it, expect, beforeEach } from 'vitest'

registerGermanUiForTests()
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { MemoryRouter } from 'react-router-dom'
import { PurchaseBillForm } from './PurchaseBillForm'
import { getFreeTextCandidate, splitInventoryByBrand } from './hooks/usePurchaseBillForm'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import type { PurchaseInvoice } from '@/api/types'
import { formattedCurrencyPattern } from '@/test/format-assertions'

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const mockInitialData = {
  id: 'bill-1',
  vendor_id: 'vendor-1',
  vendor_invoice_number: 'INV-001',
  invoice_date: '2026-03-29',
  due_date: '2026-04-28',
  status: 'DRAFT',
  lines: [
    {
      id: 'line-1',
      description: 'Part A',
      quantity: '1',
      unit_price: '100',
      tax_rate: 20,
    }
  ]
}

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

describe('PurchaseBillForm Characterization', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient()
    vi.clearAllMocks()
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [{ id: 'vendor-1', name: 'Vendor One' }] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
  })

  const renderComponent = (url = '/purchase-bills/bill-1') => {
    return render(
      <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={queryClient}>
          <PurchaseBillForm initialData={mockInitialData as unknown as PurchaseInvoice} onSuccess={vi.fn()} onCancel={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>
    )
  }

  it('triggers auto-save after vendor invoice number changes', async () => {
    const updateMutation = vi.fn().mockResolvedValue({ id: 'bill-1' })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    
    renderComponent()

    const input = screen.getByLabelText(deFinance.purchaseBills.form.vendorBillNumber)
    fireEvent.change(input, { target: { value: 'INV-UPDATED' } })

    await waitFor(() => {
      expect(updateMutation).toHaveBeenCalledWith(expect.objectContaining({
        payload: expect.objectContaining({
          vendorInvoiceNumber: 'INV-UPDATED',
        })
      }))
    }, { timeout: 2000 })
  })

  it('calculates totals correctly', async () => {
    renderComponent()

    const findSummaryCard = (label: string) =>
      screen
        .getAllByText(label)
        .map((element) => element.closest('div')?.parentElement)
        .find((element): element is HTMLElement => element instanceof HTMLElement)

    const itemsCard = findSummaryCard(deFinance.purchaseBills.form.summaryItems)
    const taxCard = findSummaryCard(deFinance.purchaseBills.form.summaryTax)
    const totalCard = findSummaryCard(deFinance.purchaseBills.form.summaryTotal)

    expect(itemsCard).not.toBeNull()
    expect(taxCard).not.toBeNull()
    expect(totalCard).not.toBeNull()

    expect(within(itemsCard as HTMLElement).getByText(formattedCurrencyPattern(100))).toBeInTheDocument()
    expect(within(taxCard as HTMLElement).getByText(formattedCurrencyPattern(20))).toBeInTheDocument()
    expect(within(totalCard as HTMLElement).getByText(formattedCurrencyPattern(120))).toBeInTheDocument()
  })

  it('adds no free line when Enter is pressed while the search is still debouncing', async () => {
    const updateMutation = vi.fn().mockResolvedValue({ id: 'bill-1' })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    renderComponent()

    const search = screen.getByPlaceholderText(deFinance.purchaseBills.form.searchPartsPlaceholder)
    fireEvent.change(search, { target: { value: 'OF-1234' } })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(screen.getAllByRole('row')).toHaveLength(2)
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(updateMutation).not.toHaveBeenCalled()
  })

  it('lists other-brand and brandless-vendor articles in separate groups (AUT-1528)', () => {
    asMock(vendorApi.useVendor).mockReturnValue({
      data: { id: 'vendor-1', name: 'Vendor One', supportedBrands: [{ id: 1, name: 'Bosch' }] },
      isLoading: false,
    })
    const part = (id: string, brand: string) => ({
      id, sku: `SKU-${id}`, name: `Teil ${id}`, brand, quantity_available: 3, price: 10,
    })
    asMock(inventoryApi.useInventory).mockReturnValue({
      data: { data: [part('1', 'Bosch'), part('2', 'Mahle')] },
      isFetching: false,
    })
    renderComponent()
    fireEvent.change(screen.getByPlaceholderText(deFinance.purchaseBills.form.searchPartsPlaceholder), {
      target: { value: 'Mahle' },
    })
    return waitFor(() => {
      expect(screen.getByText(deFinance.purchaseBills.form.vendorBrandGroup)).toBeInTheDocument()
      expect(screen.getByText(deFinance.purchaseBills.form.otherPartsGroup)).toBeInTheDocument()
      expect(screen.getByText('SKU-2')).toBeInTheDocument()
      expect(screen.queryByText(deFinance.purchaseBills.form.noMatchingItems)).toBeNull()
    })
  })

  it('searches for a vendor without brands and shows the empty state with free line (AUT-1528)', async () => {
    asMock(vendorApi.useVendor).mockReturnValue({
      data: { id: 'vendor-1', name: 'Vendor One', supportedBrands: [] },
      isLoading: false,
    })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isFetching: false })
    renderComponent()
    fireEvent.change(screen.getByPlaceholderText(deFinance.purchaseBills.form.searchPartsPlaceholder), {
      target: { value: 'Nichts' },
    })
    expect(await screen.findByText(deFinance.purchaseBills.form.noMatchingItems)).toBeInTheDocument()
    expect(asMock(inventoryApi.useInventory).mock.calls.at(-1)?.[1]).toMatchObject({ enabled: true })
  })

  it('adds no free line while the article search is loading', async () => {
    asMock(vendorApi.useVendor).mockReturnValue({
      data: { id: 'vendor-1', name: 'Vendor One', supportedBrands: [{ id: 1, name: 'Bosch' }] },
      isLoading: false,
    })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: undefined, isFetching: true })
    renderComponent()

    const search = screen.getByPlaceholderText(deFinance.purchaseBills.form.searchPartsPlaceholder)
    fireEvent.change(search, { target: { value: 'OF-1234' } })
    await new Promise((resolve) => setTimeout(resolve, 400))
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.queryByText(/als freie Position/)).toBeNull()
  })
})

describe('PurchaseBillForm Cmd+K quick cost (AUT-1527)', () => {
  function Probe() {
    const items = useCurrentRecordActions({ entity: 'purchase_bill', id: 'bill-1' })
    return <ul>{items.map((item) => <li key={item.id}>{item.id}</li>)}</ul>
  }

  function mountForm() {
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
    const tree = (showForm: boolean) => (
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <Probe />
          {showForm && (
            <PurchaseBillForm initialData={mockInitialData as unknown as PurchaseInvoice} onSuccess={vi.fn()} onCancel={vi.fn()} />
          )}
        </QueryClientProvider>
      </MemoryRouter>
    )
    return { tree, ...render(tree(true)) }
  }

  it('publishes the quick costs while the form is mounted and withdraws them when it is gone (booked bill)', async () => {
    const { tree, rerender } = mountForm()
    expect(await screen.findByText('purchaseBill.quickCostDeposit')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)

    rerender(tree(false))
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  })
})

describe('getFreeTextCandidate', () => {
  const settled = {
    searchQuery: ' Fracht ',
    debouncedSearchQuery: 'Fracht',
    isInventoryFetching: false,
    matchCount: 0,
    hasStagedItem: false,
  }

  it('returns the trimmed text once the search settled without a match', () => {
    expect(getFreeTextCandidate(settled)).toBe('Fracht')
  })

  it.each([
    ['debouncing', { debouncedSearchQuery: '' }],
    ['stale debounce', { debouncedSearchQuery: 'Frac' }],
    ['loading', { isInventoryFetching: true }],
    ['article matches', { matchCount: 2 }],
    ['article staged', { hasStagedItem: true }],
    ['blank text', { searchQuery: '  ', debouncedSearchQuery: '' }],
  ])('returns null while %s', (_name, override) => {
    expect(getFreeTextCandidate({ ...settled, ...override })).toBeNull()
  })
})

describe('splitInventoryByBrand (AUT-1528)', () => {
  const item = (id: string, brand: string) => ({ id, brand }) as never
  it('puts vendor brands first and keeps every other hit', () => {
    const result = splitInventoryByBrand([item('a', 'Mahle'), item('b', 'Bosch')], ['Bosch'])
    expect(result.vendorBrandItems).toHaveLength(1)
    expect(result.otherItems).toHaveLength(1)
  })
  it('treats all hits as other items for a vendor without brands', () => {
    const result = splitInventoryByBrand([item('a', 'Mahle')], [])
    expect(result.vendorBrandItems).toHaveLength(0)
    expect(result.otherItems).toHaveLength(1)
  })
})
