import { describe, expect, it } from 'vitest'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import {
  buildCapacityCellPlannerHref,
  buildMoveOptions,
  dayDeltaBetween,
  clampStartToNow,
  dayDeltaToDate,
  listSpaceOnSameDay,
  shiftSchedule,
} from './capacity-move'

function cell(date: string, capacityHours: number, bookedHours: number) {
  return {
    date,
    capacityHours,
    bookedHours,
    freeHours: Math.max(0, capacityHours - bookedHours),
    isOverbooked: bookedHours > capacityHours,
    orders: [],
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

  it('offers other bays with room that day and other days with room on the same bay', () => {
    expect(buildMoveOptions(week, 'b1', '2026-12-07')).toEqual({
      bays: [
        { bayId: 'b2', name: 'Bay 2' },
        { bayId: 'b3', name: 'Bay 3' },
      ],
      days: [{ date: '2026-12-08' }],
    })
  })

  it('leaves out full and closed cells', () => {
    expect(buildMoveOptions(week, 'b3', '2026-12-08')).toEqual({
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
    expect(buildMoveOptions(later, 'b1', '2026-12-08').days).toEqual([])
    expect(buildMoveOptions(later, 'b1', '2026-12-07')).toEqual({ bays: [], days: [] })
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
})
