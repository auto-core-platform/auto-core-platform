import { describe, expect, it } from 'vitest'
import { formatNumberDisplay, formatNumberDraft, parseLocalizedNumber } from './localized-number'

const value = (raw: string, language = 'de') => {
  const parsed = parseLocalizedNumber(raw, language)
  return parsed.status === 'ok' ? parsed.value : parsed.status
}

describe('parseLocalizedNumber', () => {
  it.each([
    ['1.200', 1200],
    ['1.200,50', 1200.5],
    ['12,5', 12.5],
    ['12.5', 12.5],
    ['1 200', 1200],
    ['1\u00a0200,5', 1200.5],
    ['1.234.567', 1234567],
    ['1,234.50', 1234.5],
    ['1,200', 1.2],
    ['0.200', 0.2],
    [' -12,5 ', -12.5],
  ])('German UI reads "%s" as %d', (raw, expected) => {
    expect(value(raw)).toBe(expected)
  })

  it.each(['', 'abc', '1 2', '12.34.56', '1.20,5', '1e5', '-', '1.200 000'])('rejects "%s"', (raw) => {
    expect(value(raw)).toBe('invalid')
  })

  it('reads the English format in the English UI and asks about "1.200"', () => {
    expect(value('1,200', 'en')).toBe(1200)
    expect(value('1,200.5', 'en')).toBe(1200.5)
    expect(value('1.200,50', 'en')).toBe(1200.5)
    expect(value('12,5', 'en')).toBe(12.5)
    expect(value('12.5', 'en')).toBe(12.5)
    expect(value('1 200', 'en')).toBe(1200)
    expect(parseLocalizedNumber('1.200', 'en')).toEqual({ status: 'ambiguous', grouped: 1200, decimal: 1.2 })
  })

  it.each(['de', 'en'])('reads its own editable text back unchanged (%s)', (language) => {
    for (const stored of [0, 12.5, 1.125, 1200, 1234567.891, -1200.5]) {
      expect(value(formatNumberDraft(stored, language), language)).toBe(stored)
    }
  })

  it('shows numbers in the UI language', () => {
    expect(formatNumberDisplay(1200, 'de')).toBe('1.200')
    expect(formatNumberDisplay(12.5, 'de')).toBe('12,5')
    expect(formatNumberDisplay(1200, 'en')).toBe('1,200')
    expect(formatNumberDisplay(12.5, 'en')).toBe('12.5')
  })
})
