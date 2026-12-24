import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { createPurchaseInvoiceCancelActions } from './purchase-invoice-cancel-actions'
import { createPurchaseInvoicePaymentActions } from './purchase-invoice-payment-actions'

const t = ((key: string) => key) as TFunction<'finance'>

describe('purchase bill actions after a counter-entry (AUT-2878)', () => {
  const base = { id: 'bill-1', status: 'POSTED', activePaymentCount: 0 }

  it('takes no payment on a bill that has a counter-entry or is one', () => {
    const { record } = createPurchaseInvoicePaymentActions(t)
    expect(record.isEnabled?.({ ...base })).toBe(true)
    expect(record.isEnabled?.({ ...base, isSettledByCounterEntry: true })).toBe(false)
  })

  it('offers "Als Entwurf kopieren" for a cancelled or a reversed bill, and cancel only for an unreversed one', () => {
    const { cancel, copyAsDraft } = createPurchaseInvoiceCancelActions(t)
    expect(copyAsDraft.isEnabled?.({ ...base })).toBe(false)
    expect(copyAsDraft.isEnabled?.({ ...base, status: 'CANCELLED' })).toBe(true)
    expect(copyAsDraft.isEnabled?.({ ...base, hasReversal: true })).toBe(true)
    expect(cancel.isEnabled?.({ ...base })).toBe(true)
    expect(cancel.isEnabled?.({ ...base, hasReversal: true })).toBe(false)
    expect(cancel.isEnabled?.({ ...base, isCounterEntry: true })).toBe(false)
    expect(copyAsDraft.isEnabled?.({ ...base, isCounterEntry: true })).toBe(false)
  })
})
