import { describe, expect, it } from 'vitest'
import { changedStockLevel, parseStockLevel } from './stock-level'

describe('parseStockLevel (AUT-3142)', () => {
  it.each([
    ['', '', 'pcs', null, null],
    ['2', '6', 'pcs', 2, 6],
    ['0', '', 'pcs', 0, null],
    ['1,5', '10', 'l', 1.5, 10],
    // Like every quantity field: the dot groups thousands.
    ['1.000', '2.000', 'pcs', 1000, 2000],
    ['1,125', '2.5', 'l', 1.125, 2.5],
  ])('WHEN "%s" / "%s" in %s is typed THEN it is valid', (minStock, refillTo, unit, min, refill) => {
    expect(parseStockLevel({ minStock, refillTo }, unit)).toEqual({ values: { min_stock: min, refill_to: refill }, errors: {}, valid: true })
  })

  it.each([
    ['-1', '', 'pcs', { minStock: 'invalid' }],
    ['abc', '', 'pcs', { minStock: 'invalid' }],
    ['2000000', '', 'pcs', { minStock: 'invalid' }],
    ['1,5', '', 'pcs', { minStock: 'whole' }],
    ['2,5', '', 'Stk', { minStock: 'whole' }],
    ['1,2345', '', 'l', { minStock: 'invalid' }],
    ['', '6', 'pcs', { refillTo: 'needsMin' }],
    ['8', '6', 'pcs', { refillTo: 'belowMin' }],
  ])('WHEN "%s" / "%s" in %s is typed THEN it is refused', (minStock, refillTo, unit, errors) => {
    expect(parseStockLevel({ minStock, refillTo }, unit)).toMatchObject({ errors, valid: false })
  })

  it('WHEN neither value of an edit was touched THEN none is sent, else both', () => {
    const base = { minStock: '2', refillTo: '6', unit: 'pcs' }
    expect(changedStockLevel(base, { ...base })).toEqual({})
    expect(changedStockLevel(base, { ...base, refillTo: '' })).toEqual({ min_stock: 2, refill_to: null })
  })
})
