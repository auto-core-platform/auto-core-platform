import { describe, expect, it } from 'vitest'
import { settlementAmount } from './settlement-amount'

describe('settlementAmount (AUT-3318)', () => {
  it('WHEN nothing is typed THEN the open amount is prefilled and booked', () => {
    expect(settlementAmount(null, '700.00', 'de')).toEqual({ value: '700,00', apiAmount: '700.00', blocked: false })
    expect(settlementAmount(null, '700.00', 'en')).toEqual({ value: '700.00', apiAmount: '700.00', blocked: false })
  })

  it('WHEN a part amount is typed with a comma THEN it is booked as typed', () => {
    expect(settlementAmount('200,5', '700.00', 'de')).toEqual({ value: '200,5', apiAmount: '200.50', blocked: false })
  })

  it.each(['', '0', '-1', 'abc', '700,01', '1.000,00'])('WHEN "%s" is typed THEN the submit is blocked', (typed) => {
    expect(settlementAmount(typed, '700.00', 'de').blocked).toBe(true)
  })

  it('WHEN the open amount is unknown and nothing is typed THEN no amount is sent', () => {
    expect(settlementAmount(null, undefined, 'de')).toEqual({ value: '', apiAmount: undefined, blocked: false })
  })
})
