import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { checkPlannerMoveMechanic, findMechanicAway, findMechanicOverlap } from './planner-mechanic-check'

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
