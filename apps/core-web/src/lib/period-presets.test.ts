import { describe, expect, it } from 'vitest'
import { matchPeriodPreset, resolvePeriodPreset, shiftPeriodByMonth } from './period-presets'

const today = new Date(2026, 11, 8) // 8 Dec 2026, local

describe('resolvePeriodPreset', () => {
  it('resolves current and previous month to first/last day', () => {
    expect(resolvePeriodPreset('currentMonth', today)).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-12-31' })
    expect(resolvePeriodPreset('previousMonth', today)).toEqual({ dateFrom: '2026-11-01', dateTo: '2026-11-30' })
    expect(resolvePeriodPreset('previousMonth', new Date(2027, 0, 5))).toEqual({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    })
    expect(resolvePeriodPreset('currentMonth', new Date(2028, 1, 10)).dateTo).toBe('2028-02-29')
  })

  it('uses calendar quarters for a January fiscal year', () => {
    expect(resolvePeriodPreset('currentQuarter', today)).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-12-31' })
    expect(resolvePeriodPreset('lastQuarter', today)).toEqual({ dateFrom: '2026-07-01', dateTo: '2026-09-30' })
    expect(resolvePeriodPreset('lastQuarter', new Date(2027, 1, 3))).toEqual({
      dateFrom: '2026-10-01',
      dateTo: '2026-12-31',
    })
  })

  it('aligns quarters and fiscal year to the fiscal year start month', () => {
    // Fiscal year starting in April: Dec belongs to Q3 (Oct-Dec), Feb 2027 to Q4 (Jan-Mar).
    expect(resolvePeriodPreset('currentQuarter', today, 4)).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-12-31' })
    // Fiscal year starting in November: Dec is in Q1 (Nov-Jan); last quarter is Aug-Oct.
    expect(resolvePeriodPreset('currentQuarter', today, 11)).toEqual({ dateFrom: '2026-11-01', dateTo: '2027-01-31' })
    expect(resolvePeriodPreset('lastQuarter', today, 11)).toEqual({ dateFrom: '2026-08-01', dateTo: '2026-10-31' })
    expect(resolvePeriodPreset('currentQuarter', new Date(2027, 0, 15), 11)).toEqual({
      dateFrom: '2026-11-01',
      dateTo: '2027-01-31',
    })
    expect(resolvePeriodPreset('fiscalYearToDate', new Date(2027, 1, 3), 4)).toEqual({
      dateFrom: '2026-04-01',
      dateTo: '2027-02-03',
    })
    expect(resolvePeriodPreset('fiscalYearToDate', today)).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-08' })
    expect(resolvePeriodPreset('fiscalYearToDate', today, 4)).toEqual({ dateFrom: '2026-04-01', dateTo: '2026-12-08' })
  })

  it('falls back to January for a missing or invalid fiscal start month', () => {
    expect(resolvePeriodPreset('fiscalYearToDate', today, null)).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-08' })
    expect(resolvePeriodPreset('fiscalYearToDate', today, 13)).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-08' })
  })

  it('uses the local calendar day, not UTC, late in the evening', () => {
    expect(resolvePeriodPreset('fiscalYearToDate', new Date(2026, 11, 31, 23, 59)).dateTo).toBe('2026-12-31')
  })
})

describe('shiftPeriodByMonth', () => {
  it('moves a full month back and forward across year ends', () => {
    expect(shiftPeriodByMonth({ dateFrom: '2026-01-01', dateTo: '2026-01-31' }, -1)).toEqual({
      dateFrom: '2025-12-01',
      dateTo: '2025-12-31',
    })
    expect(shiftPeriodByMonth({ dateFrom: '2026-12-01', dateTo: '2026-12-31' }, 1)).toEqual({
      dateFrom: '2027-01-01',
      dateTo: '2027-01-31',
    })
  })

  it('keeps the length in months for a quarter', () => {
    expect(shiftPeriodByMonth({ dateFrom: '2026-10-01', dateTo: '2026-12-31' }, -1)).toEqual({
      dateFrom: '2026-09-01',
      dateTo: '2026-11-30',
    })
  })

  it('returns null for empty or inverted periods', () => {
    expect(shiftPeriodByMonth({ dateFrom: '', dateTo: '' }, 1)).toBeNull()
    expect(shiftPeriodByMonth({ dateFrom: '2026-12-01', dateTo: '2026-11-30' }, 1)).toBeNull()
  })
})

describe('matchPeriodPreset', () => {
  it('finds the matching preset or null for a custom range', () => {
    expect(matchPeriodPreset({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }, today)).toBe('previousMonth')
    expect(matchPeriodPreset({ dateFrom: '2026-11-02', dateTo: '2026-11-30' }, today)).toBeNull()
  })
})
