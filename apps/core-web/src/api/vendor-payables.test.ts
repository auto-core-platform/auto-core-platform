import { describe, expect, it, vi } from 'vitest'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'
import { vendorKeys } from './vendor-keys'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

describe('vendor payables query keys (AUT-1841)', () => {
  it('sit under the purchase-bill prefix so every bill mutation refetches them, but not the vendor detail', () => {
    const page = { page: 1, pageSize: 10, openOnly: false, search: '', from: '', to: '' }
    for (const key of [vendorKeys.payables('v-1'), vendorKeys.invoices('v-1', page), vendorKeys.payablesByVendor()]) {
      expect(key.slice(0, purchaseInvoiceKeys.all.length)).toEqual(purchaseInvoiceKeys.all)
    }
    expect(vendorKeys.detail('v-1').slice(0, 1)).toEqual(vendorKeys.all)
    expect(vendorKeys.detail('v-1')[0]).not.toBe(purchaseInvoiceKeys.all[0])
  })
})
