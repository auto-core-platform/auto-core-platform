import { describe, expect, it } from 'vitest'
import { settlementAmount } from './settlement-amount'

describe('settlementAmount (AUT-3318)', () => {
  it('WHEN nothing is typed THEN the open amount is prefilled and booked', () => {
    expect(settlementAmount(null, '700.00', 'de')).toEqual({ value: '700,00', apiAmount: '700.00', blocker: null })
    expect(settlementAmount(null, '700.00', 'en')).toEqual({ value: '700.00', apiAmount: '700.00', blocker: null })
  })

  it('WHEN a part amount is typed with a comma THEN it is booked as typed', () => {
    expect(settlementAmount('200,5', '700.00', 'de')).toEqual({ value: '200,5', apiAmount: '200.50', blocker: null })
  })

  it.each([
    ['', 'amount'],
    ['0', 'amount'],
    ['-1', 'amountFormat'],
    ['abc', 'amountFormat'],
    ['700,01', 'amountTooHigh'],
    ['1.000,00', 'amountTooHigh'],
  ])('WHEN "%s" is typed THEN the submit is blocked with reason %s', (typed, blocker) => {
    expect(settlementAmount(typed, '700.00', 'de').blocker).toBe(blocker)
  })

  it('WHEN the open amount is unknown and nothing is typed THEN no amount is sent', () => {
    expect(settlementAmount(null, undefined, 'de')).toEqual({ value: '', apiAmount: undefined, blocker: null })
  })
})
