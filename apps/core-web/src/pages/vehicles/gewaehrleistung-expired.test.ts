import { describe, expect, it } from 'vitest'
import { daysExpiredSince } from './gewaehrleistung-expired'

describe('daysExpiredSince', () => {
  const now = new Date('2026-12-06T10:00:00Z')

  it('WHEN the Basisfrist ended yesterday THEN it is expired for 1 day', () => {
    expect(daysExpiredSince('2026-12-05', now)).toBe(1)
    expect(daysExpiredSince('2026-11-06T00:00:00.000Z', now)).toBe(30)
  })

  it('WHEN the Basisfrist ends today or later THEN it is not expired', () => {
    expect(daysExpiredSince('2026-12-06', now)).toBe(0)
    expect(daysExpiredSince('2027-01-10', now)).toBe(0)
  })

  it('WHEN it is just after midnight in Vienna THEN the Vienna day counts, not the UTC day', () => {
    expect(daysExpiredSince('2026-12-05', new Date('2026-12-05T23:30:00Z'))).toBe(1)
  })
})
