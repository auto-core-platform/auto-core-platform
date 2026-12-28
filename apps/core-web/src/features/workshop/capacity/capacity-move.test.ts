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
  startingAt,
} from './capacity-move'

/** An order as the API sends it: by default it blocks its bay for its own window of `hours`. */
function order(id: string, startAt: string | null, hours: number, extra: Partial<WorkshopCapacityOrder> = {}) {
  const endAt = startAt ? new Date(Date.parse(startAt) + hours * 3_600_000).toISOString() : null
  return {
    orderId: id,
    orderNumber: id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    plannedLaborHours: hours,
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: startAt,
    scheduledEndAt: endAt,
    blocksFrom: startAt,
    blocksUntil: endAt,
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
  days: [
    { date: '2026-12-07', closeTime: '17:00' },
    { date: '2026-12-08', closeTime: '17:00' },
    { date: '2026-12-09', closeTime: '17:00' },
  ],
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
    const done = order('done', '2026-12-07T07:00:00.000Z', 3, { status, blocksFrom: null, blocksUntil: null })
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

  /** Two-bay week: the mover sits on b1, `onTarget` stands on b2 the same day. */
  function twoBays(mover: WorkshopCapacityOrder, onTarget: WorkshopCapacityOrder[], today = '2026-12-07') {
    return {
      ...week,
      today,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 2, [mover])] },
        { id: 'b2', name: 'Bay 2', isActive: true, days: [cell('2026-12-07', 9.5, 2, onTarget)] },
      ],
    } as unknown as WorkshopCapacityWeek
  }
  const bayTargets = (cells: WorkshopCapacityWeek, mover: WorkshopCapacityOrder, nowMs = Date.parse('2026-12-07T05:00:00.000Z')) =>
    buildMoveOptions(cells, 'b1', '2026-12-07', mover, nowMs).bays

  // 14:00–16:00 in Vienna.
  const AFTERNOON = order('mover', '2026-12-07T13:00:00.000Z', 2)

  it('AUT-3845: WHEN the target is booked longer than its labor hours THEN only the next free time is offered', () => {
    // 08:00–16:00 booked with 2 h of work.
    const long = order('long', '2026-12-07T07:00:00.000Z', 8, { plannedLaborHours: 2 })
    expect(bayTargets(twoBays(AFTERNOON, [long]), AFTERNOON)).toEqual([
      { bayId: 'b2', name: 'Bay 2', laterStartIso: '2026-12-07T15:00:00.000Z' },
    ])
  })

  it('AUT-3845: an online reservation counts as taken', () => {
    const hold = order('hold', '2026-12-07T13:00:00.000Z', 1.1, { occupancyKind: 'ONLINE_HOLD', orderNumber: '' })
    expect(bayTargets(twoBays(AFTERNOON, [hold]), AFTERNOON)).toEqual([
      // 15:06 local, rounded up to the next quarter hour.
      { bayId: 'b2', name: 'Bay 2', laterStartIso: '2026-12-07T14:15:00.000Z' },
    ])
  })

  it('AUT-3845: skips a gap that is too short for the order', () => {
    const busy = [order('a', '2026-12-07T13:00:00.000Z', 1), order('b', '2026-12-07T15:00:00.000Z', 0.5)]
    expect(bayTargets(twoBays(AFTERNOON, busy), AFTERNOON)).toEqual([
      { bayId: 'b2', name: 'Bay 2', laterStartIso: '2026-12-07T15:30:00.000Z' },
    ])
  })

  it('AUT-3845: WHEN nothing is free before closing THEN the bay is not offered', () => {
    // Held until 17:00 local, the closing time.
    const untilClose = order('x', '2026-12-07T07:00:00.000Z', 9)
    expect(bayTargets(twoBays(AFTERNOON, [untilClose]), AFTERNOON)).toEqual([])
  })

  it('AUT-3845: a car overdue on the floor blocks as long as the API says, not as long as it was planned', () => {
    const overdue = order('late', '2026-12-04T07:00:00.000Z', 2, {
      status: 'IN_PROGRESS',
      carriedOverFrom: '2026-12-04',
      blocksFrom: '2026-12-07T06:30:00.000Z',
      blocksUntil: '2026-12-07T16:00:00.000Z',
    })
    expect(bayTargets(twoBays(AFTERNOON, [overdue]), AFTERNOON)).toEqual([])
  })

  it('AUT-3845: an unchanged past start that is free stays offered, a later one never lies in the past', () => {
    const noon = Date.parse('2026-12-07T11:00:00.000Z')
    const morning = order('mover', '2026-12-07T07:00:00.000Z', 1)
    expect(bayTargets(twoBays(morning, []), morning, noon)).toEqual([{ bayId: 'b2', name: 'Bay 2' }])
    expect(bayTargets(twoBays(morning, [order('y', '2026-12-07T07:00:00.000Z', 1)]), morning, noon)).toEqual([
      { bayId: 'b2', name: 'Bay 2', laterStartIso: '2026-12-07T11:00:00.000Z' },
    ])
  })

  it('AUT-3845: offers the later start for another day too', () => {
    const cells = {
      ...week,
      bays: [
        {
          id: 'b1',
          name: 'Bay 1',
          isActive: true,
          days: [cell('2026-12-07', 9.5, 3, [MOVER]), cell('2026-12-08', 9.5, 3, [order('x', '2026-12-08T08:00:00.000Z', 3)])],
        },
      ],
    } as unknown as WorkshopCapacityWeek
    // The mover (08:00–11:00 local) meets x (09:00–12:00 local): free from 12:00.
    expect(buildMoveOptions(cells, 'b1', '2026-12-07', MOVER, Date.parse('2026-12-07T05:00:00.000Z')).days).toEqual([
      { date: '2026-12-08', laterStartIso: '2026-12-08T11:00:00.000Z' },
    ])
  })

  it('checks a multi-day order against every day it blocks and ignores the order itself', () => {
    const threeDays = order('mover', '2026-12-07T07:00:00.000Z', 50)
    const cells = {
      ...week,
      bays: [
        { id: 'b1', name: 'Bay 1', isActive: true, days: [cell('2026-12-07', 9.5, 9, [threeDays])] },
        {
          id: 'b2',
          name: 'Bay 2',
          isActive: true,
          days: [cell('2026-12-07', 9.5, 0), cell('2026-12-08', 9.5, 2, [order('tue', '2026-12-08T08:00:00.000Z', 2)])],
        },
        { id: 'b3', name: 'Bay 3', isActive: true, days: [cell('2026-12-07', 9.5, 9, [threeDays])] },
      ],
    } as unknown as WorkshopCapacityWeek
    expect(bayTargets(cells, threeDays)).toEqual([{ bayId: 'b3', name: 'Bay 3' }])
  })

  it('offers nothing for an order without a full appointment', () => {
    expect(buildMoveOptions(week, 'b1', '2026-12-07', order('floor', null, 2))).toEqual({ bays: [], days: [] })
  })

  it('lands a carried-over order on the cell day when checking a bay target', () => {
    const carried = order('old', '2026-12-04T07:00:00.000Z', 3, { carriedOverFrom: '2026-12-04' })
    const taken = order('y', '2026-12-07T08:00:00.000Z', 3)
    expect(bayTargets(twoBays(carried, [taken]), carried)).toEqual([
      { bayId: 'b2', name: 'Bay 2', laterStartIso: '2026-12-07T11:00:00.000Z' },
    ])
  })

  it('keeps the duration for a later start', () => {
    expect(
      startingAt({ startIso: '2026-12-07T13:00:00.000Z', endIso: '2026-12-07T15:00:00.000Z' }, '2026-12-07T15:00:00.000Z'),
    ).toEqual({ startIso: '2026-12-07T15:00:00.000Z', endIso: '2026-12-07T17:00:00.000Z' })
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
