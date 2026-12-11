import { describe, expect, it } from 'vitest'
import {
  eurosToCents,
  fromLocalDateTimeValue,
  pickupQuickValues,
  toLocalDateTimeValue,
} from './intake-commitments'

const ZONE = 'Europe/Vienna'

describe('intake commitments', () => {
  it('reads a local pickup value on the zone wall clock (winter and summer time)', () => {
    expect(fromLocalDateTimeValue('2026-12-10T17:00', ZONE)).toBe('2026-12-10T16:00:00.000Z')
    expect(fromLocalDateTimeValue('2026-07-10T17:00', ZONE)).toBe('2026-07-10T15:00:00.000Z')
    expect(fromLocalDateTimeValue('', ZONE)).toBeNull()
    expect(fromLocalDateTimeValue('2026-12-10T25:00', ZONE)).toBeNull()
  })

  it('round-trips an instant to its local value', () => {
    expect(toLocalDateTimeValue('2026-12-10T16:00:00.000Z', ZONE)).toBe('2026-12-10T17:00')
    expect(toLocalDateTimeValue(null, ZONE)).toBe('')
  })

  it('offers today and tomorrow 17:00 relative to the zone date, across UTC midnight', () => {
    const lateEvening = new Date('2026-12-10T23:30:00.000Z')
    expect(pickupQuickValues(lateEvening, ZONE)).toEqual({
      today: '2026-12-11T17:00',
      tomorrow: '2026-12-12T17:00',
    })
  })

  it('parses euro limits to cents', () => {
    expect(eurosToCents('200')).toBe(20000)
    expect(eurosToCents('200,5')).toBe(20050)
    expect(eurosToCents('  ')).toBeNull()
    expect(eurosToCents('-5')).toBeNaN()
    expect(eurosToCents('abc')).toBeNaN()
  })
})
