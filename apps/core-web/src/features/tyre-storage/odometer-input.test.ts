import { describe, expect, it } from 'vitest'
import { formatOdometer, sanitizeOdometer } from './odometer-input'

describe('odometer input', () => {
  it.each(['45.300', '45,300', '45 300', '45300'])('normalises "%s" to 45300', (raw) => {
    expect(sanitizeOdometer(raw)).toBe('45300')
  })
  it('drops letters and leading zeros', () => {
    expect(sanitizeOdometer('abc')).toBe('')
    expect(sanitizeOdometer('0012')).toBe('12')
  })
  it('formats with a thousands dot', () => {
    expect(formatOdometer('45300')).toBe('45.300')
    expect(formatOdometer('999')).toBe('999')
    expect(formatOdometer('')).toBe('')
  })
})
