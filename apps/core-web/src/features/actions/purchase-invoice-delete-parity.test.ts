// @vitest-environment node
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { can } from '@/access/access'
import { createPurchaseInvoiceDeleteDraftAction } from './purchase-invoice-delete-actions'

const action = createPurchaseInvoiceDeleteDraftAction(((key: string) => key) as unknown as TFunction<'finance'>)
const ROLES: readonly FixtureRole[] = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO']

describe('purchase bill draft delete action (AUT-1549)', () => {
  it('is allowed exactly for roles holding purchase.invoice.delete', () => {
    for (const role of ROLES) {
      const access = accessForRole(role)
      expect(action.isAllowed(access), role).toBe(can(access, 'purchase.invoice.delete'))
    }
    expect(action.isAllowed(accessForRole(null))).toBe(false)
  })

  it('is enabled for drafts only', () => {
    expect(action.isEnabled({ id: 'b', status: 'DRAFT' })).toBe(true)
    for (const status of ['POSTED', 'PAID', 'CANCELLED']) expect(action.isEnabled({ id: 'b', status })).toBe(false)
  })

  it('opens the dialog through the run context', () => {
    let opened = 0
    void action.run({ id: 'b', status: 'DRAFT' }, { run: () => { opened += 1 } })
    expect(opened).toBe(1)
  })
})
