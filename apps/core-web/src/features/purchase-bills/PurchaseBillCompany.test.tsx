import { render, renderHook, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import * as vendorApi from '@/api/vendors'
import * as inventoryApi from '@/api/inventory'
import { PurchaseBillForeignLines } from './components/PurchaseBillForeignLines'
import { PurchaseBillReceiptPicker } from './components/PurchaseBillReceiptPicker'
import { usePurchaseBillVendorData } from './hooks/usePurchaseBillForm'
import { setLegalEntityChoice } from './legal-entity-choice'
import type { PurchaseBillFormModel } from './form-model'

registerGermanUiForTests()

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/vendors')
vi.mock('@/api/inventory')

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>

const receipt = (id: string, siteName: string | null) => ({
  id: `po-${id}`,
  number: `PO-${id}`,
  siteName,
  lineCount: 1,
  pendingQuantity: 1,
  pendingAmount: 10,
  units: ['pcs'],
  deliveryNoteNumbers: [],
  deliveryDates: [],
  hasUndatedGoods: false,
  hasOffer: true,
  priceEstimated: false,
})

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)

const formWith = (overrides: Record<string, unknown>) =>
  ({
    vendorId: 'vendor-1',
    receiptSummaries: [],
    filteredReceiptSummaries: [],
    unbilledItems: [],
    selectedReceiptIds: [],
    lines: [],
    receiptFilter: '',
    isUnbilledLoading: false,
    isUnbilledLoaded: true,
    ...overrides,
  }) as unknown as PurchaseBillFormModel

describe('Supplier bill: company of the receipts (AUT-4592)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setLegalEntityChoice('')
    asMock(purchaseApi.useUnbilledReceipts).mockReturnValue({ data: [], isLoading: false })
    asMock(vendorApi.useVendor).mockReturnValue({ data: undefined })
    asMock(inventoryApi.useInventory).mockReturnValue({ data: { data: [] }, isFetching: false })
  })

  it('WHEN receipts are offered THEN each shows its site, and an order without a site is marked', () => {
    const receipts = [receipt('1', 'Standort Wien'), receipt('2', null)]
    render(<PurchaseBillReceiptPicker form={formWith({ receiptSummaries: receipts, filteredReceiptSummaries: receipts })} />)

    expect(screen.getByRole('checkbox', { name: /PO-1.*Standort Wien/ })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: new RegExp(`PO-2.*${deFinance.purchaseBills.form.receiptNoSite}`) })).toBeInTheDocument()
  })

  it('WHEN the company no longer fits a line THEN the line is named', () => {
    const lines = [
      { tempId: 'a', purchaseOrderItemId: 'own', description: 'Ölfilter', receiptNumber: 'PO-1' },
      { tempId: 'b', purchaseOrderItemId: 'foreign', description: 'Bremsscheibe', receiptNumber: 'PO-2' },
      { tempId: 'c', description: 'Fracht' },
    ]
    render(<PurchaseBillForeignLines form={formWith({ lines, unbilledItems: [{ purchaseOrderItemId: 'own' }] })} />)

    expect(screen.getByRole('status')).toHaveTextContent('Passt nicht zur Firma: Bremsscheibe (PO-2)')
    expect(screen.getByRole('status')).not.toHaveTextContent('Ölfilter')
  })

  it('WHEN the receipts are not loaded yet or all lines fit THEN nothing is named', () => {
    const lines = [{ tempId: 'a', purchaseOrderItemId: 'own', description: 'Ölfilter' }]
    const { rerender } = render(<PurchaseBillForeignLines form={formWith({ lines, isUnbilledLoaded: false })} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    rerender(<PurchaseBillForeignLines form={formWith({ lines, unbilledItems: [{ purchaseOrderItemId: 'own' }] })} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('WHEN the draft is being created THEN its just billed receipts are not called foreign', () => {
    const lines = [{ tempId: 'a', purchaseOrderItemId: 'billed', description: 'Ölfilter' }]
    render(<PurchaseBillForeignLines form={formWith({ lines, isCreating: true })} />)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('WHEN a new bill has a picked company THEN its receipts are asked for; a saved bill leaves it to the server', () => {
    setLegalEntityChoice('le-b')
    renderHook(() => usePurchaseBillVendorData('vendor-1', undefined, '', ''), { wrapper })
    expect(purchaseApi.useUnbilledReceipts).toHaveBeenLastCalledWith('vendor-1', undefined, { legalEntityId: 'le-b' })

    renderHook(() => usePurchaseBillVendorData('vendor-1', 'bill-1', '', ''), { wrapper })
    expect(purchaseApi.useUnbilledReceipts).toHaveBeenLastCalledWith('vendor-1', 'bill-1', { legalEntityId: undefined })
  })
})
