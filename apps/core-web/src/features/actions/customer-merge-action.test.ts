import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { createCustomerPageActions } from './customer-vehicle-page-actions'

const t = ((key: string) => key) as unknown as TFunction<'customers'>

describe('customer merge action (AUT-2821)', () => {
  const { merge } = createCustomerPageActions(t)

  it('is offered to roles that may delete customers only', () => {
    expect(merge.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(merge.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(merge.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
    expect(merge.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('opens the dialog on the customer page from anywhere (Cmd+K)', () => {
    const navigate = vi.fn()
    merge.run({ id: 'c1' }, { navigate })
    expect(navigate).toHaveBeenCalledWith('/customers/c1?action=customer.merge', { replace: false })
  })
})
