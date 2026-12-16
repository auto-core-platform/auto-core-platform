import { describe, expect, it, vi } from 'vitest'

import {
  hasUtcDayChanged,
  isCalendarDateInput,
  isAfterDateInput,
  isFutureDateInput,
  latestNotFutureDateInput,
  todayInputValue,
  yearToDateInputRange,
} from './date-utils'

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

describe('yearToDateInputRange', () => {
  it('uses the same local day for from and to just after local midnight (Europe/Vienna)', () => {
    const originalTz = process.env.TZ
    process.env.TZ = 'Europe/Vienna'
    vi.useFakeTimers()
    // 00:30 Vienna on 1 Jan 2027 is still 31 Dec 2026 in UTC: a UTC-based "to" would be before "from".
    vi.setSystemTime(new Date('2026-12-31T23:30:00Z'))
    try {
      expect(yearToDateInputRange()).toEqual({ from: '2027-01-01', to: '2027-01-01' })
      expect(todayInputValue()).toBe('2027-01-01')
    } finally {
      vi.useRealTimers()
      if (originalTz === undefined) delete process.env.TZ
      else process.env.TZ = originalTz
    }
  })

  it('starts the year at 1 Jan and ends today', () => {
    expect(yearToDateInputRange(new Date(2026, 11, 9, 0, 30))).toEqual({ from: '2026-01-01', to: '2026-12-09' })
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

describe('isAfterDateInput', () => {
  it('is true only for days after the maximum and false for an empty value', () => {
    expect(isAfterDateInput('2026-12-11', '2026-12-10')).toBe(true)
    expect(isAfterDateInput('2026-12-10', '2026-12-10')).toBe(false)
    expect(isAfterDateInput('', '2026-12-10')).toBe(false)
  })
})

describe('latestNotFutureDateInput', () => {
  const now = new Date(2026, 11, 9, 23, 30)

  it('is the local today when the known day is not later', () => {
    expect(latestNotFutureDateInput(undefined, now)).toBe('2026-12-09')
    expect(latestNotFutureDateInput('2026-12-01', now)).toBe('2026-12-09')
  })

  it('is the known day when the browser day lags behind the site day', () => {
    expect(latestNotFutureDateInput('2026-12-10', now)).toBe('2026-12-10')
  })
})

describe('isCalendarDateInput', () => {
  it.each(['2026-02-30', '2026-04-31', '2027-02-29', '2026-13-01', '2026-2-3', ''])('rejects %s', (value) => {
    expect(isCalendarDateInput(value)).toBe(false)
  })

  it.each(['2028-02-29', '2026-02-28', '2026-12-31'])('accepts %s', (value) => {
    expect(isCalendarDateInput(value)).toBe(true)
  })
})
