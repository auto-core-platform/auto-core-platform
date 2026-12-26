import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import { useBillReceipts } from './useBillReceipts'

vi.mock('@/api/usePurchaseInvoices')

const line = (purchaseOrderItemId: string, deliveryNoteNumber: string) => ({
  purchaseOrderItemId,
  purchaseOrderId: 'po-a',
  purchaseOrderNumber: 'PO-1',
  siteName: null,
  quantityPending: 1,
  lastUnitCost: 5,
  unit: 'pcs',
  deliveryNoteNumbers: [deliveryNoteNumber],
})

describe('useBillReceipts search (AUT-4595)', () => {
  it('finds an order by the delivery note of its second line', () => {
    vi.mocked(purchaseApi.useUnbilledReceipts).mockReturnValue({
      data: [line('1', 'LS-A'), line('2', 'LS-B')],
      isLoading: false,
      isSuccess: true,
    } as unknown as ReturnType<typeof purchaseApi.useUnbilledReceipts>)

    const found = renderHook(() => useBillReceipts('vendor-1', undefined, 'ls-b'))
    expect(found.result.current.filteredReceiptSummaries.map((r) => r.number)).toEqual(['PO-1'])
    const none = renderHook(() => useBillReceipts('vendor-1', undefined, 'ls-c'))
    expect(none.result.current.filteredReceiptSummaries).toEqual([])
  })
})
