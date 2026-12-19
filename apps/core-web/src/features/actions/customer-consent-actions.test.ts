import { describe, expect, it } from 'vitest'
import { createCustomerPageActions } from './customer-vehicle-page-actions'

const t = ((key: string) => key) as Parameters<typeof createCustomerPageActions>[0]

describe('customer grant-consent action (AUT-2816)', () => {
  const { grant, revoke } = createCustomerPageActions(t)

  it.each([
    { email: null, enabled: false },
    { email: '  ', enabled: false },
    { email: 'a@example.com', enabled: true },
    { email: undefined, enabled: true },
  ])('WHEN the customer email is $email THEN grant enabled=$enabled for page button, Cmd+K and list rows', ({ email, enabled }) => {
    const record = { id: 'c-1', email }
    expect(grant.isEnabled(record)).toBe(enabled)
    expect(grant.unavailableReason?.(record)).toBe(enabled ? undefined : 'consent.noEmail')
    expect(grant.whenUnavailable).toBe('disable')
  })

  it('WHEN the customer has no email THEN revoke stays enabled', () => {
    expect(revoke.isEnabled({ id: 'c-1', email: null })).toBe(true)
  })
})
