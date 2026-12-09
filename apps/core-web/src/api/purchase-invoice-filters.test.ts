import { describe, expect, it } from 'vitest'
import { purchaseInvoiceStatusFilter, purchaseInvoiceVendorFilter } from './purchase-invoice-filters'

const filters = (...pairs: [string, string][]) => ({ filters: pairs.map(([field, value]) => ({ field, value })) })

describe('purchase invoice list filters (AUT-1529)', () => {
  it('WHEN filter_status is a known status THEN it is applied', () => {
    expect(purchaseInvoiceStatusFilter(filters(['status', 'POSTED']))).toBe('POSTED')
  })

  it('WHEN filter_status is unknown or missing THEN no status is applied', () => {
    expect(purchaseInvoiceStatusFilter(filters(['status', 'VOID']))).toBeUndefined()
    expect(purchaseInvoiceStatusFilter(filters())).toBeUndefined()
  })

  it('WHEN filter_vendorId is set THEN it is applied, an empty value means every vendor', () => {
    expect(purchaseInvoiceVendorFilter(filters(['vendorId', 'v-1']))).toBe('v-1')
    expect(purchaseInvoiceVendorFilter(filters(['vendorId', '  ']))).toBeUndefined()
    expect(purchaseInvoiceVendorFilter(filters())).toBeUndefined()
  })
})
