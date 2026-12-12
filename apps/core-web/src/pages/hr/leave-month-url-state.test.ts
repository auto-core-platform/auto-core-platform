import { describe, expect, it } from 'vitest'

import { parseMonthParam, shiftMonth } from './leave-month-url-state'

describe('leave month url state', () => {
  it.each([
    ['2027-07', '2027-07'],
    ['2027-13', null],
    ['2027-7', null],
    ['abc', null],
    [null, null],
  ])('parses %s as %s', (input, expected) => {
    expect(parseMonthParam(input)).toBe(expected)
  })

  it.each([
    ['2027-01', -1, '2026-12'],
    ['2026-12', 1, '2027-01'],
    ['2027-07', 0, '2027-07'],
  ])('shifts %s by %i to %s', (month, offset, expected) => {
    expect(shiftMonth(month, offset)).toBe(expected)
  })
})
