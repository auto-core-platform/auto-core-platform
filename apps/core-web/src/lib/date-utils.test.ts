import { describe, expect, it } from 'vitest'

import { hasUtcDayChanged, isFutureDateInput, todayInputValue } from './date-utils'

describe('hasUtcDayChanged', () => {
  const at = (iso: string) => new Date(iso).getTime()

  it('is false within the same UTC day and true after midnight UTC', () => {
    expect(hasUtcDayChanged(at('2026-10-28T00:00:00.000Z'), at('2026-10-28T23:59:59.999Z'))).toBe(false)
    expect(hasUtcDayChanged(at('2026-10-28T23:59:59.999Z'), at('2026-10-29T00:00:00.000Z'))).toBe(true)
  })

  it('detects a month and a year boundary', () => {
    expect(hasUtcDayChanged(at('2026-10-31T12:00:00.000Z'), at('2026-11-01T12:00:00.000Z'))).toBe(true)
    expect(hasUtcDayChanged(at('2026-12-31T23:00:00.000Z'), at('2027-01-01T01:00:00.000Z'))).toBe(true)
  })
})

describe('todayInputValue', () => {
  it('formats the local calendar day with zero padding', () => {
    expect(todayInputValue(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

describe('isFutureDateInput', () => {
  const now = new Date(2026, 11, 6, 12, 0)

  it('is true only for days after the local today', () => {
    expect(isFutureDateInput('2026-12-07', now)).toBe(true)
    expect(isFutureDateInput('2026-12-06', now)).toBe(false)
    expect(isFutureDateInput('2026-01-01', now)).toBe(false)
    expect(isFutureDateInput('', now)).toBe(false)
  })
})
