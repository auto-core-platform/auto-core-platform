import { describe, expect, it } from 'vitest'
import { applyPeriodPatch, endOfMonthIso, fallbackQueryPeriod, isReversedPeriod } from './accounting-export-period'

describe('accounting export period helpers', () => {
  it('finds the month end, incl. leap February', () => {
    expect(endOfMonthIso('2026-12-01')).toBe('2026-12-31')
    expect(endOfMonthIso('2028-02-10')).toBe('2028-02-29')
  })

  it('flags only a complete period with Von after Bis', () => {
    expect(isReversedPeriod({ dateFrom: '2026-12-01', dateTo: '2026-11-30' })).toBe(true)
    expect(isReversedPeriod({ dateFrom: '2026-11-30', dateTo: '2026-11-30' })).toBe(false)
    expect(isReversedPeriod({ dateFrom: '', dateTo: '2026-11-30' })).toBe(false)
  })

  it('moves Bis to the month end when Von passes it', () => {
    expect(
      applyPeriodPatch({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }, { dateFrom: '2026-12-01' }),
    ).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-12-31' })
  })

  it('keeps a Bis before Von so the field can be flagged', () => {
    expect(
      applyPeriodPatch({ dateFrom: '2026-12-01', dateTo: '2026-12-31' }, { dateTo: '2026-11-30' }),
    ).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-11-30' })
  })
  it('falls back to Von up to its month end for a reversed period, keeps a valid one', () => {
    expect(fallbackQueryPeriod({ dateFrom: '2026-12-01', dateTo: '2026-11-30' })).toEqual({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
    })
    expect(fallbackQueryPeriod({ dateFrom: '2026-11-01', dateTo: '2026-11-30' })).toEqual({
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
    })
  })
})
