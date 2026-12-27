import { describe, expect, it } from 'vitest'
import { labelCopiesFor, parseLabelCopies } from './label-copies'

describe('label copies (AUT-3144)', () => {
  it.each([
    [1, 1],
    [12, 12],
    [2.5, 3],
    [0.2, 1],
    [5000, 200],
  ])('presets %s booked units as %s labels', (quantity, copies) => {
    expect(labelCopiesFor(quantity)).toBe(copies)
  })

  it.each(['', '0', '201', '2,5', 'abc'])('rejects the count %j', (text) => {
    expect(parseLabelCopies(text)).toBeNull()
  })

  it('reads a whole number in range', () => {
    expect(parseLabelCopies(' 24 ')).toBe(24)
  })
})
