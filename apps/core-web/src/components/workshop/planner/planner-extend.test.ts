import { describe, expect, it } from 'vitest'
import { extendBaseIso, extendEndByMinutes, hasExtendTrigger } from './planner-extend'

describe('extendEndByMinutes', () => {
  it('extends the end by minutes', () => {
    expect(extendEndByMinutes('2026-08-21T07:30:00.000Z', 60)).toBe('2026-08-21T08:30:00.000Z')
  })
})

describe('overdue running order (AUT-2409)', () => {
  const overdue = {
    occupancyKind: 'OVERDUE_ON_FLOOR' as const,
    status: 'IN_PROGRESS' as const,
    scheduledEndAt: '2026-12-09T16:00:00.000Z',
  }

  it('keeps the extend trigger on an overdue card', () => {
    expect(hasExtendTrigger(overdue)).toBe(true)
    expect(hasExtendTrigger({ ...overdue, occupancyKind: 'UNSCHEDULED_ON_FLOOR' })).toBe(false)
  })

  it('extends from now, not from the closing time shown on the card', () => {
    const now = new Date('2026-12-09T09:00:00.000Z')
    expect(extendBaseIso(overdue, now)).toBe('2026-12-09T09:00:00.000Z')
    expect(extendEndByMinutes(extendBaseIso(overdue, now), 30)).toBe('2026-12-09T09:30:00.000Z')
    expect(extendBaseIso({ ...overdue, occupancyKind: 'BOOKING' }, now)).toBe(overdue.scheduledEndAt)
  })
})
