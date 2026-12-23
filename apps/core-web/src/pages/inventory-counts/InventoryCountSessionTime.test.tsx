import { describe, expect, it } from 'vitest'
import { isSessionCountedAtOutOfRange, parseSessionCountedAt } from './InventoryCountSessionTime'

describe('InventoryCountSessionTime helpers (AUT-3156)', () => {
  const openedAt = '2026-12-21T08:00:00.000Z'
  const now = new Date('2026-12-21T14:00:00.000Z')

  it('returns undefined for empty or invalid input', () => {
    expect(parseSessionCountedAt('')).toBeUndefined()
    expect(parseSessionCountedAt('   ')).toBeUndefined()
    expect(parseSessionCountedAt('not-a-date')).toBeUndefined()
  })

  it('parses a valid datetime-local string to ISO', () => {
    const iso = parseSessionCountedAt('2026-12-21T10:00')
    expect(iso).toBe(new Date('2026-12-21T10:00').toISOString())
  })

  it('flags timestamps before openedAt or in the future as out of range', () => {
    expect(isSessionCountedAtOutOfRange('', openedAt, now)).toBe(false)
    expect(isSessionCountedAtOutOfRange('2026-12-21T10:00:00.000Z', openedAt, now)).toBe(false)
    expect(isSessionCountedAtOutOfRange('2026-12-21T07:30:00.000Z', openedAt, now)).toBe(true)
    expect(isSessionCountedAtOutOfRange('2026-12-21T14:30:00.000Z', openedAt, now)).toBe(true)
  })
})
