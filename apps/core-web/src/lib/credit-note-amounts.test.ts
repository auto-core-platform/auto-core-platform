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

describe('quantity preview after an amount credit', () => {
  // 3 x 33,33 net at 20 % VAT, 10,00 net already credited as an amount (VAT 2,00).
  const afterAmountCredit = {
    remainingQuantity: '3.000',
    remainingNet: '89.99',
    remainingTax: '18.00',
    remainingGross: '107.99',
    originalQuantity: '3',
    originalNet: '99.99',
    originalTax: '20.00',
  }

  it('credits the original unit price, not the reduced remainder pro rata', () => {
    // 33,33 net + 6,67 VAT, server: min(round(99.99 / 3), 89.99) and min(round(20.00 / 3), 18.00)
    expect(previewLineGross('1', afterAmountCredit)).toBe(40)
  })

  it('caps at the remaining amount and is exact for the whole remaining quantity', () => {
    expect(previewLineGross('3', afterAmountCredit)).toBe(107.99)
    expect(previewLineGross('2', { ...afterAmountCredit, remainingNet: '50.00', remainingTax: '10.00' })).toBe(60)
  })

  it('uses the snapshot amounts incl. the global discount share (3 x 100 net, 10 % off, 20 % VAT)', () => {
    const discounted = {
      remainingQuantity: '3.000',
      remainingNet: '270.00',
      remainingTax: '54.00',
      remainingGross: '324.00',
      originalQuantity: '3',
      originalNet: '270.00',
      originalTax: '54.00',
    }
    expect(previewLineGross('1', discounted)).toBe(108)
  })

  it('AUT-2943: previews a negative line with its sign and caps by magnitude', () => {
    const deposit = {
      remainingQuantity: '2.000',
      remainingNet: '-100.00',
      remainingTax: '-20.00',
      remainingGross: '-120.00',
      originalQuantity: '2',
      originalNet: '-100.00',
      originalTax: '-20.00',
    }
    expect(previewLineGross('1', deposit)).toBe(-60)
    expect(previewLineGross('2', deposit)).toBe(-120)
    expect(previewLineGross('1', { ...deposit, remainingNet: '-30.00', remainingTax: '-6.00' })).toBe(-36)
  })

  // Server: net 0.29 / 2 = 0.145 -> 0.15, VAT 0.06 / 2 = 0.03 (0.29 at 19 % is 0.06 VAT).
  it.each([
    ['a line', '', 0.18],
    ['a negative line', '-', -0.18],
  ])('rounds half of %s of 0,29 net half up like the server', (_name, sign, gross) => {
    const amounts = { originalNet: `${sign}0.29`, originalTax: `${sign}0.06`, remainingNet: `${sign}0.29`, remainingTax: `${sign}0.06` }
    const half = { ...amounts, originalQuantity: '1', remainingQuantity: '1.000', remainingGross: `${sign}0.35` }
    expect(previewLineGross('0,5', half)).toBe(gross)
  })
})
