import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UnbilledReceiptItem } from '@/api/types'
import { groupReceiptSummaries } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'
import { PurchaseBillReceiptPicker } from './PurchaseBillReceiptPicker'

const item = (change: Partial<UnbilledReceiptItem>): UnbilledReceiptItem => ({
  purchaseOrderItemId: 'poi-1',
  purchaseOrderId: 'po-1',
  purchaseOrderNumber: 'PO-1',
  siteName: null,
  catalogItemId: 'cat-1',
  catalogItemName: 'Hose',
  quantityReceived: 1,
  quantityInvoiced: 0,
  quantityPending: 1,
  quantityAwaited: 0,
  lastUnitCost: 8,
  priceEstimated: false,
  deliveryNoteNumbers: [],
  unit: 'pcs',
  ...change,
})

function renderPicker(items: UnbilledReceiptItem[]) {
  const receiptSummaries = groupReceiptSummaries(items)
  const form = {
    vendorId: 'vendor-1',
    unbilledItems: items,
    isUnbilledLoading: false,
    receiptSummaries,
    filteredReceiptSummaries: receiptSummaries,
    receiptFilter: '',
    setReceiptFilter: vi.fn(),
    selectedReceiptIds: [],
    lines: [],
    toggleReceiptSelection: vi.fn(),
  } as unknown as PurchaseBillFormModel
  return render(<PurchaseBillReceiptPicker form={form} />)
}

describe('PurchaseBillReceiptPicker delivery notes (AUT-4595)', () => {
  it('offers the receipt with its delivery note and marks an estimated price', () => {
    renderPicker([item({ deliveryNoteNumbers: ['LS-4711'], priceEstimated: true })])
    expect(screen.getByText('Lieferschein LS-4711')).toBeInTheDocument()
    expect(screen.getByText('Preis geschätzt – laut Rechnung eingeben')).toBeInTheDocument()
  })

  it('shows neither line for an order without a delivery note and with a price', () => {
    renderPicker([item({})])
    expect(screen.queryByText(/Lieferschein/)).not.toBeInTheDocument()
    expect(screen.queryByText(/geschätzt/)).not.toBeInTheDocument()
  })
})
