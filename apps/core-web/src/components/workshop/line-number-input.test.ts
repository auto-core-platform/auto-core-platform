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
    ['price', '1.2345', 'tooManyDecimals'],
    ['price', 'abc', 'notANumber'],
    ['price', '', 'priceNegative'],
    ['qty', '0', 'qtyPositive'],
    ['qty', '1,2345', 'tooManyDecimals'],
    ['hours', '1,255', 'tooManyDecimals'],
  ] as const)('rejects %s %j with %s', (kind, raw, error) => {
    expect(validateLineNumber(kind, raw)).toEqual({ ok: false, error })
  })
})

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
    ['qty', '9999999,999', 9_999_999.999],
    ['hours', '99999999.99', 99_999_999.99],
  ] as const)('%s %s at the maximum is accepted', (kind, raw, value) => {
    expect(validateLineNumber(kind, raw)).toEqual({ ok: true, value })
  })
})

describe('validateLineNumber reads the thousands dot the same in every field (AUT-4052)', () => {
  for (const kind of ['qty', 'price', 'hours'] as const) {
    it.each([
      ['1.200', 1200],
      ['1 200', 1200],
      ['1.200,5', 1200.5],
      ['0,5', 0.5],
      ['1,25', 1.25],
      ['1.25', 1.25],
      ['1.2', 1.2],
    ])(`${kind} reads %j as %d`, (raw, value) => {
      expect(validateLineNumber(kind, raw)).toEqual({ ok: true, value })
    })

    it.each(['1234.500', '01.200', '1,200.50', '1.20.000', '1 2'])(`${kind} refuses the unclear %j`, (raw) => {
      expect(validateLineNumber(kind, raw)).toEqual({ ok: false, error: 'notANumber' })
    })
  }

  it.each([
    ['qty', '0.500', { ok: true, value: 0.5 }],
    ['price', '0.500', { ok: false, error: 'tooManyDecimals' }],
    ['hours', '0.500', { ok: false, error: 'tooManyDecimals' }],
  ] as const)('%s %j has a leading zero, so the dot is a decimal point', (kind, raw, result) => {
    expect(validateLineNumber(kind, raw)).toEqual(result)
  })
})
