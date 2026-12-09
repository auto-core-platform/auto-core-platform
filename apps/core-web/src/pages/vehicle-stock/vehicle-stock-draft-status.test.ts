import { describe, expect, it } from 'vitest'
import { draftAgeInDays } from './vehicle-stock-draft-status'

const now = new Date('2026-12-09T12:00:00Z')

describe('draftAgeInDays', () => {
  it('counts whole days since creation', () => {
    expect(draftAgeInDays('2026-12-09T01:00:00Z', now)).toBe(0)
    expect(draftAgeInDays('2026-12-01T11:00:00Z', now)).toBe(8)
  })
  it('returns null without a usable date and never goes negative', () => {
    expect(draftAgeInDays(null, now)).toBeNull()
    expect(draftAgeInDays('nope', now)).toBeNull()
    expect(draftAgeInDays('2026-12-10T12:00:00Z', now)).toBe(0)
  })
})
