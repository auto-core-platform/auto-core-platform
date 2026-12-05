import { describe, expect, it } from 'vitest'
import { parseDecimalInput } from './decimal-input'

describe('parseDecimalInput', () => {
  it.each([['7', 7], ['7,5', 7.5], ['7.5', 7.5], [' 3,25 ', 3.25], [',5', 0.5], ['0', 0], ['-1', -1]])(
    'parses %j as %d', (raw, expected) => {
      expect(parseDecimalInput(raw)).toBe(expected)
    })

  it.each(['', '  ', 'abc', '1,2,3', '1e3', '7,5mm', '--1', ','])('rejects %j', (raw) => {
    expect(parseDecimalInput(raw)).toBeNull()
  })
})
