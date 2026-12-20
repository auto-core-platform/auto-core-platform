import { describe, expect, it, vi } from 'vitest'
import { resolveRelativeDay } from '@/lib/relative-day'

describe('resolveRelativeDay', () => {
  // 2026-12-07 15:30 in Vienna (UTC+1).
  const now = '2026-12-07'

  it('resolves today to the Vienna midnight', () => {
    expect(resolveRelativeDay('today', now)).toBe('2026-12-06T23:00:00.000Z')
  })

  it('resolves tomorrow to the next Vienna midnight, also across a month end', () => {
    expect(resolveRelativeDay('tomorrow', now)).toBe('2026-12-07T23:00:00.000Z')
    expect(resolveRelativeDay('tomorrow', '2026-12-31')).toBe('2026-12-31T23:00:00.000Z')
  })

  it('defaults to the Vienna day, not the UTC day, just after Vienna midnight', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T23:30:00Z'))
    expect(resolveRelativeDay('today')).toBe('2026-12-19T23:00:00.000Z')
    vi.setSystemTime(new Date('2026-12-19T22:30:00Z'))
    expect(resolveRelativeDay('today')).toBe('2026-12-18T23:00:00.000Z')
    vi.useRealTimers()
  })

  it('uses the summer offset in summer', () => {
    expect(resolveRelativeDay('today', '2026-07-01')).toBe('2026-06-30T22:00:00.000Z')
  })

  it('keeps other values unchanged', () => {
    expect(resolveRelativeDay('2026-12-07T00:00:00.000Z', now)).toBe('2026-12-07T00:00:00.000Z')
  })
})
