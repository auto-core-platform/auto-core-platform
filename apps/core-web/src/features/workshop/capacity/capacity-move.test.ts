import { describe, expect, it } from 'vitest'
import type { WorkshopCapacityOrder, WorkshopCapacityWeek } from '@/api/workshop'
import {
  buildCapacityCellPlannerHref,
  buildMoveOptions,
  dayDeltaBetween,
  clampStartToNow,
  dayDeltaToDate,
  listSpaceOnSameDay,
  planMoveSchedule,
  shiftSchedule,
} from './capacity-move'

function order(id: string, startAt: string | null, hours: number, extra: Partial<WorkshopCapacityOrder> = {}) {
  return {
    orderId: id,
    orderNumber: id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    plannedLaborHours: hours,
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: startAt,
    vehicleLabel: null,
    customerName: null,
    mechanicName: null,
    taskTitles: [],
    carriedOverFrom: null,
    ...extra,
  } as WorkshopCapacityOrder
}

const MOVER = order('mover', '2026-12-07T07:00:00.000Z', 3)

function cell(date: string, capacityHours: number, bookedHours: number, orders: WorkshopCapacityOrder[] = []) {
  return {
    date,
    capacityHours,
    bookedHours,
    freeHours: Math.max(0, capacityHours - bookedHours),
    isOverbooked: bookedHours > capacityHours,
    overloadHours: Math.max(0, bookedHours - capacityHours),
    orders,
  }
}

const week = {
  timezone: 'Europe/Vienna',
  today: '2026-12-07',
  bays: [
    { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 20), cell('2026-12-08', 9.5, 0)] },
    { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 0), cell('2026-12-08', 0, 0)] },
    { id: 'b3', name: 'Bay 3', isActive: true, days: [cell('2026-12-07', 9.5, 6), cell('2026-12-08', 9.5, 9.5)] },
    { id: 'b4', name: 'Old', isActive: false, days: [cell('2026-12-07', 9.5, 0), cell('2026-12-08', 9.5, 0)] },
  ],
} as unknown as WorkshopCapacityWeek

