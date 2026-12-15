import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { canCreateInvoiceDraft, canEditInvoiceDraft, canIssueInvoice } from './action-role-predicates'
import { createInvoiceListActions, invoiceFinalizeAction } from './invoice-actions'

const t = ((key: string) => key) as never

describe('invoice write permissions (AUT-2380)', () => {
  it('ACCOUNTING (invoice.read only) may neither create, edit nor issue; OWNER, ADMIN and SALES may', () => {
    const accounting = accessForRole('ACCOUNTING')
    expect([canCreateInvoiceDraft(accounting), canEditInvoiceDraft(accounting), canIssueInvoice(accounting)]).toEqual([false, false, false])
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      const access = accessForRole(role)
      expect([canCreateInvoiceDraft(access), canEditInvoiceDraft(access), canIssueInvoice(access)]).toEqual([true, true, true])
    }
  })

  it('create and issue registry actions are hidden for ACCOUNTING and offered to SALES', () => {
    const create = createInvoiceListActions(t).createFromOrder
    const issue = invoiceFinalizeAction(t)
    expect(create.isAllowed?.(accessForRole('ACCOUNTING'))).toBe(false)
    expect(issue.isAllowed?.(accessForRole('ACCOUNTING'))).toBe(false)
    expect(create.isAllowed?.(accessForRole('SALES'))).toBe(true)
    expect(issue.isAllowed?.(accessForRole('SALES'))).toBe(true)
  })
})
