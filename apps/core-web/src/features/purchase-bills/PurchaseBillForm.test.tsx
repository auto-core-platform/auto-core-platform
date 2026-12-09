import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { vi, describe, it, expect, beforeEach } from 'vitest'

registerGermanUiForTests()
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { MemoryRouter } from 'react-router-dom'
import { PurchaseBillForm } from './PurchaseBillForm'
import { getFreeTextCandidate } from './hooks/usePurchaseBillForm'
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

describe('PurchaseBillForm document total (AUT-1534)', () => {
  const setup = (documentTotal: string | null) => {
    const updateMutation = vi.fn().mockResolvedValue({ id: 'bill-1' })
    const postMutation = vi.fn().mockResolvedValue({ id: 'bill-1' })
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: postMutation })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <PurchaseBillForm
            initialData={{ ...mockInitialData, document_total: documentTotal } as unknown as PurchaseInvoice}
            onSuccess={vi.fn()}
            onCancel={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    return { updateMutation, postMutation }
  }

  const differenceTile = () => screen.getByTestId('bill-difference-tile')
  const openPostDialog = () =>
    fireEvent.click(screen.getAllByRole('button', { name: deFinance.actions.postBill })[0])

  it('shows the saved document total and a dash while it is empty', () => {
    setup(null)
    expect(screen.getByLabelText(deFinance.purchaseBills.form.documentTotal)).toHaveValue('')
    expect(differenceTile()).toHaveTextContent('–')
  })

  it('updates the difference live and saves the document total', async () => {
    const { updateMutation } = setup('120.00')
    expect(within(differenceTile()).getByText(formattedCurrencyPattern(0))).toBeInTheDocument()
    expect(differenceTile().className).toContain('text-success')

    fireEvent.change(screen.getByLabelText(deFinance.purchaseBills.form.documentTotal), {
      target: { value: '140' },
    })
    expect(within(differenceTile()).getByText(formattedCurrencyPattern(20))).toBeInTheDocument()
    expect(differenceTile().className).toContain('text-destructive')
    await waitFor(() => {
      expect(updateMutation).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ documentTotal: 140 }) }),
      )
    }, { timeout: 2000 })
  })

  it('posts a matching bill after the plain confirmation without acknowledgement', async () => {
    const { postMutation } = setup('120.00')
    openPostDialog()
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(deFinance.purchaseBills.form.postConfirmDescription)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.postBill }))
    await waitFor(() => {
      expect(postMutation).toHaveBeenCalledWith({ id: 'bill-1', acknowledgeTotalDifference: false })
    })
  })

  it('asks for confirmation with the difference and posts only with acknowledgement', async () => {
    const { postMutation } = setup('140.00')
    openPostDialog()
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/weicht um .* vom Beleg ab/)).toBeInTheDocument()
    expect(postMutation).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.purchaseBills.form.postAnyway }))
    await waitFor(() => {
      expect(postMutation).toHaveBeenCalledWith({ id: 'bill-1', acknowledgeTotalDifference: true })
    })
  })

  it('does not post when the user cancels the difference confirmation', async () => {
    const { postMutation } = setup('140.00')
    openPostDialog()
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.cancel }))
    expect(postMutation).not.toHaveBeenCalled()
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
