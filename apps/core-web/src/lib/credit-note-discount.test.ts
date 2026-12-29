import { describe, expect, it } from 'vitest'
import { discountInUnit, readDiscountInput, toInputDecimal } from './credit-note-discount'

const proposal = { lines: [], discountNet: '83.33', discountGross: '100.00', eligibleNet: '1000.00', totalGross: '100.00' }

describe('credit-note-discount', () => {
  it('reads a typed total with a decimal comma and rejects unusable text', () => {
    expect(readDiscountInput('100', 'GROSS')).toEqual({ request: { unit: 'GROSS', value: '100.00' } })
    expect(readDiscountInput('83,33', 'NET')).toEqual({ request: { unit: 'NET', value: '83.33' } })
    expect(readDiscountInput('1,005', 'NET')).toEqual({ request: { unit: 'NET', value: '1.01' } })
    expect(readDiscountInput(' ', 'NET')).toBeNull()
    expect(readDiscountInput('abc', 'GROSS')).toEqual({ error: 'creditNotes.validation.invalidAmount' })
    expect(readDiscountInput('101', 'PERCENT')).toEqual({ error: 'creditNotes.validation.invalidPercent' })
  })

  it('converts a distributed discount between gross, net and percent', () => {
    expect(discountInUnit(proposal, 'GROSS')).toBe('100.00')
    expect(discountInUnit(proposal, 'NET')).toBe('83.33')
    expect(discountInUnit(proposal, 'PERCENT')).toBe('8.33')
    expect(toInputDecimal('8.33', 'de')).toBe('8,33')
    expect(toInputDecimal('8.33', 'en')).toBe('8.33')
  })
})
