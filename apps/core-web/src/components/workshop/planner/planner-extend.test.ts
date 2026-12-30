import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import {
  endProblem,
  extendBaseIso,
  extendEndByMinutes,
  hasExtendTrigger,
  mayShorten,
  missedPickup,
  resizedEndIso,
} from './planner-extend'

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

describe('duration changes (AUT-4140)', () => {
  const booking = plannerBooking('0060', '08:00', '10:00')
  const running = { ...booking, status: 'IN_PROGRESS' as const }

  it('keeps the minimum duration of 30 minutes', () => {
    expect(endProblem(booking, '2026-08-21T08:30:00.000Z')).toBeNull()
    expect(endProblem(booking, '2026-08-21T08:15:00.000Z')).toBe('tooShort')
    expect(endProblem(booking, booking.scheduledEndAt)).toBe('unchanged')
  })

  it('only allows a later end for a running order, unless the car is away', () => {
    const now = new Date('2026-08-21T09:00:00.000Z')
    expect(mayShorten(running)).toBe(false)
    expect(endProblem(running, '2026-08-21T09:30:00.000Z', now)).toBe('running')
    expect(endProblem(running, '2026-08-21T10:30:00.000Z', now)).toBeNull()
    expect(mayShorten({ ...running, carWithCustomer: true })).toBe(true)
  })

  it('snaps an edge drag to 30-minute steps and stops at the minimum', () => {
    expect(resizedEndIso(booking, Date.parse('2026-08-21T10:50:00.000Z'))).toBe('2026-08-21T11:00:00.000Z')
    expect(resizedEndIso(booking, Date.parse('2026-08-21T10:10:00.000Z'))).toBeNull()
    expect(resizedEndIso(booking, Date.parse('2026-08-21T06:00:00.000Z'))).toBe('2026-08-21T08:30:00.000Z')
    expect(resizedEndIso(running, Date.parse('2026-08-21T09:00:00.000Z'))).toBeNull()
  })

  it('names the promised pickup only when the changed end lies after it', () => {
    const previous = { startIso: booking.scheduledStartAt, endIso: booking.scheduledEndAt }
    const next = { startIso: booking.scheduledStartAt, endIso: '2026-08-21T11:00:00.000Z' }
    const pickup = '2026-08-21T10:30:00.000Z'
    expect(missedPickup(pickup, previous, next)).toBe(pickup)
    expect(missedPickup('2026-08-21T11:00:00.000Z', previous, next)).toBeNull()
    expect(missedPickup(undefined, previous, next)).toBeNull()
    expect(missedPickup(pickup, previous, previous)).toBeNull()
    // AUT-4146: a move that changes the start is checked too.
    const later = { startIso: '2026-08-28T07:30:00.000Z', endIso: '2026-08-28T09:00:00.000Z' }
    expect(missedPickup(pickup, previous, later)).toBe(pickup)
  })
})
