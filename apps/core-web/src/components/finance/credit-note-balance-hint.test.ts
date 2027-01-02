import { describe, expect, it } from 'vitest'
import { creditBalanceHintKind } from './credit-note-balance-hint'

const invoice = (paid: string, outstanding: string, credit = '0.00') => ({
  paid_amount: paid,
  outstanding_amount: outstanding,
  customer_credit_amount: credit,
})

describe('creditBalanceHintKind (AUT-2660)', () => {
  it('hints for a fully paid invoice', () => {
    expect(creditBalanceHintKind(invoice('250.00', '0.00'), 40)).toBe('paid')
  })

  it('hints for an overpaid invoice', () => {
    expect(creditBalanceHintKind(invoice('250.00', '0.00', '82.00'), 10)).toBe('paid')
  })

  it('hints when the credit exceeds the open rest of a part-paid invoice', () => {
    expect(creditBalanceHintKind(invoice('100.00', '60.00'), 80)).toBe('exceedsRest')
  })

  it('stays silent when the credit fits into the open rest', () => {
    expect(creditBalanceHintKind(invoice('100.00', '60.00'), 60)).toBeNull()
  })

  it('stays silent for an unpaid invoice and for missing amounts', () => {
    expect(creditBalanceHintKind(invoice('0.00', '161.40'), 161.4)).toBeNull()
    expect(creditBalanceHintKind({}, 10)).toBeNull()
  })

  it('AUT-4237: asks to take the write-off back first on a written-off invoice', () => {
    expect(creditBalanceHintKind({ ...invoice('20.00', '0.00'), payment_state: 'WRITTEN_OFF' }, 10)).toBe('writtenOff')
  })
})
