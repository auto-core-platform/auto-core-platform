import { render, renderHook, screen, fireEvent, waitFor, within } from '@testing-library/react'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { toast } from 'sonner'
import { vi, describe, it, expect, beforeEach } from 'vitest'

registerGermanUiForTests()
import { useCurrentRecordActions, useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { MemoryRouter } from 'react-router-dom'
import { PurchaseBillForm } from './PurchaseBillForm'
import { getFreeTextCandidate, splitInventoryByBrand } from './hooks/usePurchaseBillForm'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import type { InventoryItem, PurchaseInvoice } from '@/api/types'
import { formattedCurrencyPattern } from '@/test/format-assertions'

vi.mock('./components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/usePurchaseInvoices')
const uploadDocument = vi.hoisted(() => vi.fn())
vi.mock('@/api/purchase-invoice-document', () => ({
  useUploadPurchaseInvoiceDocument: () => ({ mutate: uploadDocument, isPending: false }),
  usePurchaseInvoiceDocumentBlob: () => ({ data: undefined, isError: false, isLoading: false }),
  uploadNewPurchaseInvoiceDocument: vi.fn(),
}))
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
  // Differs from a client calculation (100 + 20 % = 120): the header must show what the server returned.
  total_amount: '100.00',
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
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  const renderComponent = (url = '/purchase-bills/bill-1', onCancel = vi.fn()) => {
    return render(
      <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={queryClient}>
          <PurchaseBillForm initialData={mockInitialData as unknown as PurchaseInvoice} onSuccess={vi.fn()} onCancel={onCancel} />
        </QueryClientProvider>
      </MemoryRouter>
    )
  }

  it('AUT-3274: a saved line of a rent supplier needs no click and the override is saved', async () => {
    const updateMutation = vi.fn().mockResolvedValue({ id: 'bill-1' })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: updateMutation, isPending: false })
    asMock(vendorApi.useVendor).mockReturnValue({
      data: { id: 'vendor-1', name: 'Vendor One', default_cost_type: 'RENT' },
      isLoading: false,
    })
    renderComponent()

    const select = screen.getByRole('combobox', { name: deFinance.purchaseBills.costType.label })
    expect(select).toHaveValue('RENT')
    fireEvent.change(select, { target: { value: 'ENERGY' } })

    await waitFor(
      () => {
        expect(updateMutation).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: expect.objectContaining({ items: [expect.objectContaining({ costType: 'ENERGY' })] }),
          }),
        )
      },
      { timeout: 2000 },
    )
  })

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

  const openDeleteDialog = async () => {
    fireEvent.keyDown(screen.getByRole('button', { name: deFinance.purchaseBills.delete.menu }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: deFinance.purchaseBills.delete.title }))
    return screen.findByRole('alertdialog')
  }

  it('WHEN the draft is deleted from its menu THEN the dialog names it, the bill is deleted and the list opens', async () => {
    const deleteBill = vi.fn().mockResolvedValue('bill-1')
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: deleteBill, isPending: false })
    const onCancel = vi.fn()
    renderComponent('/purchase-bills/bill-1', onCancel)

    const dialog = await openDeleteDialog()
    expect(dialog).toHaveTextContent('INV-001')
    expect(dialog).toHaveTextContent('100,00')
    expect(deleteBill).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.delete }))

    await waitFor(() => expect(deleteBill).toHaveBeenCalledWith('bill-1'))
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1))
  })

  it('WHEN the delete dialog is cancelled THEN nothing is deleted and the draft stays open', async () => {
    const deleteBill = vi.fn()
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: deleteBill, isPending: false })
    const onCancel = vi.fn()
    renderComponent('/purchase-bills/bill-1', onCancel)

    const dialog = await openDeleteDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.cancel }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteBill).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('WHEN deleting fails THEN an error toast shows and the draft stays open', async () => {
    const deleteBill = vi.fn().mockRejectedValue(new Error('boom'))
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: deleteBill, isPending: false })
    const onCancel = vi.fn()
    renderComponent('/purchase-bills/bill-1', onCancel)

    const dialog = await openDeleteDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: deFinance.actions.delete }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deFinance.purchaseBills.list.deleteFailed))
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('WHEN a new bill gets lines and the paper total THEN sums, difference and Skonto show before saving (AUT-3273)', () => {
    asMock(vendorApi.useVendor).mockReturnValue({
      data: { id: 'vendor-1', name: 'Vendor One', skonto_days: 10, skonto_percent: '3' },
      isLoading: false,
    })
    render(
      <MemoryRouter initialEntries={['/purchase-bills/new']}>
        <QueryClientProvider client={queryClient}>
          <PurchaseBillForm initialVendorId="vendor-1" onSuccess={vi.fn()} onCancel={vi.fn()} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    const tile = (label: string) => screen.getByText(label, { selector: 'span' }).parentElement!.parentElement!
    const form = deFinance.purchaseBills.form
    expect(tile(form.summaryTotal)).toHaveTextContent('–')

    fireEvent.click(screen.getByRole('button', { name: form.quickCost.freight }))
    fireEvent.change(screen.getByRole('textbox', { name: deFinance.columns.unitCost }), { target: { value: '344' } })

    expect(tile(form.summaryItems)).toHaveTextContent(formattedCurrencyPattern(344))
    expect(tile(form.summaryTax)).toHaveTextContent(formattedCurrencyPattern(68.8))
    expect(tile(form.summaryTotal)).toHaveTextContent(formattedCurrencyPattern(412.8))
    expect(screen.getByTestId('bill-difference-tile')).toHaveTextContent('–')
    expect(screen.getByText(/Skonto bis/)).toHaveTextContent(formattedCurrencyPattern(12.38))

    fireEvent.change(screen.getByLabelText(form.documentTotal), { target: { value: '412,80' } })

    expect(screen.getByTestId('bill-difference-tile')).toHaveTextContent(formattedCurrencyPattern(0))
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
    expect(within(taxCard as HTMLElement).getByText(formattedCurrencyPattern(0))).toBeInTheDocument()
    expect(within(totalCard as HTMLElement).getByText(formattedCurrencyPattern(100))).toBeInTheDocument()
  })

  it.each(['0.00', '-36.00'])('disables posting with the reason under the button when the total is %s (AUT-2571)', (total) => {
    render(
      <MemoryRouter initialEntries={['/purchase-bills/bill-1']}>
        <QueryClientProvider client={queryClient}>
          <PurchaseBillForm
            initialData={{ ...mockInitialData, total_amount: total } as unknown as PurchaseInvoice}
            onSuccess={vi.fn()}
            onCancel={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    )

    const postButton = screen.getByRole('button', { name: deFinance.actions.postBill })
    expect(postButton).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.purchaseBills.form.postDisabledTotal)
    expect(postButton).toHaveAttribute('aria-describedby', 'post-bill-disabled-reason')
  })

  it('keeps posting enabled and shows no reason while the total is positive (AUT-2571)', () => {
    renderComponent()

    expect(screen.getByRole('button', { name: deFinance.actions.postBill })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })

  it('AUT-3268: blocks posting, button and Cmd+K, until waiting photos are uploaded', async () => {
    uploadDocument.mockImplementation((_files, options) => options.onSuccess())
    renderComponent()
    const palette = renderHook(() => useMountedPageActions())
    const paletteOffersPost = () => palette.result.current.some((item) => item.id === 'purchaseInvoice.postDraft')
    const postButton = screen.getByRole('button', { name: deFinance.actions.postBill })
    expect(paletteOffersPost()).toBe(true)

    const photos = ['a.jpg', 'b.jpg'].map((name) => new File(['x'], name, { type: 'image/jpeg' }))
    fireEvent.change(screen.getByTestId('purchase-bill-document-input'), { target: { files: photos } })

    await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.purchaseBills.form.documentWaiting))
    expect(postButton).toBeDisabled()
    expect(paletteOffersPost()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: deFinance.purchaseBills.document.upload }))

    await waitFor(() => expect(postButton).toBeEnabled())
    expect(uploadDocument).toHaveBeenCalledWith(photos, expect.anything())
    expect(paletteOffersPost()).toBe(true)
  })

  it('AUT-3268: blocks posting while a photo is still being processed', async () => {
    let finish = () => {}
    vi.stubGlobal('createImageBitmap', () => new Promise((_resolve, reject) => { finish = () => reject(new Error('not decodable')) }))
    renderComponent()
    const postButton = screen.getByRole('button', { name: deFinance.actions.postBill })

    fireEvent.change(screen.getByTestId('purchase-bill-document-input'), {
      target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
    })

    await waitFor(() => expect(postButton).toBeDisabled())
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.purchaseBills.form.documentBusy)
    finish()
    await waitFor(() => expect(postButton).toBeEnabled())
    vi.unstubAllGlobals()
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

  it('starts the article search for a vendor without brands (AUT-1528)', async () => {
    asMock(vendorApi.useVendor).mockReturnValue({
      data: { id: 'vendor-1', name: 'Vendor One', supportedBrands: [] },
      isLoading: false,
    })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isFetching: false })
    renderComponent()
    fireEvent.change(screen.getByPlaceholderText(deFinance.purchaseBills.form.searchPartsPlaceholder), {
      target: { value: 'Nichts' },
    })
    await waitFor(() =>
      expect(asMock(inventoryApi.useInventory).mock.calls.at(-1)?.[1]).toMatchObject({ enabled: true }),
    )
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
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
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
    expect(screen.getAllByRole('listitem')).toHaveLength(7)
    expect(screen.getByText('purchaseInvoice.deleteDraft')).toBeInTheDocument()
    expect(screen.getByText('purchaseInvoice.hold')).toBeInTheDocument()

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
  const item = (id: string, brand: string) => ({ id, brand }) as InventoryItem
  it('puts vendor brands first and keeps every other hit', () => {
    const result = splitInventoryByBrand([item('a', 'Mahle'), item('b', 'Bosch')], ['Bosch'])
    expect(result.vendorBrandItems.map((i) => i.id)).toEqual(['b'])
    expect(result.otherItems.map((i) => i.id)).toEqual(['a'])
  })
  it('treats all hits as other items for a vendor without brands', () => {
    const result = splitInventoryByBrand([item('a', 'Mahle')], [])
    expect(result.vendorBrandItems).toEqual([])
    expect(result.otherItems.map((i) => i.id)).toEqual(['a'])
  })
})
