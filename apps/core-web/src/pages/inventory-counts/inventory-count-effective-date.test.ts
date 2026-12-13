import { describe, expect, it } from 'vitest'
import { boundsFromErrorBody, displayIsoDate, effectiveDateBounds, latestYearEnd, isEffectiveDateOutOfRange } from './inventory-count-effective-date'

describe('inventory count effective date (AUT-2127)', () => {
  const bounds = effectiveDateBounds('2026-12-13')

  it('spans one year back to three months ahead', () => {
    expect(bounds).toEqual({ min: '2025-12-13', max: '2027-03-13' })
  })

  it('clamps a missing day of the target month', () => {
    expect(effectiveDateBounds('2026-11-30').max).toBe('2027-02-28')
  })

  it('flags 2099 and 2019 but not the edges, today or an empty value', () => {
    expect(isEffectiveDateOutOfRange('2099-12-31', bounds)).toBe(true)
    expect(isEffectiveDateOutOfRange('2019-01-01', bounds)).toBe(true)
    expect(isEffectiveDateOutOfRange('2025-12-13', bounds)).toBe(false)
    expect(isEffectiveDateOutOfRange('2027-03-13', bounds)).toBe(false)
    expect(isEffectiveDateOutOfRange('2026-12-13', bounds)).toBe(false)
    expect(isEffectiveDateOutOfRange('', bounds)).toBe(false)
  })

  it('picks this year or last year 31 December', () => {
    expect(latestYearEnd('2026-12-13', bounds)).toBe('2026-12-31')
    expect(latestYearEnd('2027-01-08', effectiveDateBounds('2027-01-08'))).toBe('2026-12-31')
    expect(latestYearEnd('2027-09-30', effectiveDateBounds('2027-09-30'))).toBe('2026-12-31')
    expect(latestYearEnd('2027-10-01', effectiveDateBounds('2027-10-01'))).toBe('2027-12-31')
  })

  it('formats the helpers', () => {
      expect(displayIsoDate('2027-03-13')).toBe('13.03.2027')
  })

  it('reads the range from an API error body', () => {
    expect(boundsFromErrorBody({ minDate: '2025-12-13', maxDate: '2027-03-13' })).toEqual({ min: '2025-12-13', max: '2027-03-13' })
    expect(boundsFromErrorBody({ code: 'X' })).toBeNull()
    expect(boundsFromErrorBody(undefined)).toBeNull()
  })
})
