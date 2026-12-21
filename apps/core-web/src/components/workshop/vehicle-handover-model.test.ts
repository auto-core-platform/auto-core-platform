import { describe, expect, it } from 'vitest'
import { isInvoiceOpen } from './vehicle-handover-model'

describe('isInvoiceOpen (AUT-2650)', () => {
  it('is open without an invoice and for every unpaid state', () => {
    expect(isInvoiceOpen(null)).toBe(true)
    expect(isInvoiceOpen(undefined)).toBe(true)
    for (const status of ['DRAFT', 'FINALIZED', 'ISSUED', 'CANCELLED']) {
      expect(isInvoiceOpen({ status })).toBe(true)
    }
  })

  it('is settled once the invoice is paid', () => {
    expect(isInvoiceOpen({ status: 'PAID' })).toBe(false)
  })
})
