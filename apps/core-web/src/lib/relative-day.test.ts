import { describe, expect, it } from 'vitest'
import { resolveRelativeDay } from '@/lib/relative-day'

describe('resolveRelativeDay', () => {
  const now = new Date(2026, 11, 7, 15, 30)

  it('resolves today to local midnight', () => {
    expect(resolveRelativeDay('today', now)).toBe(new Date(2026, 11, 7).toISOString())
  })

  it('resolves tomorrow to the next local midnight, also across a month end', () => {
    expect(resolveRelativeDay('tomorrow', now)).toBe(new Date(2026, 11, 8).toISOString())
    expect(resolveRelativeDay('tomorrow', new Date(2026, 11, 31, 23, 59))).toBe(new Date(2027, 0, 1).toISOString())
  })

  it('keeps other values unchanged', () => {
    expect(resolveRelativeDay('2026-12-07T00:00:00.000Z', now)).toBe('2026-12-07T00:00:00.000Z')
  })
})
