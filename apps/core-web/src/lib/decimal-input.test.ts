import { describe, expect, it } from 'vitest'
import { parseDecimalInput, toApiDecimalString } from './decimal-input'

describe('parseDecimalInput', () => {
  it.each([['7', 7], ['7,5', 7.5], ['7.5', 7.5], [' 3,25 ', 3.25], [',5', 0.5], ['0', 0], ['-1', -1]])(
    'parses %j as %d', (raw, expected) => {
      expect(parseDecimalInput(raw)).toBe(expected)
    })

  it.each(['', '  ', 'abc', '1,2,3', '1e3', '7,5mm', '--1', ','])('rejects %j', (raw) => {
    expect(parseDecimalInput(raw)).toBeNull()
  })
})

describe('toApiDecimalString', () => {
  it.each([['0,5', '0.5'], ['0.5', '0.5'], [' 0,25 ', '0.25'], [',5', '0.5'], ['5.', '5'], ['7', '7'], ['+1,5', '1.5'], ['-1,5', '-1.5'], ['abc', 'abc'], ['1,2,3', '1,2,3']])(
    'normalizes %j to %j',
    (raw, expected) => {
      expect(toApiDecimalString(raw)).toBe(expected)
    },
  )
})
