import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { createMockPlannerBooking } from '../../../../e2e/utils/mock-factories'
import { buildPlannerDayList, formatDayListTime, sortPlannerDayList } from './planner-day-list'

const TZ = 'Europe/Vienna'
const DATE = '2026-08-21'

function booking(orderId: string, start: string, overrides: Record<string, unknown> = {}): PlannerBooking {
  return createMockPlannerBooking({
    id: orderId,
    orderId,
    bayId: 'bay-1',
    scheduledStartAt: `${DATE}T${start}:00.000Z`,
    scheduledEndAt: `${DATE}T${start.slice(0, 2)}:45:00.000Z`,
    ...overrides,
  }) as PlannerBooking
}

const bays = [{ id: 'bay-1', name: 'Bühne 1', kind: 'LIFT' as const, sortOrder: 1, isActive: true }]

describe('planner day list (AUT-4145)', () => {
  it('lists bookings and unassigned appointments of the day, not those of other days', () => {
    const rows = buildPlannerDayList({
      date: DATE,
      timezone: TZ,
      bays,
      bookings: [
        booking('late', '18:00'),
        booking('tomorrow', '08:00', {
          scheduledStartAt: '2026-08-22T06:00:00.000Z',
          scheduledEndAt: '2026-08-22T07:00:00.000Z',
        }),
      ],
      unassignedOrders: [
        { orderId: 'no-bay', orderNumber: '1', status: 'SCHEDULED', scheduledStartAt: `${DATE}T06:00:00.000Z` },
        { orderId: 'no-slot', orderNumber: '2', status: 'SCHEDULED', scheduledStartAt: null },
      ],
    })

    expect(sortPlannerDayList(rows, 'time').map((row) => [row.orderId, row.bayName])).toEqual([
      ['no-bay', null],
      ['late', 'Bühne 1'],
    ])
  })

  it('sorts by mechanic, then time, with unassigned mechanics last', () => {
    const rows = buildPlannerDayList({
      date: DATE,
      timezone: TZ,
      bays,
      unassignedOrders: [],
      bookings: [
        booking('nobody', '06:00', { mechanicName: null }),
        booking('zoe', '07:00', { mechanicName: 'Zoe' }),
        booking('anna-late', '10:00', { mechanicName: 'Anna' }),
        booking('anna-early', '08:00', { mechanicName: 'Anna' }),
      ],
    })

    expect(sortPlannerDayList(rows, 'mechanic').map((row) => row.orderId)).toEqual([
      'anna-early',
      'anna-late',
      'zoe',
      'nobody',
    ])
  })

  it('names every mechanic with hours and marks cars on the floor', () => {
    const [row] = buildPlannerDayList({
      date: DATE,
      timezone: TZ,
      bays,
      unassignedOrders: [],
      bookings: [
        booking('shared', '07:00', {
          mechanicName: 'Anna',
          occupancyKind: 'OVERDUE_ON_FLOOR',
          mechanicShares: [
            { mechanicId: 'a', mechanicName: 'Anna', share: 0.5 },
            { mechanicId: 'b', mechanicName: 'Ben', share: 0.5 },
          ],
        }),
      ],
    })

    expect(row).toMatchObject({ mechanic: 'Anna, Ben', floor: 'overdue' })
  })

  it('puts the date in front of a time on another day', () => {
    expect(formatDayListTime(`${DATE}T13:00:00.000Z`, DATE, TZ)).toBe('15:00')
    expect(formatDayListTime('2026-08-22T06:00:00.000Z', DATE, TZ)).toMatch(/22\. Aug.*08:00/)
  })
})
