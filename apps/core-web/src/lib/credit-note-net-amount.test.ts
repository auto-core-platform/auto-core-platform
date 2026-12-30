import { describe, expect, it } from 'vitest'
import {
  previewAmountGross,
  previewRowGross,
  resolveNetAmount,
  sumAmountPreview,
  toAmountApiLines,
  toQuantityApiLines,
  validateAmountRow,
  validateNetAmount,
  type AmountCreditLine,
} from './credit-note-net-amount'

const line = (value: string, quantity = '', originalItemId = 'a'): AmountCreditLine => ({
  originalItemId,
  description: 'Anhängerkupplung',
  taxRate: 20,
  remainingQuantity: '1.000',
  remainingNet: '890.00',
  remainingTax: '178.00',
  remainingGross: '1068.00',
  value,
  quantity,
})

describe('credit-note-net-amount', () => {
  it('resolves euros, accepting a decimal comma', () => {
    expect(resolveNetAmount('200,5')).toBe(200.5)
    expect(resolveNetAmount('0')).toBeNull()
    expect(resolveNetAmount('abc')).toBeNull()
  })

  it('validates unusable and above-remaining amounts and quantities', () => {
    expect(validateNetAmount(line('200'))).toBeNull()
    expect(validateNetAmount(line('x'))?.key).toBe('creditNotes.validation.invalidAmount')
    expect(validateNetAmount(line('890.01'))?.key).toBe('creditNotes.validation.exceedsRemainingAmount')
    expect(validateAmountRow(line(''))).toBeNull()
    expect(validateAmountRow(line('', '2'))?.key).toBe('creditNotes.validation.exceedsRemaining')
  })

  it('previews gross with VAT and the exact remaining gross when everything is credited', () => {
    expect(previewAmountGross(line(''), 200)).toBe(240)
    expect(previewAmountGross(line(''), 890)).toBe(1068)
  })

  // Net, rate and gross as the server's halfUpTax calculates them.
  it.each([
    ['1,45', 10, 1.6],
    ['42,50', 19, 50.58],
  ])('rounds the VAT of %s net at %i %% half up like the server', (value, taxRate, gross) => {
    const row = { ...line(value), taxRate, remainingNet: '100.00', remainingTax: '19.00', remainingGross: '119.00' }
    expect(previewRowGross(row)).toBe(gross)
    expect(sumAmountPreview([row])).toBe(gross)
  })

  it('rounds a typed third decimal half up', () => {
    expect(resolveNetAmount('1,005')).toBe(1.01)
  })

  it('builds API lines and the preview sum from valid rows, amounts and quantities combined', () => {
    const rows = [line('200'), line('999', '', 'b'), line('', '', 'c'), line('', '1', 'd')]
    expect(toAmountApiLines(rows)).toEqual([{ originalItemId: 'a', netAmount: '200.00' }])
    expect(toQuantityApiLines(rows)).toEqual([{ originalItemId: 'd', quantity: '1' }])
    expect(sumAmountPreview(rows)).toBe(240 + 1068)
  })
})
