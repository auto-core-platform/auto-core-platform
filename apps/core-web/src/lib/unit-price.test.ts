import { describe, expect, it } from 'vitest'
import { formatUnitPrice, hasTooManyPriceDecimals, lineNetCents, parseLocalizedUnitPrice, parseUnitPrice, storedUnitPriceText } from './unit-price'

describe('unit price (AUT-3264)', () => {
  it.each([
    ['0,034', 0.034],
    ['0.034', 0.034],
    ['12,3456', 12.3456],
    ['1.234,0001', 1234.0001],
    ['1.250', 1250],
    ['3.5', 3.5],
    ['0,03456', null],
    ['0.03456', null],
    ['abc', null],
    ['', null],
  ])('reads %j as %j', (raw, expected) => {
    expect(parseUnitPrice(raw)).toBe(expected)
  })

  it('marks only readable prices with more than 4 decimals', () => {
    expect(hasTooManyPriceDecimals('0,03456')).toBe(true)
    expect(hasTooManyPriceDecimals('0,0345')).toBe(false)
    expect(hasTooManyPriceDecimals('1.250')).toBe(false)
    expect(hasTooManyPriceDecimals('abc')).toBe(false)
  })

  it('reads English writing in the English UI', () => {
    expect(parseLocalizedUnitPrice('1,500.034', 'en')).toBe(1500.034)
    expect(parseLocalizedUnitPrice('0,034', 'en')).toBeNull()
    expect(parseLocalizedUnitPrice('0,034', 'de')).toBe(0.034)
  })

  it('shows up to 4 decimals and never rounds to the cent', () => {
    expect(formatUnitPrice(0.034).replace(/\s/g, ' ')).toContain('0,034')
    expect(formatUnitPrice(17).replace(/\s/g, ' ')).toContain('17,00')
  })

  it('writes a stored price so that it reads back the same', () => {
    expect(parseUnitPrice(storedUnitPriceText('12.345'))).toBe(12.345)
    expect(parseUnitPrice(storedUnitPriceText(0.034))).toBe(0.034)
    expect(storedUnitPriceText(12.5)).toBe('12.5')
  })

  it('rounds the line to the cent, half away from zero', () => {
    expect(lineNetCents(500, 0.034)).toBe(1700)
    expect(lineNetCents(1, 0.335)).toBe(34)
    expect(lineNetCents(-1, 0.335)).toBe(-34)
  })
})
