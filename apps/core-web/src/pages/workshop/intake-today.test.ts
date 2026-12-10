import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { buildIntakeTodayRows, filterIntakeTodayRows } from './intake-today'

const NOW = Date.parse('2026-12-10T07:30:00Z') // 08:30 in Vienna

function booking(overrides: Partial<PlannerBooking>): PlannerBooking {
  return {
    orderId: 'o1',
    orderNumber: 'WO-1',
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: 'b1',
    scheduledStartAt: '2026-12-10T08:00:00Z',
    scheduledEndAt: '2026-12-10T09:00:00Z',
    customer: { id: 'c1', displayName: 'Anna Muster' },
    vehicle: { id: 'v1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-123' },
    ...overrides,
  }
}

describe('buildIntakeTodayRows', () => {
  it('sorts by start time and shows the time in the site zone', () => {
    const rows = buildIntakeTodayRows(
      [
        booking({ orderId: 'late', scheduledStartAt: '2026-12-10T13:00:00Z' }),
        booking({ orderId: 'early', scheduledStartAt: '2026-12-10T08:00:00Z' }),
      ],
      NOW,
      'Europe/Vienna',
    )
    expect(rows.map((row) => [row.orderId, row.time])).toEqual([['early', '09:00'], ['late', '14:00']])
  })

  it('marks open appointments after their start time as overdue, earlier ones as expected', () => {
    const rows = buildIntakeTodayRows(
      [
        booking({ orderId: 'past', scheduledStartAt: '2026-12-10T06:00:00Z' }),
        booking({ orderId: 'future', scheduledStartAt: '2026-12-10T10:00:00Z' }),
      ],
      NOW,
      'Europe/Vienna',
    )
    expect(rows.map((row) => row.state)).toEqual(['overdue', 'expected'])
  })

  it('marks orders past SCHEDULED as accepted, even after their start time', () => {
    const rows = buildIntakeTodayRows(
      [booking({ status: 'INTAKE', scheduledStartAt: '2026-12-10T06:00:00Z' })],
      NOW,
      'Europe/Vienna',
    )
    expect(rows[0]?.state).toBe('accepted')
  })

  it('skips floor occupancy without an appointment and tolerates a missing customer or plate', () => {
    const rows = buildIntakeTodayRows(
      [
        booking({ orderId: 'floor', occupancyKind: 'UNSCHEDULED_ON_FLOOR' }),
        booking({ orderId: 'bare', customer: null, vehicle: { id: 'v2', make: 'VW', model: 'Golf', year: 2019 } }),
      ],
      NOW,
      'Europe/Vienna',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ orderId: 'bare', customerName: '', plate: '' })
  })
})

describe('filterIntakeTodayRows', () => {
  const rows = buildIntakeTodayRows(
    [
      booking({ orderId: 'a' }),
      booking({
        orderId: 'b',
        orderNumber: 'WO-2',
        customer: { id: 'c2', displayName: 'Bernd Beispiel' },
        vehicle: { id: 'v2', make: 'VW', model: 'Golf', year: 2019, plate: 'G-999' },
      }),
    ],
    NOW,
    'Europe/Vienna',
  )

  it('keeps everything for an empty search', () => {
    expect(filterIntakeTodayRows(rows, '  ')).toHaveLength(2)
  })

  it.each([['anna', 'a'], ['g-999', 'b'], ['golf', 'b'], ['wo-2', 'b']])('filters by %s', (term, id) => {
    expect(filterIntakeTodayRows(rows, term).map((row) => row.orderId)).toEqual([id])
  })
})
