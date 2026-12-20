import { describe, expect, it } from 'vitest'

import {
  addMonthsInputValue,
  daysUntilExpiry,
  expiryWarning,
  maxExpiryInputValue,
  resolveExpiresAt,
} from './api-key-expiry'

const NOW = new Date(2026, 0, 31, 10, 0, 0)

function inDays(days: number) {
  return new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000).toISOString()
}

describe('api-key-expiry', () => {
  it('adds calendar months and clamps to the month end', () => {
    expect(addMonthsInputValue(12, NOW)).toBe('2027-01-31')
    expect(addMonthsInputValue(3, NOW)).toBe('2026-04-30')
    expect(addMonthsInputValue(6, NOW)).toBe('2026-07-31')
  })

  it('resolves the preset and custom choices and caps them at one year', () => {
    expect(resolveExpiresAt('custom', '2030-01-01', NOW)).toBe(new Date(`${maxExpiryInputValue(NOW)}T23:59:59`).toISOString())
    expect(maxExpiryInputValue(new Date(2027, 0, 31))).toBe('2028-01-31')
    // 12 months across a 29 February are 366 days: capped, so the API accepts it.
    expect(resolveExpiresAt('12', '', new Date(2027, 2, 1, 10))).toBe(new Date('2028-02-29T23:59:59').toISOString())
    expect(resolveExpiresAt('custom', '', NOW)).toBeUndefined()
    expect(resolveExpiresAt('custom', '2026-05-04', NOW)).toBe(new Date('2026-05-04T23:59:59').toISOString())
    expect(resolveExpiresAt('12', '', NOW)).toBe(new Date('2027-01-31T23:59:59').toISOString())
  })

  it('counts whole days until expiry', () => {
    expect(daysUntilExpiry(null, NOW)).toBeNull()
    expect(daysUntilExpiry(inDays(5), NOW)).toBe(5)
  })

  it('flags active keys within 30 days and marks 7 days as urgent', () => {
    expect(expiryWarning({ status: 'ACTIVE', expiresAt: null }, NOW)).toBeNull()
    expect(expiryWarning({ status: 'ACTIVE', expiresAt: inDays(31) }, NOW)).toBeNull()
    expect(expiryWarning({ status: 'ACTIVE', expiresAt: inDays(30) }, NOW)).toEqual({ level: 'soon', days: 30 })
    expect(expiryWarning({ status: 'ACTIVE', expiresAt: inDays(7) }, NOW)).toEqual({ level: 'urgent', days: 7 })
    expect(expiryWarning({ status: 'ACTIVE', expiresAt: inDays(5), replacedByKeyId: 'new-key' }, NOW)).toBeNull()
    expect(expiryWarning({ status: 'REVOKED', expiresAt: inDays(3) }, NOW)).toBeNull()
    expect(expiryWarning({ status: 'EXPIRED', expiresAt: inDays(-2) }, NOW)).toBeNull()
  })
})
