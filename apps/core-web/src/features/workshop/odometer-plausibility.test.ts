import { describe, expect, it } from 'vitest'
import { odometerWarning } from './odometer-plausibility'

const now = new Date('2026-06-10T10:00:00Z')
const last = { odometer: 82310, recordedAt: '2026-03-14T08:00:00Z' }

describe('odometerWarning', () => {
  it('warns for a lower reading', () => expect(odometerWarning(8745, last, now)).toBe('lower'))
  it('accepts a plausible rise', () => expect(odometerWarning(87450, last, now)).toBeNull())
  it('warns for a jump beyond the daily distance', () => expect(odometerWarning(982310, last, now)).toBe('jump'))
  it('stays silent without a last reading or a value', () => {
    expect(odometerWarning(5, undefined, now)).toBeNull()
    expect(odometerWarning(5, { odometer: null, recordedAt: null }, now)).toBeNull()
    expect(odometerWarning(undefined, last, now)).toBeNull()
  })
  it('only compares against the value when the reading has no date', () => {
    expect(odometerWarning(999999, { odometer: 1000, recordedAt: null }, now)).toBeNull()
  })
  it('AUT-3912: asks about 0 km with and without a last reading', () => {
    expect(odometerWarning(0, undefined, now)).toBe('zero')
    expect(odometerWarning(0, last, now)).toBe('zero')
  })
})
