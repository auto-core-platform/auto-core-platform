import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UnbilledReceiptItem } from '@/api/types'
import { formattedCurrencyPattern } from '@/test/format-assertions'
import { groupReceiptSummaries } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'
import { PurchaseBillReceiptPicker } from './PurchaseBillReceiptPicker'

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})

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
  quantityBilledElsewhere: 0,
  deliveries: [{ receivedOn: '2026-11-28', deliveryNoteNumber: null, quantity: 1 }],
  unit: 'pcs',
  ...change,
})

function renderPicker(items: UnbilledReceiptItem[], change: Partial<PurchaseBillFormModel> = {}) {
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
    deliveredUntil: '',
    setDeliveredUntil: vi.fn(),
    hasOpenDeliveries: true,
    takeAllDeliveries: vi.fn(),
    documentTotal: '',
    totals: null,
    totalDifference: null,
    ...change,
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

describe('PurchaseBillReceiptPicker deliveries (AUT-4880)', () => {
  it('shows the days of the deliveries and marks goods without one', () => {
    renderPicker([item({}), item({ purchaseOrderItemId: 'poi-2', purchaseOrderId: 'po-2', purchaseOrderNumber: 'PO-2', deliveries: [] })])

    expect(screen.getByRole('checkbox', { name: /PO-1.*Geliefert am 28\.11\.2026/ })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /PO-2.*Lieferdatum unbekannt/ })).toBeInTheDocument()
    expect(screen.getAllByText('Lieferdatum unbekannt')).toHaveLength(1)
  })

  it('keeps sum, paper total and difference next to the entries', () => {
    renderPicker([item({})], {
      documentTotal: '120,00',
      totals: { subtotal: 90, taxTotal: 18, grandTotal: 108 },
      totalDifference: 12,
    })

    const bar = screen.getByTestId('bill-receipt-sum')
    expect(bar).toHaveTextContent(formattedCurrencyPattern(108))
    expect(bar).toHaveTextContent(formattedCurrencyPattern(120))
    expect(bar).toHaveTextContent(formattedCurrencyPattern(12))
  })

  it('says why "take all" is disabled when nothing is left', () => {
    renderPicker([item({})], { hasOpenDeliveries: false })

    const button = screen.getByRole('button', { name: 'Alle übernehmen' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('Keine weitere Lieferung mit Datum zu übernehmen.')
  })
})
