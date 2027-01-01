import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { createCustomerPageActions } from './customer-vehicle-page-actions'

const t = ((key: string) => key) as unknown as TFunction<'customers'>

describe('customer phone numbers action (AUT-4905)', () => {
  const { editPhones } = createCustomerPageActions(t)

  it('needs the right to change customers', () => {
    expect(editPhones.isAllowed(accessForRole('SALES'))).toBe(true)
    expect(editPhones.isAllowed(accessForRole('ACCOUNTING'))).toBe(false)
  })

  it('opens the dialog on the customer page from anywhere (Cmd+K)', () => {
    const navigate = vi.fn()
    editPhones.run({ id: 'c1' }, { navigate })
    expect(navigate).toHaveBeenCalledWith('/customers/c1?action=customer.editPhones', { replace: false })
  })
})
