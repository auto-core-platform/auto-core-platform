import { describe, expect, it } from 'vitest'
import { getPickQuantityInputProps, isFractionalUnit, parsePickQuantity } from './pick-units'

describe('pick-units', () => {
  it('treats litre, metre and weight units as fractional, everything else as whole', () => {
    expect(['l', 'L', 'm', 'kg'].every(isFractionalUnit)).toBe(true)
    expect(['pcs', 'banane', '', null, undefined].some(isFractionalUnit)).toBe(false)
  })

  it('accepts a comma or dot decimal for a litre article', () => {
    expect(parsePickQuantity('4,5', 'l')).toBe(4.5)
    expect(parsePickQuantity('4.5', 'l')).toBe(4.5)
    expect(parsePickQuantity('0,001', 'm')).toBe(0.001)
  })

  it('rejects more than three decimals, negatives and text for a litre article', () => {
    expect(parsePickQuantity('1,0005', 'l')).toBeNull()
    expect(parsePickQuantity('-1', 'l')).toBeNull()
    expect(parsePickQuantity('abc', 'l')).toBeNull()
  })

  it('rejects fractions for a piece article but keeps whole numbers', () => {
    expect(parsePickQuantity('0,5', 'pcs')).toBeNull()
    expect(parsePickQuantity('0.5', null)).toBeNull()
    expect(parsePickQuantity('3', 'pcs')).toBe(3)
  })

  it('uses a decimal text field for litres and a whole-number field for pieces', () => {
    expect(getPickQuantityInputProps('l')).toEqual({ type: 'text', inputMode: 'decimal' })
    expect(getPickQuantityInputProps('pcs')).toMatchObject({ type: 'number', step: '1' })
    expect(getPickQuantityInputProps('pcs', 2)).toMatchObject({ max: '2' })
  })
})
