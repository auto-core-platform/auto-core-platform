import { describe, expect, it } from 'vitest'
import {
  appointmentWindow,
  eurosToCents,
  fromLocalDateTimeValue,
  pickupQuickValues,
  toLocalDateTimeValue, newCustomerCallbackDefault } from './intake-commitments'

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

  it('ends an appointment at the promised pickup, or after the default length when there is none (AUT-2407)', () => {
    const start = '2026-12-10T08:00:00.000Z'
    expect(appointmentWindow(start, '2026-12-10T16:00:00.000Z')).toEqual({
      scheduledStartAt: start,
      scheduledEndAt: '2026-12-10T16:00:00.000Z',
    })
    expect(appointmentWindow(start, null).scheduledEndAt).toBe('2026-12-10T09:00:00.000Z')
    expect(appointmentWindow(start, '2026-12-10T07:00:00.000Z').scheduledEndAt).toBe('2026-12-10T09:00:00.000Z')
  })
})

describe('newCustomerCallbackDefault (AUT-3928)', () => {
  it('takes the typed phone only for a new customer on the new-vehicle tab', () => {
    expect(newCustomerCallbackDefault('new-vehicle', 'new', '+43 660 1')).toBe('+43 660 1')
    expect(newCustomerCallbackDefault('new-vehicle', 'existing', '+43 660 1')).toBe('')
    expect(newCustomerCallbackDefault('existing', 'new', '+43 660 1')).toBe('')
  })
})
