import { describe, expect, it } from 'vitest'
import { parseTransferAmount, transferAmountPrefill, transferBlocker } from './transfer-payment-form'

const valid = { date: '2026-12-14', amount: '60,00', reference: 'Überweisung 12/2026' }

describe('transferBlocker (AUT-2640)', () => {
  it('accepts a date up to today, an amount up to the open rest and a short reference', () => {
    expect(transferBlocker(valid, '2026-12-14', 100)).toBeNull()
    expect(transferBlocker({ ...valid, amount: '100' }, '2026-12-14', 100)).toBeNull()
  })

  it('blocks a future or missing date', () => {
    expect(transferBlocker({ ...valid, date: '2026-12-15' }, '2026-12-14', 100)).toBe('date')
    expect(transferBlocker({ ...valid, date: '' }, '2026-12-14', 100)).toBe('date')
  })

  it.each([
    ['', 'amount'], ['0', 'amount'], ['abc', 'amountFormat'], ['1,234', 'amountFormat'], ['-5', 'amountFormat'],
    ['1,200.00', 'amountFormat'], ['100000000', 'amountFormat'], ['100,01', 'amountTooHigh'], ['1.200', 'amountTooHigh'],
  ])('blocks the amount %j as %s (AUT-3321)', (amount, blocker) => {
    expect(transferBlocker({ ...valid, amount }, '2026-12-14', 100)).toBe(blocker)
  })

  it('blocks an empty or longer than 140 characters reference', () => {
    expect(transferBlocker({ ...valid, reference: '   ' }, '2026-12-14', 100)).toBe('reference')
    expect(transferBlocker({ ...valid, reference: 'x'.repeat(141) }, '2026-12-14', 100)).toBe('reference')
    expect(transferBlocker({ ...valid, reference: 'x'.repeat(140) }, '2026-12-14', 100)).toBeNull()
  })

  it('formats the amount for the API with a dot and two decimals', () => {
    expect(parseTransferAmount('60,5')).toBe('60.50')
  })

  it.each([
    ['1.200,00', '1200.00'], ['1.200', '1200.00'], ['1200', '1200.00'], ['1200.00', '1200.00'],
    ['€ 100', '100.00'], ['100 €', '100.00'],
  ])('reads %j as %s (AUT-3321)', (input, api) => {
    expect(parseTransferAmount(input)).toBe(api)
  })

  it('prefills the open rest so that it parses back, and nothing when unknown (AUT-3321)', () => {
    expect(transferAmountPrefill(1200)).toBe('1200,00')
    expect(parseTransferAmount(transferAmountPrefill(2641.92))).toBe('2641.92')
    expect(transferAmountPrefill(undefined)).toBe('')
  })
})
