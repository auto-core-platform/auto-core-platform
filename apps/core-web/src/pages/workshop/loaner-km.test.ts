import { describe, expect, it } from 'vitest'
import { formatLoanerKm, parseLoanerKm } from './loaner-km'

describe('loaner km', () => {
  it.each(['125.000', '125 000', '125000', ' 125.000 '])('reads "%s" as 125000', (raw) => {
    expect(parseLoanerKm(raw)).toBe(125000)
    expect(formatLoanerKm(raw)).toBe('125.000')
  })
  it('reads "10.250" as 10250, not 10.25', () => {
    expect(parseLoanerKm('10.250')).toBe(10250)
  })
  it.each(['125,5', '125.5', 'abc', '12a', '-1', '1e5'])('refuses "%s" and keeps the typed text', (raw) => {
    expect(parseLoanerKm(raw)).toBeNull()
    expect(formatLoanerKm(raw)).toBe(raw)
  })
  it('has no value for empty input', () => {
    expect(parseLoanerKm('  ')).toBeNull()
    expect(formatLoanerKm('')).toBe('')
  })
})
