import { describe, expect, it } from 'vitest'
import { normalizeGermanQuantity, parseGermanQuantity } from './german-quantity'

describe('parseGermanQuantity', () => {
  it.each([
    ['1.200', 1200],
    ['1.500', 1500],
    ['1.200,5', 1200.5],
    ['1.234.567', 1234567],
    [' 1200 ', 1200],
    ['2,5', 2.5],
    ['2.5', 2.5],
    ['0.125', 0.125],
    ['-1.200', -1200],
    ['0', 0],
  ])('reads %j as %d', (text, expected) => {
    expect(parseGermanQuantity(text)).toBe(expected)
  })

  it.each(['', 'abc', '1,200.5', '1.20.0', '1,2,3', '1e3', ',5'])('refuses %j', (text) => {
    expect(parseGermanQuantity(text)).toBeNaN()
  })

  it('keeps unreadable text so validation can refuse it', () => {
    expect(normalizeGermanQuantity(' 1,200.5 ')).toBe('1,200.5')
  })
})
