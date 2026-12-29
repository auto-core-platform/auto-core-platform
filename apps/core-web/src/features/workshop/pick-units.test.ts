import { describe, expect, it } from 'vitest'
import {
  formatPickQuantityDraft,
  getPickQuantityInputProps,
  getPickQuantityReadings,
  hasPickQuantity,
  isFractionalUnit,
  parsePickQuantity,
} from './pick-units'

describe('pick-units', () => {
  it('treats litre, metre and weight units as fractional, everything else as whole', () => {
    expect(['l', 'L', 'm', 'kg'].every(isFractionalUnit)).toBe(true)
    expect(['pcs', 'banane', '', null, undefined].some(isFractionalUnit)).toBe(false)
  })

  it('accepts a comma or dot decimal for a litre article', () => {
    expect(parsePickQuantity('4,5', 'l', 'de')).toBe(4.5)
    expect(parsePickQuantity('4.5', 'l', 'de')).toBe(4.5)
    expect(parsePickQuantity('0,001', 'm', 'de')).toBe(0.001)
  })

  it('rejects more than three decimals, negatives and text for a litre article', () => {
    expect(parsePickQuantity('1,0005', 'l', 'de')).toBeNull()
    expect(parsePickQuantity('-1', 'l', 'de')).toBeNull()
    expect(parsePickQuantity('abc', 'l', 'de')).toBeNull()
  })

  it('rejects fractions for a piece article but keeps whole numbers', () => {
    expect(parsePickQuantity('0,5', 'pcs', 'de')).toBeNull()
    expect(parsePickQuantity('0.5', null, 'de')).toBeNull()
    expect(parsePickQuantity('3', 'pcs', 'de')).toBe(3)
  })

  it.each([
    ['1.200', 'pcs', 1200],
    ['1 200', 'pcs', 1200],
    ['1.200', 'l', 1200],
    ['1.200,5', 'l', 1200.5],
    ['4,5', 'l', 4.5],
    ['4.5', 'l', 4.5],
  ])('reads "%s" (%s) the way the German page shows numbers', (raw, unit, expected) => {
    expect(parsePickQuantity(raw, unit, 'de')).toBe(expected)
  })

  it('does not guess "1.200" in the English UI', () => {
    expect(parsePickQuantity('1.200', 'l', 'en')).toBeNull()
    expect(parsePickQuantity('1,200', 'pcs', 'en')).toBe(1200)
    expect(getPickQuantityReadings('1.200', 'en')).toMatchObject({ grouped: 1200, decimal: 1.2 })
    expect(getPickQuantityReadings('1.200', 'de')).toBeNull()
    expect(hasPickQuantity('1.200', 'en')).toBe(true)
    expect(['', '0', 'abc', '-1'].some((raw) => hasPickQuantity(raw, 'de'))).toBe(false)
  })

  it.each(['de', 'en'])('pre-fills a text it reads back unchanged (%s)', (language) => {
    for (const value of [2, 1.125, 1500, 0.3 - 0.1]) {
      const text = formatPickQuantityDraft(value, language)
      expect(parsePickQuantity(text, 'l', language)).toBeCloseTo(value, 3)
    }
  })

  it('uses a text field for every unit, with a decimal keypad for litres only', () => {
    expect(getPickQuantityInputProps('l')).toMatchObject({ type: 'text', inputMode: 'decimal' })
    expect(getPickQuantityInputProps('pcs')).toMatchObject({ type: 'text', inputMode: 'numeric' })
  })
})
