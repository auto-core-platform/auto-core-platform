// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import {
  buildDaySlotReschedule,
  buildWeekSlotReschedule,
  isPlannerDragReschedulable,
  resolvePlannerDragReschedule,
  plannerBookingDurationMs,
  resolveWeekSlotStartIso,
  plannerClosedWeekDropDate,
  resolvePlannerDrop,
} from './planner-drag-reschedule'

const booking: PlannerBooking = {
  orderId: 'order-1',
  orderNumber: 'WO-1',
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  bayId: 'bay-1',
  mechanicId: null,
  mechanicName: null,
  scheduledStartAt: '2026-08-21T08:00:00.000Z',
  scheduledEndAt: '2026-08-21T09:00:00.000Z',
  customer: { id: 'c1', displayName: 'A' },
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-1' },
}

// Fixed clock before the fixture dates, so the past-drop guard stays time-stable.
const BEFORE_FIXTURES = new Date('2026-08-20T10:00:00.000Z')

const openings = [
  { weekday: 6, isClosed: false, openTime: '07:30', closeTime: '17:00' },
]

describe('planner-drag-reschedule', () => {
  it('measures booking duration', () => {
    expect(plannerBookingDurationMs(booking)).toBe(3_600_000)
  })

  it('allows drag only for scheduled bookings', () => {
    expect(isPlannerDragReschedulable(booking)).toBe(true)
    expect(isPlannerDragReschedulable({ ...booking, status: 'INTAKE' })).toBe(false)
  })

  it('builds day-slot reschedule payload', () => {
    const request = buildDaySlotReschedule(booking, 'bay-2', '2026-08-21T11:00:00.000Z')
    expect(request).toEqual({
      orderId: 'order-1',
      bayId: 'bay-2',
      startIso: '2026-08-21T11:00:00.000Z',
      durationMs: 3_600_000,
    })
  })

  it('preserves wall-clock when moving to another week day', () => {
    expect(resolveWeekSlotStartIso(booking, '2026-08-22', 'Europe/Vienna')).toBe(
      '2026-08-22T08:00:00.000Z',
    )
  })

  it('resolves drag target ids into reschedule payloads', () => {
    const day = resolvePlannerDragReschedule(
      booking,
      'planner-slot-bay-2__2026-08-21T11:00:00.000Z',
      openings,
      [],
      'Europe/Vienna',
      BEFORE_FIXTURES,
    )
    expect(day?.bayId).toBe('bay-2')

    const week = resolvePlannerDragReschedule(
      booking,
      'planner-week-slot-bay-1__2026-08-22',
      openings,
      [],
      'Europe/Vienna',
      BEFORE_FIXTURES,
    )
    expect(week?.startIso).toBe('2026-08-22T08:00:00.000Z')
  })

  it('builds week-slot reschedule payload', () => {
    const request = buildWeekSlotReschedule(
      booking,
      'bay-1',
      '2026-08-22',
      openings,
      [],
      'Europe/Vienna',
    )
    expect(request?.startIso).toBe('2026-08-22T08:00:00.000Z')
    expect(request?.durationMs).toBe(3_600_000)
  })

  describe('closed days (AUT-2061)', () => {
    // 2026-12-13 is a Sunday (ISO weekday 7): closed. 2026-12-08 is a holiday on a Tuesday.
    const week: Parameters<typeof buildWeekSlotReschedule>[3] = [
      { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
    ]
    const holidays = [{ date: '2026-12-08', name: 'Mariä Empfängnis', isClosed: true }]
    const mondayBooking = {
      ...booking,
      scheduledStartAt: '2026-12-07T09:00:00.000Z',
      scheduledEndAt: '2026-12-07T12:00:00.000Z',
    }

    it('keeps the wall-clock time, never midnight, even for a closed weekday', () => {
      expect(resolveWeekSlotStartIso(mondayBooking, '2026-12-13', 'Europe/Vienna')).toBe(
        '2026-12-13T09:00:00.000Z',
      )
    })

    it('rejects a drop on a closed weekday', () => {
      expect(
        buildWeekSlotReschedule(mondayBooking, 'bay-1', '2026-12-13', week, [], 'Europe/Vienna'),
      ).toBeNull()
      expect(
        resolvePlannerDragReschedule(
          mondayBooking,
          'planner-week-slot-bay-1__2026-12-13',
          week,
          [],
          'Europe/Vienna',
        ),
      ).toBeNull()
    })

    it('rejects a drop on a closed holiday', () => {
      expect(
        buildWeekSlotReschedule(mondayBooking, 'bay-1', '2026-12-08', week, holidays, 'Europe/Vienna'),
      ).toBeNull()
    })

    it('names the closed date of a week drop target, null when open', () => {
      expect(plannerClosedWeekDropDate('planner-week-slot-bay-1__2026-12-13', week, [])).toBe(
        '2026-12-13',
      )
      expect(plannerClosedWeekDropDate('planner-week-slot-bay-1__2026-12-08', week, [])).toBeNull()
      expect(plannerClosedWeekDropDate('planner-slot-bay-1__2026-12-13T08:00:00.000Z', week, [])).toBeNull()
    })
  })

  describe('drop on the past (AUT-2062)', () => {
    const now = new Date('2026-12-06T12:00:00.000Z')

    it('ignores a drop on a past week day', () => {
      expect(
        resolvePlannerDragReschedule(
          booking,
          'planner-week-slot-bay-1__2026-11-30',
          openings,
          [],
          'Europe/Vienna',
          now,
        ),
      ).toBeNull()
    })

    it('accepts a drop on today and on a future week day', () => {
      const openAllWeek = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        isClosed: false,
        openTime: '07:30',
        closeTime: '17:00',
      }))
      for (const date of ['2026-12-06', '2026-12-07']) {
        expect(
          resolvePlannerDragReschedule(
            booking,
            `planner-week-slot-bay-1__${date}`,
            openAllWeek,
            [],
            'Europe/Vienna',
            now,
          )?.bayId,
        ).toBe('bay-1')
      }
    })

    it('ignores a drop on a day slot that started more than 15 minutes ago', () => {
      expect(
        resolvePlannerDragReschedule(
          booking,
          'planner-slot-bay-2__2026-12-06T11:00:00.000Z',
          openings,
          [],
          'Europe/Vienna',
          now,
        ),
      ).toBeNull()
      expect(
        resolvePlannerDragReschedule(
          booking,
          'planner-slot-bay-2__2026-12-06T12:00:00.000Z',
          openings,
          [],
          'Europe/Vienna',
          now,
        )?.bayId,
      ).toBe('bay-2')
    })
  })
})

describe('resolvePlannerDrop', () => {
  const ctx = {
    bookings: [booking],
    openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' })),
    holidays: [],
    employeesAway: [{ employeeId: 'm1', name: 'Florian', startOn: '2026-08-24', endOn: '2026-08-25', leaveId: 'l1' }],
    timezone: 'Europe/Vienna',
    now: BEFORE_FIXTURES,
  }
  const slot = 'planner-slot-bay-2__2026-08-24T08:00:00.000Z'

  it('moves a booking without mechanic conflict', () => {
    expect(resolvePlannerDrop({ ...booking, mechanicId: 'm2' }, slot, ctx)?.kind).toBe('move')
  })

  it('asks when the mechanic is away on the drop day', () => {
    const outcome = resolvePlannerDrop({ ...booking, mechanicId: 'm1' }, slot, ctx)
    expect(outcome?.kind).toBe('conflict')
  })

  it('does nothing without a booking', () => {
    expect(resolvePlannerDrop(undefined, slot, ctx)).toBeNull()
  })
})
