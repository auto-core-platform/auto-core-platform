import { describe, expect, it } from 'vitest'
import { daysUntil, remainingDaysTone, viennaToday } from './remaining-days'

describe('remaining days', () => {
  it('uses the Vienna day, not the UTC day, just after local midnight', () => {
    // 23:30 UTC on 6 Dec is 00:30 on 7 Dec in Vienna (UTC+1).
    expect(viennaToday(new Date('2026-12-06T23:30:00Z'))).toBe('2026-12-07')
    expect(viennaToday(new Date('2026-12-06T22:30:00Z'))).toBe('2026-12-06')
    // Summer time: 22:30 UTC is already the next day (UTC+2).
    expect(viennaToday(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01')
  })

  it('counts whole days, 0 on the end day and negative afterwards', () => {
    expect(daysUntil('2026-12-06', '2026-12-06')).toBe(0)
    expect(daysUntil('2026-12-07T00:00:00.000Z', '2026-12-06')).toBe(1)
    expect(daysUntil('2027-01-20', '2026-12-06')).toBe(45)
    expect(daysUntil('2025-12-16', '2026-12-06')).toBe(-355)
    expect(daysUntil('2027-03-28', '2027-03-27')).toBe(1)
  })

  it('maps days to red up to 7, yellow up to 30 and expired before today', () => {
    expect([-1, 0, 7, 8, 30, 31].map(remainingDaysTone)).toEqual(['expired', 'urgent', 'urgent', 'soon', 'soon', 'ok'])
  })
})
