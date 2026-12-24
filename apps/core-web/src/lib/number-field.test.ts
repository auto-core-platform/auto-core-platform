import { describe, expect, it } from 'vitest'
import { formatNumberValue, INVALID_NUMBER, toNumberValue } from './number-field'

describe('number field values', () => {
  it.each([
    ['amount', '12500', '12500'],
    ['amount', '12.500', '12500'],
    ['amount', '12.500,00', '12500'],
    ['amount', '14.990', '14990'],
    ['amount', '1.500', '1500'],
    ['integer', '125.000', '125000'],
    ['year', '2019', '2019'],
    ['amount', '  ', ''],
  ] as const)('reads German %s %j as %j', (kind, text, value) => {
    expect(toNumberValue(text, kind, 'de')).toBe(value)
  })

  it.each([
    ['amount', '12.500.00'],
    ['amount', '12,345'],
    ['amount', '-5'],
    ['integer', '125,5'],
    ['year', '2.019'],
    ['year', '19'],
  ] as const)('marks unclear %s %j as invalid', (kind, text) => {
    expect(toNumberValue(text, kind, 'de')).toBe(INVALID_NUMBER)
    expect(Number(INVALID_NUMBER)).toBeNaN()
  })

  it('reads and formats in the UI language', () => {
    expect(toNumberValue('12,500.00', 'amount', 'en')).toBe('12500')
    expect(toNumberValue('12.500,00', 'amount', 'en')).toBe(INVALID_NUMBER)
    expect(formatNumberValue('12500', 'amount', 'de')).toBe('12.500,00')
    expect(formatNumberValue('12500', 'amount', 'en')).toBe('12,500.00')
    expect(formatNumberValue('125000', 'integer', 'de')).toBe('125.000')
    expect(formatNumberValue('2019', 'year', 'de')).toBe('2019')
    expect(formatNumberValue('', 'amount', 'de')).toBe('')
    expect(formatNumberValue(INVALID_NUMBER, 'amount', 'de')).toBe(INVALID_NUMBER)
  })
})
