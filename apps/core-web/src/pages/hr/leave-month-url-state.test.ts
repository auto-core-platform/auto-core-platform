import { describe, expect, it } from 'vitest'

import { parseMonthParam, shiftMonth } from './leave-month-url-state'

describe('leave month url state', () => {
  it('accepts real months only', () => {
    expect(parseMonthParam('2027-07')).toBe('2027-07')
    expect(parseMonthParam('2027-13')).toBeNull()
    expect(parseMonthParam('2027-7')).toBeNull()
    expect(parseMonthParam('abc')).toBeNull()
    expect(parseMonthParam(null)).toBeNull()
  })

  it('shifts across year boundaries', () => {
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  })
})
