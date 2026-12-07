import { describe, expect, it } from 'vitest'
import { dotAgeYears, treadLevel } from './TyreSetRecordedData'

describe('TyreSetRecordedData helpers (AUT-2091)', () => {
  it('classifies tread depth', () => {
    expect(treadLevel(1.5)).toBe('urgent')
    expect(treadLevel(3.2)).toBe('recommended')
    expect(treadLevel(4)).toBe('good')
  })

  it('derives DOT age in whole years and rejects malformed codes', () => {
    const now = new Date(Date.UTC(2026, 5, 1))
    expect(dotAgeYears('2423', now)).toBe(2)
    expect(dotAgeYears('0120', now)).toBe(6)
    expect(dotAgeYears('9923', now)).toBeNull()
    expect(dotAgeYears('abcd', now)).toBeNull()
    expect(dotAgeYears('0150', now)).toBeNull()
  })
})