describe('capacity move helpers', () => {
  it('links a cell to the planner day with its bay', () => {
    expect(buildCapacityCellPlannerHref('2026-12-07', 'b2')).toBe(
      '/workshop/planner?date=2026-12-07&bayId=b2&action=create',
    )
  })

  it('lists active bays with room the same day, most room first', () => {
    expect(listSpaceOnSameDay(week, 'b1', '2026-12-07')).toEqual([
      { name: 'Bay 2', hours: '9,5 h' },
      { name: 'Bay 3', hours: '3,5 h' },
    ])
  })

  it.each(['COMPLETED', 'INVOICED'] as const)('AUT-3827: a %s order blocks no move target, its hours still count', (status) => {
    const done = order('done', '2026-12-07T07:00:00.000Z', 3, { status, occupancyKind: 'UNSCHEDULED_ON_FLOOR' })
    const cells = {
      ...week,
      bays: [week.bays[0], { ...week.bays[1], days: [cell('2026-12-07', 9.5, 3, [done])] }],
    } as WorkshopCapacityWeek
    expect(buildMoveOptions(cells, 'b1', '2026-12-07', MOVER).bays).toEqual([{ bayId: 'b2', name: 'Bay 2' }])
  })

  it('offers other bays with room that day and other days with room on the same bay', () => {
    expect(buildMoveOptions(week, 'b1', '2026-12-07', MOVER)).toEqual({
      bays: [
        { bayId: 'b2', name: 'Bay 2' },
        { bayId: 'b3', name: 'Bay 3' },
      ],
      days: [{ date: '2026-12-08' }],
    })
  })

  it('leaves out full and closed cells', () => {
    expect(buildMoveOptions(week, 'b3', '2026-12-08', MOVER)).toEqual({
      bays: [{ bayId: 'b1', name: 'Bay 1' }],
      days: [{ date: '2026-12-07' }],
    })
  })

  it('computes whole-day deltas', () => {
    expect(dayDeltaBetween('2026-12-07', '2026-12-09')).toBe(2)
    expect(dayDeltaBetween('2026-12-09', '2026-12-07')).toBe(-2)
  })

  it('measures the shift from the order start day, not the cell day (carried-over order)', () => {
    // Order starts Tue 13.10. but sits in the Wed 14.10. cell.
    expect(dayDeltaToDate('2026-10-13T06:00:00.000Z', '2026-10-14', 'Europe/Vienna')).toBe(1)
    expect(dayDeltaToDate('2026-10-13T06:00:00.000Z', '2026-10-15', 'Europe/Vienna')).toBe(2)
    expect(dayDeltaToDate('2026-10-13T06:00:00.000Z', '2026-10-12', 'Europe/Vienna')).toBe(-1)
  })

  it('shifts start and end keeping wall-clock time and duration across a DST change', () => {
    const shifted = shiftSchedule('2026-10-23T07:00:00.000Z', '2026-10-23T10:30:00.000Z', 4, 'Europe/Vienna')
    expect(shifted).toEqual({ startIso: '2026-10-27T08:00:00.000Z', endIso: '2026-10-27T11:30:00.000Z' })
    expect(shiftSchedule('2026-10-23T07:00:00.000Z', '2026-10-23T10:30:00.000Z', 0, 'Europe/Vienna').startIso).toBe(
      '2026-10-23T07:00:00.000Z',
    )
  })

  it('leaves out past days and offers nothing for chips in past cells', () => {
    const later = { ...week, today: '2026-12-08' } as WorkshopCapacityWeek
    expect(buildMoveOptions(later, 'b1', '2026-12-08', MOVER).days).toEqual([])
    expect(buildMoveOptions(later, 'b1', '2026-12-07', MOVER)).toEqual({ bays: [], days: [] })
  })

  it('moves a changed start in the past to the next quarter hour from now, keeping the duration', () => {
    const now = Date.parse('2026-12-10T09:07:00.000Z')
    expect(clampStartToNow('2026-12-10T06:00:00.000Z', '2026-12-10T07:00:00.000Z', now)).toEqual({
      startIso: '2026-12-10T09:15:00.000Z',
      endIso: '2026-12-10T10:15:00.000Z',
    })
    const future = { startIso: '2026-12-10T12:00:00.000Z', endIso: '2026-12-10T13:00:00.000Z' }
    expect(clampStartToNow(future.startIso, future.endIso, now)).toEqual(future)
  })

  it('leaves out targets where the order would overlap an order there (the API answers 409)', () => {
    const busy = {
      ...week,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 3), cell('2026-12-08', 9.5, 3, [order('x', '2026-12-08T08:00:00.000Z', 3)])] },
        // 07:00-10:00 is taken from 08:00 to 14:00 on Bay 2 (overlap); Bay 3 is busy only after the order ends.
        { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 6, [order('y', '2026-12-07T08:00:00.000Z', 6)]), cell('2026-12-08', 9.5, 0)] },
        { id: 'b3', name: 'Bay 3', isActive: true, days: [cell('2026-12-07', 9.5, 3, [order('z', '2026-12-07T10:00:00.000Z', 3)]), cell('2026-12-08', 9.5, 0)] },
      ],
    } as unknown as WorkshopCapacityWeek
    const options = buildMoveOptions(busy, 'b1', '2026-12-07', MOVER)
    expect(options.bays).toEqual([{ bayId: 'b3', name: 'Bay 3' }])
    // Tue 08.12.: order x occupies 08:00-11:00 UTC, the mover (shifted one day) 07:00-10:00 UTC.
    expect(options.days).toEqual([])
  })

  it('ignores untimed orders on other days and the order itself when checking overlap', () => {
    const cells = {
      ...week,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 3, [MOVER])] },
        { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 4, [order('floor', null, 2, { occupancyKind: 'BOOKING' })])] },
      ],
    } as unknown as WorkshopCapacityWeek
    expect(buildMoveOptions(cells, 'b1', '2026-12-07', MOVER).bays).toEqual([{ bayId: 'b2', name: 'Bay 2' }])
  })

  it('leaves out cells held by a multi-day order (rest of its first day, all later days)', () => {
    const multi = (dayIndex: number, startAt: string) =>
      order('multi', startAt, 2, { dayCount: 3, dayIndex, status: 'IN_PROGRESS' })
    const cells = {
      ...week,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 3, [MOVER]), cell('2026-12-08', 9.5, 2, [multi(2, '2026-12-07T05:00:00.000Z')]), cell('2026-12-09', 9.5, 2, [multi(3, '2026-12-07T05:00:00.000Z')])] },
        // Day one of the multi-day order starts 08:00 and runs on: the mover at 07:00-10:00 overlaps, an earlier one would not.
        { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 2, [multi(1, '2026-12-07T08:00:00.000Z')])] },
        { id: 'b3', name: 'Bay 3', isActive: true, days: [cell('2026-12-07', 9.5, 2, [multi(1, '2026-12-07T11:00:00.000Z')])] },
      ],
    } as unknown as WorkshopCapacityWeek
    const options = buildMoveOptions(cells, 'b1', '2026-12-07', MOVER)
    expect(options.days).toEqual([])
    expect(options.bays.map((bay) => bay.bayId)).toEqual(['b3'])
  })

  it('leaves out today when a walk-in on the floor holds the bay', () => {
    const floor = order('floor', null, 2, { occupancyKind: 'UNSCHEDULED_ON_FLOOR', status: 'INTAKE' })
    const cells = {
      ...week,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 3, [MOVER]), cell('2026-12-08', 9.5, 2, [floor])] },
        { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 2, [floor])] },
      ],
    } as unknown as WorkshopCapacityWeek
    const options = buildMoveOptions(cells, 'b1', '2026-12-07', MOVER)
    expect(options.bays).toEqual([])
    // The same walk-in on a later day is not "today": it does not hold that day.
    expect(options.days).toEqual([{ date: '2026-12-08' }])
  })

  it('lands a carried-over order on the cell day when checking a bay target', () => {
    const carried = order('old', '2026-12-04T07:00:00.000Z', 3, { carriedOverFrom: '2026-12-04' })
    const cells = {
      ...week,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 3, [carried])] },
        { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 3, [order('y', '2026-12-07T08:00:00.000Z', 3)])] },
      ],
    } as unknown as WorkshopCapacityWeek
    expect(buildMoveOptions(cells, 'b1', '2026-12-07', carried).bays).toEqual([])
  })

  describe('planMoveSchedule', () => {
    const current = { startIso: '2026-12-04T07:00:00.000Z', endIso: '2026-12-04T10:00:00.000Z' }
    const base = { timezone: 'Europe/Vienna', today: '2026-12-07', nowMs: Date.parse('2026-12-07T09:07:00.000Z') }

    it('clamps a changed start that lands on today to the next quarter hour', () => {
      expect(planMoveSchedule(current, { ...base, targetDate: '2026-12-07' })).toEqual({
        startIso: '2026-12-07T09:15:00.000Z',
        endIso: '2026-12-07T12:15:00.000Z',
      })
    })

    it('keeps the wall-clock time on a later day', () => {
      expect(planMoveSchedule(current, { ...base, targetDate: '2026-12-09' }).startIso).toBe('2026-12-09T07:00:00.000Z')
    })

    it('leaves an unchanged start alone even when it is in the past and today', () => {
      const todayPast = { startIso: '2026-12-07T06:00:00.000Z', endIso: '2026-12-07T08:00:00.000Z' }
      expect(planMoveSchedule(todayPast, base)).toEqual(todayPast)
    })
  })
})
