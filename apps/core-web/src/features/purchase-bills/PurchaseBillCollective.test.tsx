import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import type { PurchaseInvoice, UnbilledReceiptItem } from '@/api/types'
import * as inventoryApi from '@/api/inventory'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PurchaseBillForm } from './PurchaseBillForm'

registerGermanUiForTests()

vi.mock('./components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/purchase-invoice-document', () => ({
  useUploadPurchaseInvoiceDocument: () => ({ mutate: vi.fn(), isPending: false }),
  usePurchaseInvoiceDocumentBlob: () => ({ data: undefined, isError: false, isLoading: false }),
  uploadNewPurchaseInvoiceDocument: vi.fn(),
}))
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const FORM = deFinance.purchaseBills.form
const NOVEMBER = '2026-11-28'
const DECEMBER = '2026-12-03'

type Delivery = UnbilledReceiptItem['deliveries'][number]
const delivery = (receivedOn: string, quantity: number, deliveryNoteNumber: string | null = null): Delivery => ({
  receivedOn,
  quantity,
  deliveryNoteNumber,
})

const orderNumber = (order: number) => `PO-${String(order).padStart(3, '0')}`

/** One line of an order; everything delivered with a day unless `change` says otherwise. */
function goods(order: number, deliveries: Delivery[], change: Partial<UnbilledReceiptItem> = {}): UnbilledReceiptItem {
  const received = deliveries.reduce((sum, { quantity }) => sum + quantity, 0)
  return {
    purchaseOrderItemId: `poi-${order}`,
    purchaseOrderId: `po-${order}`,
    purchaseOrderNumber: orderNumber(order),
    siteName: 'Standort Wien',
    catalogItemId: `cat-${order}`,
    catalogItemName: `Teil ${order}`,
    quantityReceived: received,
    quantityInvoiced: 0,
    quantityBilledElsewhere: 0,
    quantityPending: received,
    quantityAwaited: 0,
    lastUnitCost: 10,
    priceEstimated: false,
    deliveryNoteNumbers: deliveries.flatMap((row) => row.deliveryNoteNumber ?? []),
    deliveries,
    unit: 'pcs',
    ...change,
  }
}

const TWO_DELIVERIES = goods(1, [delivery(NOVEMBER, 6, 'LS-1'), delivery(DECEMBER, 4, 'LS-2')])
const ONLY_ORDERED = goods(3, [], { quantityAwaited: 5 })
const UNDATED = goods(4, [], { quantityReceived: 2, quantityPending: 2 })
const OFFERS = [TWO_DELIVERIES, goods(2, [delivery(NOVEMBER, 3, 'LS-3')]), ONLY_ORDERED, UNDATED, goods(5, [delivery(DECEMBER, 7, 'LS-5')])]

const savedLine = (order: number, quantity: string, unitPrice = '10') => ({
  id: `line-${order}`,
  purchase_order_item_id: `poi-${order}`,
  purchase_order_item: { unit_cost: '10', purchase_order: { id: `po-${order}`, order_number: orderNumber(order) } },
  description: `Teil ${order}`,
  quantity,
  unit_price: unitPrice,
  tax_rate: 20,
})

function openDraft(offers: UnbilledReceiptItem[], lines: ReturnType<typeof savedLine>[] = []) {
  const save = vi.fn().mockResolvedValue({ id: 'bill-1' })
  asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: offers, isLoading: false, isSuccess: true })
  asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({ mutateAsync: save, isPending: false })
  const draft = {
    id: 'bill-1',
    vendor_id: 'vendor-1',
    vendor_invoice_number: 'SR-2026-12',
    invoice_date: '2026-12-05',
    due_date: '2027-01-04',
    status: 'DRAFT',
    total_amount: '0.00',
    lines,
  } as unknown as PurchaseInvoice
  render(
    <MemoryRouter initialEntries={['/purchase-bills/bill-1']}>
      <QueryClientProvider client={new QueryClient()}>
        <PurchaseBillForm initialData={draft} onSuccess={vi.fn()} onCancel={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return save
}

/** Order lines and quantities of the latest save. */
const savedQuantities = (save: ReturnType<typeof vi.fn>) =>
  (save.mock.lastCall![0].payload.items as Array<{ purchaseOrderItemId: string; quantity: number }>).map(
    ({ purchaseOrderItemId, quantity }) => [purchaseOrderItemId, quantity],
  )

const setDay = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: FORM.deliveredUntil }), { target: { value } })
const takeAll = () => screen.getByRole('button', { name: FORM.takeAllDeliveries })
const entry = (order: number) => screen.queryByRole('checkbox', { name: new RegExp(orderNumber(order)) })

