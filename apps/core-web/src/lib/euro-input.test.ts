import { describe, expect, it } from 'vitest'
import { parseEuroInput, parseEuroToCents } from './euro-input'

describe('euro input', () => {
  it.each([
    ['39,50', 3950],
    ['39.5', 3950],
    ['1.250', 125000],
    ['1.250,00', 125000],
    ['1250', 125000],
    ['25,5', 2550],
    ['1.250,5', 125050],
    ['14.814,80', 1481480],
    ['1.200', 120000],
    ['1234.50', 123450],
    ['1.234,50', 123450],
  ])('parses %j as %d cents', (raw, cents) => {
    expect(parseEuroToCents(raw)).toBe(cents)
  })

  it.each(['', '-1', 'abc', '1.25.0', '1,2,3', '12,345', '1.2500'])('rejects %j', (raw) => {
    expect(parseEuroToCents(raw)).toBeNull()
  })

  it('returns euros, never 1,20 for "1.200"', () => {
    expect(parseEuroInput('1.200')).toBe(1200)
    expect(parseEuroInput('1200,5')).toBe(1200.5)
    expect(parseEuroInput('x')).toBeNull()
  })
})
