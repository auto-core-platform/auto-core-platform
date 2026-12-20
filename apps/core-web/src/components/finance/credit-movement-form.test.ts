import { describe, expect, it } from 'vitest'
import { creditBlocker, suggestedCreditAmount } from './credit-movement-form'

const today = '2026-12-20'

describe('creditBlocker (AUT-2945)', () => {
  it('blocks a payout without reference, a future date and an amount above the credit', () => {
    expect(creditBlocker('payout', { date: today, amount: '40,00', reference: ' ' }, today, 40)).toBe('reference')
    expect(creditBlocker('payout', { date: '2026-12-21', amount: '40', reference: 'R' }, today, 40)).toBe('date')
    expect(creditBlocker('payout', { date: today, amount: '40.01', reference: 'R' }, today, 40)).toBe('amount')
    expect(creditBlocker('payout', { date: today, amount: '0', reference: 'R' }, today, 40)).toBe('amount')
    expect(creditBlocker('payout', { date: today, amount: '15,5', reference: 'R' }, today, 40)).toBeNull()
  })

  it('blocks an offset without a target and above the smaller of credit and open rest', () => {
    expect(creditBlocker('offset', { date: today, amount: '10' }, today, 40)).toBe('target')
    expect(creditBlocker('offset', { date: today, amount: '10', targetId: 'b' }, today, 40)).toBeNull()
    expect(creditBlocker('offset', { date: today, amount: '30', targetId: 'b' }, today, 25)).toBe('amount')
  })

  it('suggests the smaller of credit and open rest with two decimals', () => {
    expect(suggestedCreditAmount(140, undefined)).toBe('140.00')
    expect(suggestedCreditAmount(140, 90.5)).toBe('90.50')
    expect(suggestedCreditAmount(40, 90.5)).toBe('40.00')
  })
})
