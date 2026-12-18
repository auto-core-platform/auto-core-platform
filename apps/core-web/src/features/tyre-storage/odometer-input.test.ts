import { describe, expect, it } from 'vitest'
import { formatOdometer, parseOdometer } from './odometer-input'

describe('odometer input', () => {
  it.each(['45.300', '45,300', '45 300', '45300'])('parses "%s" as 45300', (raw) => {
    expect(parseOdometer(raw)).toEqual({ valid: true, value: 45300 })
  })
  it('treats an empty field as valid without a value', () => {
    expect(parseOdometer('  ')).toEqual({ valid: true })
  })
  it.each(['abc', '45,3', '12.345,6', '45.30', '-5', '12345678'])('rejects "%s"', (raw) => {
    expect(parseOdometer(raw).valid).toBe(false)
  })
  it.each([['-5', 'negative'], ['12345678', 'too_large'], ['abc', 'format']])('names the problem of "%s"', (raw, problem) => {
    expect(parseOdometer(raw)).toEqual({ valid: false, problem })
  })
  it('formats with a thousands dot', () => {
    expect(formatOdometer('45300')).toBe('45.300')
    expect(formatOdometer('999')).toBe('999')
    expect(formatOdometer('')).toBe('')
  })
})
