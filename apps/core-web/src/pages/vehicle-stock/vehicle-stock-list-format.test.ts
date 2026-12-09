import { describe, expect, it } from 'vitest'
import { reservedCustomerName, standingDays, standingTier } from './vehicle-stock-list-format'

const NOW = Date.parse('2026-12-09T10:00:00Z')

describe('vehicle stock list formatting', () => {
  it('counts whole days since receipt, null without a date', () => {
    expect(standingDays('2026-12-08T09:00:00Z', NOW)).toBe(1)
    expect(standingDays('2026-12-09T09:00:00Z', NOW)).toBe(0)
    expect(standingDays('2026-12-20T09:00:00Z', NOW)).toBe(0)
    expect(standingDays(null, NOW)).toBeNull()
    expect(standingDays('nope', NOW)).toBeNull()
  })

  it.each([
    [null, 'normal'],
    [90, 'normal'],
    [91, 'warning'],
    [180, 'warning'],
    [181, 'critical'],
  ] as const)('tiers %s days as %s', (days, tier) => {
    expect(standingTier(days)).toBe(tier)
  })

  it('names the reserving customer by company or person', () => {
    expect(reservedCustomerName(null)).toBeNull()
    expect(reservedCustomerName({ id: 'c', first_name: 'Eva', last_name: 'Huber' })).toBe('Eva Huber')
    expect(reservedCustomerName({ id: 'c', first_name: '', last_name: '', company_name: 'Huber GmbH' })).toBe('Huber GmbH')
  })
})
