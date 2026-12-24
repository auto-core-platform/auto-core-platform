import { describe, expect, it } from 'vitest'
import { createCustomerPageActions } from './customer-vehicle-page-actions'

const t = ((key: string) => key) as Parameters<typeof createCustomerPageActions>[0]

describe('customer grant-consent action (AUT-2816)', () => {
  const { grant, revoke } = createCustomerPageActions(t)

  it.each([
    { email: null, phone: null, enabled: false },
    { email: '  ', phone: ' ', enabled: false },
    { email: 'a@example.com', phone: null, enabled: true },
    { email: null, phone: '+43 660 1', enabled: true },
    { email: null, phone: undefined, enabled: true },
  ])('WHEN email is $email and phone is $phone THEN grant enabled=$enabled for page button, Cmd+K and list rows', ({ email, phone, enabled }) => {
    const record = { id: 'c-1', email, phone }
    expect(grant.isEnabled(record)).toBe(enabled)
    expect(grant.unavailableReason?.(record)).toBe(enabled ? undefined : 'consent.noContact')
    expect(grant.whenUnavailable).toBe('disable')
  })

  it('WHEN the customer has no email THEN revoke stays enabled', () => {
    expect(revoke.isEnabled({ id: 'c-1' })).toBe(true)
  })
})
