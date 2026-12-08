import { describe, expect, it } from 'vitest'
import { previewLineGross, readCreditLineAmounts, sumGross, sumPartialPreview } from './credit-note-amounts'

describe('credit-note-amounts (AUT-1347)', () => {
  it('WHEN a snapshot has price, rate and net THEN they are read as numbers', () => {
    expect(readCreditLineAmounts({ unit_price: '890.00', tax_rate: '20.00', net: '222.50' })).toEqual({
      unitPrice: 890,
      taxRate: 20,
      net: 222.5,
    })
  })

  it('WHEN the snapshot is missing or incomplete THEN null is returned', () => {
    expect(readCreditLineAmounts(null)).toBeNull()
    expect(readCreditLineAmounts({ unit_price: '1' })).toBeNull()
  })

  it('WHEN 0,25 of 1 is credited at 1068 gross THEN the preview is 267', () => {
    expect(previewLineGross('0,25', { remainingQuantity: '1.000', remainingGross: '1068.00' })).toBe(267)
  })

  it('WHEN the full remaining quantity is credited THEN the remaining gross is exact', () => {
    expect(previewLineGross('3', { remainingQuantity: '3.000', remainingGross: '10.01' })).toBe(10.01)
  })

  it('WHEN the quantity is empty or invalid THEN the preview is 0', () => {
    expect(previewLineGross('', { remainingQuantity: '1.000', remainingGross: '10.00' })).toBe(0)
  })

  it('WHEN summing remaining lines THEN gross values add up', () => {
    expect(sumGross([{ remainingGross: '10.50' }, { remainingGross: '5.25' }])).toBe(15.75)
  })

  it('WHEN a line has a quantity error THEN it is left out of the partial preview', () => {
    const base = { remainingQuantity: '1.000', remainingGross: '10.00', quantity: '1' }
    expect(
      sumPartialPreview([{ ...base, originalItemId: 'a' }, { ...base, originalItemId: 'b' }], new Map([['b', true]])),
    ).toBe(10)
  })
})
