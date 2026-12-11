// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PlannerBooking } from '@/api/workshop'
import { planPlannerDrop } from './planner-drop-plan'

const booking = {
  orderId: 'order-1',
  orderNumber: 'WO-1',
  status: 'SCHEDULED',
  occupancyKind: 'BOOKING',
  bayId: 'bay-1',
  scheduledStartAt: '2099-08-21T08:00:00.000Z',
  scheduledEndAt: '2099-08-21T09:00:00.000Z',
} as PlannerBooking
const openings = Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, isClosed: false, openTime: '00:00', closeTime: '23:59' }))
const base = { openings, holidays: [], timezone: 'Europe/Vienna' }

describe('planPlannerDrop', () => {
  it('moves to another slot', () => {
    const outcome = planPlannerDrop({ ...base, booking, overId: 'planner-slot-bay-2__2099-08-21T09:00:00.000Z' })
    expect(outcome).toMatchObject({ kind: 'move', request: { orderId: 'order-1', bayId: 'bay-2', startIso: '2099-08-21T09:00:00.000Z' } })
  })

  it('does nothing on the current slot or without a booking', () => {
    expect(planPlannerDrop({ ...base, booking, overId: 'planner-slot-bay-1__2099-08-21T08:00:00.000Z' })).toEqual({ kind: 'none' })
    expect(planPlannerDrop({ ...base, booking: undefined, overId: 'planner-slot-bay-2__2099-08-21T09:00:00.000Z' })).toEqual({ kind: 'none' })
  })

  it('warns on a closed week day', () => {
    const closed = openings.map((row) => ({ ...row, isClosed: true }))
    expect(planPlannerDrop({ ...base, openings: closed, booking, overId: 'planner-week-slot-bay-2__2099-08-22' })).toEqual({ kind: 'closedDay', date: '2099-08-22' })
  })

  it('asks first when the slot lies outside opening hours', () => {
    const narrow = openings.map((row) => ({ ...row, openTime: '07:00', closeTime: '08:00' }))
    const outcome = planPlannerDrop({ ...base, openings: narrow, booking, overId: 'planner-slot-bay-2__2099-08-21T15:00:00.000Z' })
    expect(outcome.kind).toBe('outsideHours')
  })

  describe('mechanic of the booking', () => {
    const mechanic = { ...booking, mechanicId: 'm1', mechanicName: 'Florian' } as PlannerBooking
    const away = [{ employeeId: 'm1', name: 'Florian', startOn: '2099-08-21', endOn: '2099-08-22', leaveId: 'l1' }]
    const over = 'planner-slot-bay-2__2099-08-21T09:00:00.000Z'

    it('asks when the mechanic is away on the drop day', () => {
      const outcome = planPlannerDrop({ ...base, booking: mechanic, overId: over, bookings: [mechanic], employeesAway: away })
      expect(outcome.kind).toBe('conflict')
    })

    it('moves when the mechanic is free', () => {
      expect(planPlannerDrop({ ...base, booking: mechanic, overId: over, bookings: [mechanic], employeesAway: [] }).kind).toBe('move')
    })

    it('asks about the opening hours first and keeps the mechanic question for later', () => {
      const narrow = openings.map((row) => ({ ...row, openTime: '07:00', closeTime: '08:00' }))
      const outcome = planPlannerDrop({ ...base, openings: narrow, booking: mechanic, overId: 'planner-slot-bay-2__2099-08-21T15:00:00.000Z', bookings: [mechanic], employeesAway: away })
      expect(outcome).toMatchObject({ kind: 'outsideHours', pending: { conflict: { mechanicId: 'm1' } } })
    })
  })
})
