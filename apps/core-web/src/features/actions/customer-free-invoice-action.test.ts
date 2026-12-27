import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createCustomerPageActions } from './customer-vehicle-page-actions'

const t = ((key: string) => key) as Parameters<typeof createCustomerPageActions>[0]
const { freeInvoice } = createCustomerPageActions(t)

describe('free invoice from the customer file and Cmd+K (AUT-3333)', () => {
  it('opens the invoice list dialog with the customer preselected', () => {
    const navigate = vi.fn()

    freeInvoice.run({ id: 'c1' }, { navigate })

    expect(navigate).toHaveBeenCalledWith('/sales/invoices?customerId=c1&action=invoice.createFree')
  })

  it('is offered only to roles that may create invoice drafts', () => {
    expect(freeInvoice.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(freeInvoice.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
    expect(freeInvoice.isAllowed(accessForRole('TECH'))).toBe(false)
  })
})
