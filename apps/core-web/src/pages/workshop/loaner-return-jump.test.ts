import { describe, expect, it } from 'vitest'
import { findLoanerReturnJump, loanerLoanDays } from './loaner-return-jump'

describe('loanerLoanDays', () => {
  it('counts started days, at least one', () => {
    expect(loanerLoanDays('2026-10-10T09:00:00.000Z', '2026-10-10T09:00:00.000Z')).toBe(1)
    expect(loanerLoanDays('2026-10-10T09:00:00.000Z', '2026-10-12T10:00:00.000Z')).toBe(3)
  })
})

describe('findLoanerReturnJump', () => {
  it('names distance and days above 1.000 km per day', () => {
    expect(findLoanerReturnJump('101000', 10000, 1)).toEqual({ km: 91000, days: 1 })
  })

  it('reads a thousands dot as typed in the field', () => {
    expect(findLoanerReturnJump('101.000', 10000, 1)).toEqual({ km: 91000, days: 1 })
  })

  it('is silent up to the limit and without a reading, hand-over value or duration', () => {
    expect(findLoanerReturnJump('11000', 10000, 1)).toBeNull()
    expect(findLoanerReturnJump('', 10000, 1)).toBeNull()
    expect(findLoanerReturnJump('101000', null, 1)).toBeNull()
    expect(findLoanerReturnJump('101000', 10000, undefined)).toBeNull()
  })
})
