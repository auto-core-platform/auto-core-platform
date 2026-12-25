import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { checkPlannerMoveMechanic, findMechanicAway, findMechanicAwayInWindow, findMechanicOverlap } from './planner-mechanic-check'

const away = [{ employeeId: 'm1', name: 'Florian', startOn: '2026-12-07', endOn: '2026-12-08', leaveId: 'l1', dayPart: 'FULL' as const }]

function booking(over: Partial<PlannerBooking>): PlannerBooking {
  return {
    orderId: 'o1',
    orderNumber: 'WO-1',
    status: 'SCHEDULED',
    bayId: 'b1',
    mechanicId: 'm1',
    scheduledStartAt: '2026-12-07T08:00:00.000Z',
    scheduledEndAt: '2026-12-07T09:00:00.000Z',
    ...over,
  } as PlannerBooking
}

describe('planner mechanic check', () => {
  it('finds absence only inside the leave range', () => {
    expect(findMechanicAway(away, 'm1', '2026-12-08')).toBe(away[0])
    expect(findMechanicAway(away, 'm1', '2026-12-09')).toBeNull()
    expect(findMechanicAway(away, null, '2026-12-08')).toBeNull()
  })

  it('finds an overlapping booking of the mechanic and ignores the moved order', () => {
    const other = booking({ orderId: 'o2', orderNumber: 'WO-2', scheduledStartAt: '2026-12-07T10:00:00.000Z', scheduledEndAt: '2026-12-07T12:00:00.000Z' })
    const window = { startAt: '2026-12-07T11:00:00.000Z', endAt: '2026-12-07T13:00:00.000Z', ignoreOrderId: 'o1' }
    expect(findMechanicOverlap([booking({}), other], 'm1', window)).toBe('WO-2')
    expect(findMechanicOverlap([booking({}), other], 'm2', window)).toBeNull()
  })

  it('flags a drop on an absent day', () => {
    const conflict = checkPlannerMoveMechanic(
      booking({}),
      { bayId: 'b2', startIso: '2026-12-08T08:00:00.000Z', durationMs: 3600000 },
      [booking({})],
      away,
      'Europe/Vienna',
    )
    expect(conflict).toMatchObject({ date: '2026-12-08', bayId: 'b2', mechanicId: 'm1', overlapOrderNumber: null })
    expect(conflict?.away).toBe(away[0])
  })

  it('allows dropping in the afternoon when leave is only in the morning', () => {
    const morningAway = [{ ...away[0], startOn: '2026-12-21', endOn: '2026-12-21', dayPart: 'MORNING' as const }]
    expect(
      checkPlannerMoveMechanic(
        booking({}),
        { bayId: 'b2', startIso: '2026-12-21T13:00:00.000Z', durationMs: 7200000 },
        [booking({})],
        morningAway,
        'Europe/Vienna',
      ),
    ).toBeNull()
    expect(
      checkPlannerMoveMechanic(
        booking({}),
        { bayId: 'b2', startIso: '2026-12-21T08:00:00.000Z', durationMs: 7200000 },
        [booking({})],
        morningAway,
        'Europe/Vienna',
      )?.away,
    ).toBe(morningAway[0])
  })

  it('flags a double booking and passes a free drop or an unassigned order', () => {
    const other = booking({ orderId: 'o2', orderNumber: 'WO-2', bayId: 'b2', scheduledStartAt: '2026-12-10T08:00:00.000Z', scheduledEndAt: '2026-12-10T09:00:00.000Z' })
    const request = { bayId: 'b1', startIso: '2026-12-10T08:30:00.000Z', durationMs: 3600000 }
    expect(checkPlannerMoveMechanic(booking({}), request, [booking({}), other], [], 'Europe/Vienna')?.overlapOrderNumber).toBe('WO-2')
    expect(checkPlannerMoveMechanic(booking({}), { ...request, startIso: '2026-12-10T10:00:00.000Z' }, [booking({}), other], [], 'Europe/Vienna')).toBeNull()
    expect(checkPlannerMoveMechanic(booking({ mechanicId: null }), request, [other], away, 'Europe/Vienna')).toBeNull()
  })
})

// Beginn 10.12. 09:00, Ende 12.12. 10:00 local (AUT-4119): absence counts on every day of the window.
describe('mechanic absence over a window of several days', () => {
  const window = { startAt: '2026-12-10T08:00:00.000Z', endAt: '2026-12-12T09:00:00.000Z', timezone: 'Europe/Vienna' }
  const leave = (date: string, dayPart: 'FULL' | 'MORNING' | 'AFTERNOON' = 'FULL') => ({
    employeeId: 'm1', name: 'Florian', startOn: date, endOn: date, leaveId: 'l2', dayPart,
  })

  it.each([
    { name: 'leave on a middle day', record: leave('2026-12-11'), reported: true },
    { name: 'leave on the last day', record: leave('2026-12-12'), reported: true },
    { name: 'morning leave on the last day', record: leave('2026-12-12', 'MORNING'), reported: true },
    { name: 'afternoon leave on the last day, after the window ends', record: leave('2026-12-12', 'AFTERNOON'), reported: false },
    { name: 'morning leave on the first day, partly inside', record: leave('2026-12-10', 'MORNING'), reported: true },
    { name: 'leave after the window', record: leave('2026-12-13'), reported: false },
    { name: 'leave of another mechanic', record: { ...leave('2026-12-11'), employeeId: 'm2' }, reported: false },
  ])('$name', ({ record, reported }) => {
    expect(findMechanicAwayInWindow([record], 'm1', window)).toEqual(reported ? record : null)
  })

  it('does not count a day on which the window ends at midnight', () => {
    const untilMidnight = { ...window, endAt: '2026-12-11T23:00:00.000Z' }
    expect(findMechanicAwayInWindow([leave('2026-12-12')], 'm1', untilMidnight)).toBeNull()
  })

  it('checks the start day while the end is open', () => {
    const open = { ...window, endAt: '' }
    expect(findMechanicAwayInWindow([leave('2026-12-10')], 'm1', open)).not.toBeNull()
    expect(findMechanicAwayInWindow([leave('2026-12-11')], 'm1', open)).toBeNull()
  })
})
