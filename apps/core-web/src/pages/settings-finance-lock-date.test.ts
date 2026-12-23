import { describe, expect, it } from 'vitest'

import { formatLockDate, isLockDateNotPast, latestLockDate, newlyLockedRange, previousMonthEnd } from './settings-finance-lock-date'

const NOW = new Date(2026, 11, 6, 10, 0, 0)

describe('settings-finance-lock-date (AUT-1639)', () => {
  it('allows yesterday at the latest', () => {
    expect(latestLockDate(NOW)).toBe('2026-12-05')
  })

  it('picks the end of the previous month, also across a year change', () => {
    expect(previousMonthEnd(NOW)).toBe('2026-11-30')
    expect(previousMonthEnd(new Date(2027, 0, 15))).toBe('2026-12-31')
  })

  it('flags today and later, accepts yesterday and empty', () => {
    expect(isLockDateNotPast('2026-12-06', NOW)).toBe(true)
    expect(isLockDateNotPast('2026-12-31', NOW)).toBe(true)
    expect(isLockDateNotPast('2026-12-05', NOW)).toBe(false)
    expect(isLockDateNotPast('', NOW)).toBe(false)
  })

  it('formats the date for dialog text', () => {
    expect(formatLockDate('2026-11-30')).toBe('30.11.2026')
    expect(formatLockDate('')).toBe('')
  })

  it('locks the days after the stored lock date, or all days up to the first one (AUT-2894)', () => {
    expect(newlyLockedRange('2025-12-31', '2026-11-30')).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-11-30' })
    expect(newlyLockedRange('', '2026-11-30')).toEqual({ dateFrom: null, dateTo: '2026-11-30' })
  })
})
