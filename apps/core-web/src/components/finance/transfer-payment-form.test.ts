import { describe, expect, it } from 'vitest'
import { parseTransferAmount, transferBlocker } from './transfer-payment-form'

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

  it('blocks zero, malformed and too high amounts', () => {
    for (const amount of ['', '0', 'abc', '1,234', '100,01']) {
      expect(transferBlocker({ ...valid, amount }, '2026-12-14', 100)).toBe('amount')
    }
  })

  it('blocks an empty or longer than 140 characters reference', () => {
    expect(transferBlocker({ ...valid, reference: '   ' }, '2026-12-14', 100)).toBe('reference')
    expect(transferBlocker({ ...valid, reference: 'x'.repeat(141) }, '2026-12-14', 100)).toBe('reference')
    expect(transferBlocker({ ...valid, reference: 'x'.repeat(140) }, '2026-12-14', 100)).toBeNull()
  })

  it('formats the amount for the API with a dot and two decimals', () => {
    expect(parseTransferAmount('60,5')).toBe('60.50')
  })
})