describe('Collective supplier bill (AUT-4880)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [{ id: 'vendor-1', name: 'Vendor One' }] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Vendor One' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    for (const mutation of [
      purchaseApi.useCreatePurchaseInvoice,
      purchaseApi.usePostPurchaseInvoice,
      purchaseApi.useDeletePurchaseInvoiceLine,
      purchaseApi.useDeletePurchaseInvoice,
    ]) {
      asMock(mutation).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    }
  })

  it('WHEN a day is set THEN only orders delivered up to it are offered, and "take all" takes their dated goods', async () => {
    const save = openDraft(OFFERS)

    setDay('30.11.2026')

    expect(entry(1)).toHaveAccessibleName(/6 Stk\. offen.*LS-1.*28\.11\.2026/)
    expect(entry(1)).not.toHaveAccessibleName(/LS-2|03\.12\.2026/)
    expect(entry(2)).toBeInTheDocument()
    expect(entry(3)).not.toBeInTheDocument()
    expect(entry(4)).toHaveAccessibleName(new RegExp(FORM.receiptDateUnknown))
    expect(entry(5)).not.toBeInTheDocument()

    fireEvent.click(takeAll())

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(savedQuantities(save)).toEqual([
      ['poi-1', 6],
      ['poi-2', 3],
    ])
    expect(entry(4)).not.toBeChecked()
    expect(takeAll()).toBeDisabled()
    expect(takeAll()).toHaveAccessibleDescription(FORM.takeAllDisabled)
  })

  it('WHEN no day is set THEN "take all" takes everything with a day, but no ordered or undated goods', async () => {
    const save = openDraft(OFFERS)

    fireEvent.click(takeAll())

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(savedQuantities(save)).toEqual([
      ['poi-1', 10],
      ['poi-2', 3],
      ['poi-5', 7],
    ])
  })

  it('WHEN a delivery note is typed as well THEN "take all", also in Cmd+K, follows both filters', async () => {
    const save = openDraft(OFFERS)
    const palette = renderHook(() => useMountedPageActions())
    expect(palette.result.current.map((action) => action.id)).toContain('purchaseBill.takeAllDeliveries')
    const filter = screen.getByPlaceholderText(FORM.filterReceipts)

    setDay('30.11.2026')
    // The delivery of December is not on offer, so its note finds nothing.
    fireEvent.change(filter, { target: { value: 'ls-2' } })
    expect(entry(1)).not.toBeInTheDocument()
    expect(takeAll()).toBeDisabled()

    fireEvent.change(filter, { target: { value: 'ls-3' } })
    fireEvent.click(takeAll())

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(savedQuantities(save)).toEqual([['poi-2', 3]])
  })

  it('WHEN an order number is typed as well THEN only that order is shown and taken, if it was delivered up to the day', async () => {
    const save = openDraft(OFFERS)
    const filter = screen.getByPlaceholderText(FORM.filterReceipts)

    setDay('30.11.2026')
    fireEvent.change(filter, { target: { value: 'po-005' } })
    expect(screen.queryAllByRole('checkbox')).toEqual([])
    expect(takeAll()).toBeDisabled()

    fireEvent.change(filter, { target: { value: 'po-002' } })
    expect(screen.getAllByRole('checkbox')).toEqual([entry(2)])
    fireEvent.click(takeAll())

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(savedQuantities(save)).toEqual([['poi-2', 3]])
  })

  it.each(['', '30.11.2026'])('WHEN the day "%s" is changed to one that does not exist THEN nothing can be taken until it is corrected', (before) => {
    openDraft(OFFERS)
    if (before) setDay(before)
    expect(takeAll()).toBeEnabled()

    setDay('31.11.2026')

    expect(takeAll()).toBeDisabled()
    expect(takeAll()).toHaveAccessibleDescription(FORM.deliveredUntilInvalid)
    expect(entry(1)).toBeDisabled()

    setDay('30.11.2026')
    expect(takeAll()).toBeEnabled()
    expect(entry(1)).toBeEnabled()
  })

  it('WHEN an order on the bill also has goods without a delivery day THEN they are added alone and its changed line stays', async () => {
    const undated = goods(1, [], { purchaseOrderItemId: 'poi-1b', quantityReceived: 2, quantityPending: 2 })
    const save = openDraft([TWO_DELIVERIES, undated], [savedLine(1, '5')])
    expect(takeAll()).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: FORM.addUndated_one.replace('{{count}}', '1') }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(savedQuantities(save)).toEqual([
      ['poi-1', 5],
      ['poi-1b', 2],
    ])
    expect(entry(1)).toBeChecked()
  })

  it('WHEN a saved draft is opened again THEN its own goods are offered with the right quantity, and its order stays listed', async () => {
    const save = openDraft(OFFERS, [savedLine(1, '6')])

    setDay('01.11.2026')
    expect(entry(1)).toBeChecked()
    expect(entry(2)).not.toBeInTheDocument()

    setDay('30.11.2026')
    fireEvent.click(entry(1)!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    fireEvent.click(entry(1)!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(savedQuantities(save)).toEqual([['poi-1', 6]])

    setDay('')
    fireEvent.click(entry(1)!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3))
    fireEvent.click(entry(1)!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(4))
    expect(savedQuantities(save)).toEqual([['poi-1', 10]])
  })

  it('WHEN 300 lines of 60 orders are taken at once THEN one save goes out and a changed line stays as it is', async () => {
    const offers = Array.from({ length: 300 }, (_, index) => {
      const order = Math.floor(index / 5) + 1
      return goods(order, [delivery(NOVEMBER, 2, `LS-${order}`)], { purchaseOrderItemId: `poi-${index + 1}` })
    })
    const save = openDraft(offers, [savedLine(1, '1', '9')])
    expect(screen.getAllByRole('checkbox')).toHaveLength(60)

    fireEvent.click(takeAll())

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 10_000 })
    const { items } = save.mock.lastCall![0].payload
    expect(items).toHaveLength(300)
    expect(items[0]).toMatchObject({ purchaseOrderItemId: 'poi-1', quantity: 1, unitPrice: 9 })
    expect(screen.getAllByDisplayValue(/^Teil /)).toHaveLength(300)

    // Longer than the autosave delay: no second save follows.
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(save).toHaveBeenCalledTimes(1)
  }, 60_000)
})
