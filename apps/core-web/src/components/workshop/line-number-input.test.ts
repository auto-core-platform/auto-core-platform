import { describe, expect, it } from 'vitest'
import { validateLineNumber } from './line-number-input'

describe('validateLineNumber caps (AUT-2495)', () => {
  it.each([
    ['price', '99999999999'],
    ['price', '100000000,00'],
    ['qty', '10000000'],
    ['hours', '100000000'],
  ] as const)('%s %s is too large and never corrected', (kind, raw) => {
    expect(validateLineNumber(kind, raw)).toEqual({ ok: false, error: 'tooLarge' })
  })

  it.each([
    ['price', '99999999,99', 99_999_999.99],
    ['qty', '9999999.999', 9_999_999.999],
    ['hours', '99999999.99', 99_999_999.99],
  ] as const)('%s %s at the maximum is accepted', (kind, raw, value) => {
    expect(validateLineNumber(kind, raw)).toEqual({ ok: true, value })
  })
})
