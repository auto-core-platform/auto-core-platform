import { describe, expect, it } from 'vitest'
import { getLineErrors, hasInvalidLines } from './sales-order-form'

const ok = { description: 'Filter', quantity: 1, unit_price: 0, tax_rate: 20 }

describe('getLineErrors', () => {
  it('accepts a valid line, including a price of 0', () => {
    expect(getLineErrors(ok)).toEqual({})
    expect(hasInvalidLines([ok])).toBe(false)
  })

  it.each([
    [{ quantity: 0 }, { quantity: 'quantityPositive' }],
    [{ quantity: -3 }, { quantity: 'quantityPositive' }],
    [{ quantity: Number.NaN }, { quantity: 'quantityPositive' }],
    [{ unit_price: -10 }, { unit_price: 'priceNegative' }],
    [{ description: '   ' }, { description: 'descriptionRequired' }],
  ])('flags %j', (patch, expected) => {
    expect(getLineErrors({ ...ok, ...patch })).toEqual(expected)
    expect(hasInvalidLines([ok, { ...ok, ...patch }])).toBe(true)
  })
})
