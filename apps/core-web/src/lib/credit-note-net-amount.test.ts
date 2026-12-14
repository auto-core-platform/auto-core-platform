import { describe, expect, it } from 'vitest'
import {
  previewAmountGross,
  resolveNetAmount,
  sumAmountPreview,
  toAmountApiLines,
  validateNetAmount,
  type AmountCreditLine,
} from './credit-note-net-amount'

const line = (value: string): AmountCreditLine => ({
  originalItemId: 'a',
  description: 'Anhängerkupplung',
  taxRate: 20,
  remainingNet: '890.00',
  remainingTax: '178.00',
  remainingGross: '1068.00',
  value,
})

describe('credit-note-net-amount', () => {
  it('resolves euros and percent of the remaining net, accepting a decimal comma', () => {
    expect(resolveNetAmount('200,5', 'EUR', '890.00')).toBe(200.5)
    expect(resolveNetAmount('10', 'PERCENT', '890.00')).toBe(89)
    expect(resolveNetAmount('0', 'EUR', '890.00')).toBeNull()
    expect(resolveNetAmount('abc', 'EUR', '890.00')).toBeNull()
  })

  it('validates empty, above-remaining and above-100-percent input', () => {
    expect(validateNetAmount(line('200'), 'EUR')).toBeNull()
    expect(validateNetAmount(line('x'), 'EUR')?.key).toBe('creditNotes.validation.invalidAmount')
    expect(validateNetAmount(line('890.01'), 'EUR')?.key).toBe('creditNotes.validation.exceedsRemainingAmount')
    expect(validateNetAmount(line('101'), 'PERCENT')?.key).toBe('creditNotes.validation.invalidPercent')
    expect(validateNetAmount(line('100'), 'PERCENT')).toBeNull()
  })

  it('previews gross with VAT and the exact remaining gross when everything is credited', () => {
    expect(previewAmountGross(line(''), 200)).toBe(240)
    expect(previewAmountGross(line(''), 890)).toBe(1068)
  })

  it('builds API lines and the preview sum from valid lines only', () => {
    expect(toAmountApiLines([line('200'), { ...line('999'), originalItemId: 'b' }, { ...line(''), originalItemId: 'c' }], 'EUR')).toEqual([
      { originalItemId: 'a', netAmount: '200.00' },
    ])
    expect(sumAmountPreview([line('200'), line('999')], 'EUR')).toBe(240)
  })
})
