import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import * as inventoryApi from '@/api/inventory'
import type { PurchaseInvoice } from '@/api/types'
import * as postingLockApi from '@/api/usePostingLock'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../../locales/de/finance.json'
import { PurchaseBillForm } from '../PurchaseBillForm'
import { receipt } from './receipt.fixture'

registerGermanUiForTests()

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('../components/PurchaseBillLegalEntityField', () => ({
  PurchaseBillLegalEntityField: () => null,
  PurchaseBillLegalEntityAssign: () => null,
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/usePostingLock')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>
const eInvoice = de.purchaseBills.eInvoice
const post = vi.fn()

function linkedDraft(kind: string, line: object = {}) {
  return {
    id: 'bill-1',
    vendor_id: 'vendor-1',
    vendor_invoice_number: 'RE-4302',
    invoice_date: '2026-12-01',
    due_date: '2026-12-31',
    status: 'DRAFT',
    total_amount: '120.00',
    supplier_e_invoice_receipt_id: 'receipt-1',
    e_invoice: { receipt_id: 'receipt-1', file_total: '122.00', difference: '2.00', difference_kind: kind, bank_mismatch: null },
    lines: [
      {
        id: 'line-1',
        description: 'Ölfilter',
        quantity: '1',
        unit_price: '100',
        tax_rate: '20',
        tax_code: 'DOMESTIC',
        e_invoice_line_no: 1,
        assignment_open: false,
        ...line,
      },
    ],
  } as unknown as PurchaseInvoice
}

function mount(draft: PurchaseInvoice, readSaved: () => Promise<PurchaseInvoice> = async () => draft) {
  asMock(purchaseApi.purchaseInvoiceDetailQueryOptions).mockReturnValue({ queryFn: readSaved })
  render(
    <MemoryRouter initialEntries={['/purchase-bills/bill-1']}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PurchaseBillForm initialData={draft} onSuccess={vi.fn()} onCancel={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

async function openPostDialog() {
  fireEvent.click(screen.getByRole('button', { name: de.actions.postBill }))
  return within(await screen.findByRole('alertdialog'))
}

describe('bill form of a draft with an e-invoice (AUT-4302)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // No access to the file: the bill itself still carries the totals.
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response('{}', { status: 404 }))
    asMock(postingLockApi.usePostingLock).mockReturnValue({ lockDay: null, lockedUntil: null, closingUntil: null })
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendors).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: { id: 'vendor-1', name: 'Teile Beispiel GmbH' }, isLoading: false })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isLoading: false })
    asMock(purchaseApi.useCreatePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useUpdatePurchaseInvoice).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ id: 'bill-1' }),
      isPending: false,
    })
    asMock(purchaseApi.usePostPurchaseInvoice).mockReturnValue({ mutateAsync: post, isPending: false })
    asMock(purchaseApi.useReturnPurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    asMock(purchaseApi.useDeletePurchaseInvoiceLine).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })

  it('WHEN the draft opens THEN what the file fixes is locked and its total stands next to ours', () => {
    mount(linkedDraft('REASON_REQUIRED'))

    expect(document.getElementById('vendor-combobox')).toBeDisabled()
    expect(screen.getByLabelText(de.purchaseBills.form.vendorBillNumber)).toBeDisabled()
    expect(screen.queryByPlaceholderText(de.purchaseBills.form.filterReceipts)).not.toBeInTheDocument()
    const card = screen.getByTestId('purchase-bill-e-invoice')
    expect(card).toHaveTextContent(/122,00/)
    expect(card).toHaveTextContent(/120,00/)
  })

  it('WHEN the file can be read THEN its check status and the original stand in the card', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      url === '/api/supplier-e-invoices/receipt-1'
        ? new Response(JSON.stringify(receipt({})))
        : new Response('{}', { status: 404 }),
    )
    mount(linkedDraft('NONE'))

    const card = within(screen.getByTestId('purchase-bill-e-invoice'))
    expect(await card.findByText(eInvoice.status.VALID)).toBeInTheDocument()
    expect(card.getByRole('button', { name: eInvoice.actions.original })).toBeEnabled()
  })

  it.each([
    ['a PDF with XML', 'application/pdf', [ids.supplierEInvoiceDownloadOriginal, ids.supplierEInvoiceDownloadXml]],
    ['XML itself', 'application/xml', [ids.supplierEInvoiceDownloadOriginal]],
  ] as const)('WHEN the file is %s THEN Cmd+K offers its downloads for the open bill', async (_, mediaType, offered) => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      url === '/api/supplier-e-invoices/receipt-1'
        ? new Response(JSON.stringify(receipt({ mediaType })))
        : new Response('{}', { status: 404 }),
    )
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'purchase_bill', id: 'bill-1' }))
    mount(linkedDraft('NONE'))
    const downloads = () => palette.result.current.filter((item) => item.id.startsWith('supplierEInvoice.'))

    await waitFor(() => expect(downloads().map((item) => item.id)).toEqual(offered))
    expect(downloads()[0]?.description).toBe('RE-4302')
  })

  it('WHEN a line has no order decision THEN the post button names it', () => {
    mount(linkedDraft('NONE', { assignment_open: true }))

    expect(screen.getByRole('button', { name: de.actions.postBill })).toBeDisabled()
    expect(screen.getAllByText('Noch 1 Position ohne Zuordnung').length).toBeGreaterThan(0)
  })

  it('WHEN quantity, price and tax differ THEN each difference stands at the line', async () => {
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({
      data: [
        {
          purchaseOrderItemId: 'poi-1',
          purchaseOrderId: 'po-1',
          purchaseOrderNumber: 'BO-4302',
          siteName: null,
          catalogItemId: 'part-1',
          catalogItemName: 'Ölfilter',
          quantityReceived: 4,
          quantityInvoiced: 0,
          quantityPending: 4,
          quantityAwaited: 1,
          lastUnitCost: 90,
          priceEstimated: false,
          deliveryNoteNumbers: [],
          quantityBilledElsewhere: 0,
          deliveries: [],
          unit: 'pcs',
        },
      ],
      isLoading: false,
    })
    const compared = {
      lineNo: 1,
      reason: null,
      candidateItemIds: [],
      fileQuantity: '5',
      fileUnitCode: 'H87',
      fileNetAmount: '500.00',
      tax: { fileCode: 'DOMESTIC', fileRate: '20', expectedCode: 'INTRA_COMMUNITY', expectedRate: '0' },
    }
    vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
      String(url).endsWith('/receipt-1/comparison')
        ? new Response(JSON.stringify({ lines: [compared] }))
        : new Response('{}', { status: 404 }),
    )
    mount(
      linkedDraft('NONE', {
        quantity: '5',
        purchase_order_item_id: 'poi-1',
        purchase_order_item: { unit_cost: '90', purchase_order: { id: 'po-1', order_number: 'BO-4302' } },
      }),
    )

    expect(await screen.findByTestId('e-invoice-tax-note')).toHaveTextContent(de.purchaseBills.taxCode.INTRA_COMMUNITY)
    expect(screen.getByTestId('not-delivered')).toHaveTextContent('1')
    expect(screen.getByTestId('price-deviation')).toHaveTextContent(/10,00/)
  })

  it('WHEN the draft is deleted THEN the dialog says that the original file is kept', async () => {
    mount(linkedDraft('NONE'))
    fireEvent.keyDown(screen.getByRole('button', { name: de.purchaseBills.delete.menu }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: de.purchaseBills.delete.title }))

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(eInvoice.deleteKeepsFile)
  })

  it('WHEN the total differs from the file THEN the bill is posted with the reason', async () => {
    mount(linkedDraft('REASON_REQUIRED'))
    const dialog = await openPostDialog()

    fireEvent.change(await dialog.findByLabelText(eInvoice.post.reasonLabel), { target: { value: 'Rabatt' } })
    fireEvent.click(dialog.getByRole('button', { name: de.actions.postBill }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'bill-1', acknowledgeTotalDifference: true, totalDifferenceReason: 'Rabatt' }),
      ),
    )
  })

  it('WHEN the saved state cannot be read THEN posting stays blocked', async () => {
    mount(linkedDraft('NONE'), async () => {
      throw new Error('offline')
    })
    const dialog = await openPostDialog()

    expect(await dialog.findByText(eInvoice.post.notLoaded)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: de.actions.postBill })).toBeDisabled()
  })
})
