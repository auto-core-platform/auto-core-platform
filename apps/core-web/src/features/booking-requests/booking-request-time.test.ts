import { describe, expect, it } from 'vitest'

import {
  formatHoldRemaining,
  isBookingRequestHoldExpired,
  isBookingRequestHoldUrgent,
  sortByHoldExpiry,
} from './booking-request-time'

const NOW = Date.parse('2026-12-07T06:00:00Z')
const at = (minutes: number) => ({ holdExpiresAt: new Date(NOW + minutes * 60_000).toISOString() })

describe('booking request hold time (AUT-1893)', () => {
  it('formats the remaining time in hours and minutes, never 0 min', () => {
    expect(formatHoldRemaining(125 * 60_000)).toBe('2 h 5 min')
    expect(formatHoldRemaining(120 * 60_000)).toBe('2 h')
    expect(formatHoldRemaining(35 * 60_000)).toBe('35 min')
    expect(formatHoldRemaining(5_000)).toBe('1 min')
  })

  it('marks holds under 4 h as urgent and lapsed ones as expired', () => {
    expect(isBookingRequestHoldUrgent(at(239), NOW)).toBe(true)
    expect(isBookingRequestHoldUrgent(at(241), NOW)).toBe(false)
    expect(isBookingRequestHoldUrgent(at(-1), NOW)).toBe(false)
    expect(isBookingRequestHoldExpired(at(0), NOW)).toBe(true)
    expect(isBookingRequestHoldExpired(at(1), NOW)).toBe(false)
  })

  it('sorts by soonest expiry with lapsed holds last', () => {
    const sorted = sortByHoldExpiry([at(300), at(-10), at(30), at(120)], NOW)
    expect(sorted.map((r) => Date.parse(r.holdExpiresAt) - NOW)).toEqual([30, 120, 300, -10].map((m) => m * 60_000))
  })
})
