import { describe, expect, it } from 'vitest'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { occupancyOf, overdueDaysOf, sortOverdueFirst } from './loaner-fleet-occupancy'

const NOW = new Date('2026-12-10T12:00:00.000Z')

function booking(over: Partial<LoanerBooking>): LoanerBooking {
  return {
    id: 'b',
    loanerVehicleId: 'v1',
    plannedFrom: '2026-12-01T08:00:00.000Z',
    plannedTo: '2026-12-11T08:00:00.000Z',
    status: 'RESERVED',
    ...over,
  } as LoanerBooking
}

describe('loaner fleet occupancy', () => {
  it('finds the current loan and the earliest upcoming reservation', () => {
    const result = occupancyOf(
      [
        booking({ id: 'out', status: 'HANDED_OVER' }),
        booking({ id: 'late', plannedFrom: '2026-12-20T08:00:00.000Z', plannedTo: '2026-12-21T08:00:00.000Z' }),
        booking({ id: 'soon', plannedFrom: '2026-12-12T08:00:00.000Z', plannedTo: '2026-12-13T08:00:00.000Z' }),
        booking({ id: 'other', loanerVehicleId: 'v2', status: 'HANDED_OVER' }),
        booking({ id: 'gone', status: 'CANCELLED', plannedTo: '2026-12-30T08:00:00.000Z' }),
      ],
      'v1',
      NOW,
    )
    expect(result.current?.id).toBe('out')
    expect(result.next?.id).toBe('soon')
    expect(result.overdueDays).toBe(0)
  })

  it('has no current loan and no next reservation for an idle vehicle (empty state)', () => {
    expect(occupancyOf([], 'v1', NOW)).toEqual({ current: null, next: null, overdueDays: 0 })
  })

  it('counts overdue days, at least one once past the end', () => {
    expect(overdueDaysOf(booking({ plannedTo: '2026-12-10T11:00:00.000Z' }), NOW)).toBe(1)
    expect(overdueDaysOf(booking({ plannedTo: '2026-12-07T12:00:00.000Z' }), NOW)).toBe(3)
    expect(overdueDaysOf(booking({ plannedTo: '2026-12-10T13:00:00.000Z' }), NOW)).toBe(0)
  })

  it('sorts overdue first, longest overdue on top, stable otherwise', () => {
    const rows = [
      { id: 'a', overdueDays: 0 },
      { id: 'b', overdueDays: 2 },
      { id: 'c', overdueDays: 0 },
      { id: 'd', overdueDays: 5 },
    ]
    expect(sortOverdueFirst(rows).map((row) => row.id)).toEqual(['d', 'b', 'a', 'c'])
  })
})
