import { describe, expect, it } from 'vitest'
import { validateLineNumber } from './line-number-input'

describe('validateLineNumber', () => {
  it.each([
    ['price', '1.200', 1200],
    ['price', '1.234,50', 1234.5],
    ['price', '12,5', 12.5],
    ['price', '12.5', 12.5],
    ['qty', '1.5', 1.5],
    ['qty', '0,125', 0.125],
    ['hours', '1,25', 1.25],
  ] as const)('accepts %s %j as %d', (kind, raw, value) => {
    expect(validateLineNumber(kind, raw)).toEqual({ ok: true, value })
  })

  it.each([
    ['price', '-1', 'priceNegative'],
    ['price', '12,345', 'tooManyDecimals'],
    ['price', 'abc', 'notANumber'],
    ['price', '', 'priceNegative'],
    ['qty', '0', 'qtyPositive'],
    ['qty', '1,2345', 'tooManyDecimals'],
    ['hours', '1,255', 'tooManyDecimals'],
  ] as const)('rejects %s %j with %s', (kind, raw, error) => {
    expect(validateLineNumber(kind, raw)).toEqual({ ok: false, error })
  })
})
