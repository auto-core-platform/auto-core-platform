import { describe, expect, it } from 'vitest'

import type { PlannerBooking } from '@/api/workshop'
import {
  buildLeavePlannerWindows,
  findPlannedOrderConflicts,
  isLeaveRange,
  plannerLinkForDate,
  toPlannedOrderConflicts,
} from './leave-planned-orders'

const TZ = 'Europe/Vienna'
const order = {
  orderId: 'o-1',
  orderNumber: 'WO-2026-0001',
  siteName: 'Wien',
  otherSite: false,
  scheduledStartAt: '2026-12-07T06:00:00.000Z',
  scheduledEndAt: '2026-12-07T08:00:00.000Z',
}

describe('toPlannedOrderConflicts', () => {
  it('maps to local date and time; same-day orders have no end date and the active site no name', () => {
    expect(toPlannedOrderConflicts([order], TZ)).toEqual([
      { orderId: 'o-1', orderNumber: 'WO-2026-0001', date: '2026-12-07', time: '07:00', endDate: null, otherSiteName: null },
    ])
  })

  it('keeps a later end date and the name of another site', () => {
    const [conflict] = toPlannedOrderConflicts(
      [{ ...order, siteName: 'Graz', otherSite: true, scheduledEndAt: '2026-12-09T08:00:00.000Z' }],
      TZ,
    )
    expect(conflict).toMatchObject({ endDate: '2026-12-09', otherSiteName: 'Graz' })
  })
})

describe('isLeaveRange', () => {
  it('accepts long ranges and rejects empty or reversed ones', () => {
    expect(isLeaveRange('2026-12-01', '2027-03-31')).toBe(true)
    expect(isLeaveRange('', '2026-12-10')).toBe(false)
    expect(isLeaveRange('2026-12-10', '2026-12-01')).toBe(false)
  })

  it('builds the planner link for the day', () => {
    expect(plannerLinkForDate('2026-12-07')).toBe('/workshop/planner?date=2026-12-07')
  })
})

function booking(overrides: Partial<PlannerBooking>): PlannerBooking {
  return {
    orderId: 'o-1',
    orderNumber: 'WO-2026-0001',
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: 'bay-1',
    mechanicId: 'emp-lukas',
    mechanicName: 'Lukas Hofer',
    scheduledStartAt: '2026-12-07T06:00:00.000Z',
    scheduledEndAt: '2026-12-07T08:00:00.000Z',
    customer: null,
    vehicle: {} as PlannerBooking['vehicle'],
    ...overrides,
  }
}

describe('buildLeavePlannerWindows', () => {
  it('splits ranges into windows of at most 7 days', () => {
    const windows = buildLeavePlannerWindows('2026-12-01', '2026-12-10', TZ)
    expect(windows).toHaveLength(2)
    for (const w of windows) {
      expect(new Date(w.to).getTime() - new Date(w.from).getTime()).toBeLessThanOrEqual(8 * 86_400_000)
    }
  })

  it('returns no windows for invalid or reversed ranges', () => {
    expect(buildLeavePlannerWindows('', '2026-12-10', TZ)).toEqual([])
    expect(buildLeavePlannerWindows('2026-12-10', '2026-12-01', TZ)).toEqual([])
  })
})

describe('findPlannedOrderConflicts', () => {
  it('returns the mechanic order with local date and time', () => {
    const result = findPlannedOrderConflicts([booking({})], 'emp-lukas', '2026-12-07', '2026-12-07', TZ)
    expect(result).toEqual([{ orderId: 'o-1', orderNumber: 'WO-2026-0001', mechanicName: 'Lukas Hofer', date: '2026-12-07', time: '07:00' }])
  })

  it('ignores other mechanics, floor occupancy, out-of-range days and duplicates', () => {
    const result = findPlannedOrderConflicts(
      [
        booking({ orderId: 'o-2', mechanicId: 'someone-else' }),
        booking({ orderId: 'o-3', occupancyKind: 'UNSCHEDULED_ON_FLOOR' }),
        booking({ orderId: 'o-4', scheduledStartAt: '2026-12-09T06:00:00.000Z' }),
        booking({}),
        booking({}),
      ],
      'emp-lukas',
      '2026-12-07',
      '2026-12-07',
      TZ,
    )
    expect(result.map((c) => c.orderId)).toEqual(['o-1'])
  })
})
