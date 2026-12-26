import { describe, expect, it } from 'vitest'

import { isLeaveRange, plannerLinkForDate, toPlannedOrderConflicts } from './leave-planned-orders'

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
