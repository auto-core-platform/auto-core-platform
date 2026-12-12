import { describe, expect, it } from 'vitest'
import type { VehicleLedgerEntry, VehicleStockDetail } from '@/api/vehicle-stock'
import { ledgerReceipt } from './stock-ledger'

const vehicle = {
  purchases: [{ id: 'pu1', purchase_number: 'VP-2026-0001', status: 'DONE' }],
  workshop_orders: [{ id: 'wo1', order_number: 'WA-2026-0007', status: 'DONE', purpose: 'STOCK_PREP' }],
  sales: [{ id: 'sa1', sale_number: 'VK-2026-0003', status: 'DONE' }],
} as unknown as VehicleStockDetail
const entry = (over: Partial<VehicleLedgerEntry>) =>
  ({ id: 'e', entry_type: 'PURCHASE', amount: '1', posting_date: '2026-12-01', notes: null, ...over }) as VehicleLedgerEntry

describe('ledgerReceipt (AUT-1699)', () => {
  it('links purchase, workshop order and sale entries to their document number', () => {
    expect(ledgerReceipt(entry({ vehicle_purchase_id: 'pu1' }), vehicle)).toEqual({ to: '/vehicle-stock/purchases/pu1', label: 'VP-2026-0001' })
    expect(ledgerReceipt(entry({ workshop_order_id: 'wo1' }), vehicle)).toEqual({ to: '/workshop/orders/wo1', label: 'WA-2026-0007' })
    expect(ledgerReceipt(entry({ vehicle_sale_id: 'sa1' }), vehicle)).toEqual({ to: '/vehicle-stock/sales/sa1', label: 'VK-2026-0003' })
  })
  it('returns null when no known document is attached', () => {
    expect(ledgerReceipt(entry({}), vehicle)).toBeNull()
    expect(ledgerReceipt(entry({ workshop_order_id: 'gone' }), vehicle)).toBeNull()
  })
})
