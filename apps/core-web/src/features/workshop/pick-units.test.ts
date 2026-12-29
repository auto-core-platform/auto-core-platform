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

  // One reader for both UI languages: the shared German one of the stock transfers (AUT-3541).
  it.each([
    ['1.200', 'pcs', 1200],
    ['1.200', 'l', 1200],
    ['1.200,5', 'l', 1200.5],
    ['4,5', 'l', 4.5],
    ['4.5', 'l', 4.5],
    // A dot that cannot group thousands stays a decimal point.
    ['1234.500', 'l', 1234.5],
    ['1,200', 'l', 1.2],
    ['1,200', 'pcs', null],
    ['1.2', 'pcs', null],
  ])('reads "%s" (%s) the way the drawer shows numbers', (raw, unit, expected) => {
    expect(parsePickQuantity(raw, unit)).toBe(expected)
  })

  it('uses a text field for every unit, with a decimal keypad for litres only', () => {
    expect(getPickQuantityInputProps('l')).toMatchObject({ type: 'text', inputMode: 'decimal' })
    expect(getPickQuantityInputProps('pcs')).toMatchObject({ type: 'text', inputMode: 'numeric' })
  })
})
