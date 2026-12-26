import { describe, expect, it } from 'vitest'
import type { PlannerGridResponse } from '@/api/workshop'
import { plannerBooking } from '@/test/planner-booking.fixture'
import {
  checkMoveDay,
  hasMoveWarning,
  isMoveStartPast,
  isMoveUnchanged,
  moveDayRange,
  moveDurationOptions,
  moveFieldsFrom,
  moveWindow,
  type MoveAppointmentTarget,
} from './move-appointment'

const TZ = 'Europe/Vienna'
const target: MoveAppointmentTarget = {
  orderId: '1',
  orderNumber: 'WO-1',
  status: 'SCHEDULED',
  bayId: 'bay-1',
  mechanicId: 'm-1',
  mechanicName: 'Florian',
  startIso: '2027-01-12T07:00:00.000Z',
  endIso: '2027-01-12T08:30:00.000Z',
  customerName: 'Susi',
}
const booked = moveFieldsFrom(target, TZ)
const moved = { ...booked, date: '2027-02-02' }
const planner = (overrides: Partial<PlannerGridResponse> = {}) =>
  ({
    bays: [{ id: 'bay-1', name: 'Bay 1', isActive: true }],
    bookings: [],
    onlineRequests: [],
    employeesAway: [],
    holidays: [],
    openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
    ...overrides,
  }) as unknown as PlannerGridResponse
const check = (data: PlannerGridResponse, fields = moved) =>
  checkMoveDay(data, '1', fields, moveWindow(fields, TZ)!, TZ)

describe('move appointment', () => {
  it('prefills the booked values on the site clock and keeps the duration', () => {
    expect(booked).toEqual({ date: '2027-01-12', time: '08:00', durationMinutes: 90, bayId: 'bay-1', mechanicId: 'm-1', bring: { bringAt: '', customerWaits: false, keyDrop: false } })
    expect(moveWindow(moved, TZ)).toEqual({ startAt: '2027-02-02T07:00:00.000Z', endAt: '2027-02-02T08:30:00.000Z' })
    expect(moveDurationOptions(75)).toEqual([30, 60, 75, 90, 120, 180, 240, 360, 480])
  })

  it('has no window while date or time are missing and queries only the target days', () => {
    expect(moveWindow({ ...booked, date: '' }, TZ)).toBeNull()
    expect(moveDayRange(null, TZ)).toEqual({ from: '', to: '' })
    expect(moveDayRange(moveWindow(moved, TZ), TZ)).toEqual({ from: '2027-02-01T23:00:00.000Z', to: '2027-02-02T23:00:00.000Z' })
    expect(moveDayRange(moveWindow({ ...moved, durationMinutes: 26 * 60 }, TZ), TZ).to).toBe('2027-02-03T23:00:00.000Z')
  })

  it('detects an unchanged appointment and a new start in the past', () => {
    expect(isMoveUnchanged(target, booked, moveWindow(booked, TZ)!)).toBe(true)
    expect(isMoveUnchanged(target, moved, moveWindow(moved, TZ)!)).toBe(false)
    const later = new Date('2027-03-01T00:00:00.000Z')
    expect(isMoveStartPast(target, moveWindow(moved, TZ)!, later)).toBe(true)
    expect(isMoveStartPast(target, moveWindow(booked, TZ)!, later)).toBe(false)
  })

  it('passes a free open day', () => {
    const result = check(planner())
    expect(result).toEqual({ closed: false, bayUnavailable: false, bayHeld: false, bayOrderNumber: null, outsideHours: null, mechanicAway: false, mechanicOrderNumber: null })
    expect(hasMoveWarning(result)).toBe(false)
  })

  it('reports a closed day and an occupied bay, ignoring the order itself', () => {
    expect(check(planner(), { ...moved, date: '2027-02-06' }).closed).toBe(true)
    const own = plannerBooking('1', '07:00', '09:00', { orderId: '1', bayId: 'bay-1' })
    const other = plannerBooking('2', '07:00', '09:00', {
      bayId: 'bay-1',
      scheduledStartAt: '2027-02-02T08:00:00.000Z',
      scheduledEndAt: '2027-02-02T09:00:00.000Z',
    })
    expect(check(planner({ bookings: [own, other] })).bayOrderNumber).toBe(other.orderNumber)
  })

  it('reports a bay held by an online request, only for the chosen bay and time', () => {
    const hold = (bayId: string, start: string, end: string) =>
      planner({ onlineRequests: [{ requestId: 'r', bayId, customerName: 'Max', start, end }] })
    expect(check(hold('bay-1', '2027-02-02T08:00:00.000Z', '2027-02-02T09:00:00.000Z')).bayHeld).toBe(true)
    expect(check(hold('bay-2', '2027-02-02T08:00:00.000Z', '2027-02-02T09:00:00.000Z')).bayHeld).toBe(false)
    expect(check(hold('bay-1', '2027-02-02T08:30:00.000Z', '2027-02-02T09:00:00.000Z')).bayHeld).toBe(false)
  })

  it('reports a deactivated or missing bay as unavailable', () => {
    expect(check(planner({ bays: [] })).bayUnavailable).toBe(true)
    const retired = [{ id: 'bay-1', name: 'Bay 1', isActive: false }] as PlannerGridResponse['bays']
    expect(check(planner({ bays: retired })).bayUnavailable).toBe(true)
  })

  it('warns for a window outside opening hours and an absent mechanic on any of its days', () => {
    expect(check(planner(), { ...moved, time: '17:00' }).outsideHours).toBe('08:00–16:00')
    const away = planner({ employeesAway: [{ employeeId: 'm-1', name: 'Florian', startOn: '2027-02-03', endOn: '2027-02-03', leaveId: 'l' }] })
    const result = check(away, { ...moved, durationMinutes: 26 * 60 })
    expect(result.mechanicAway).toBe(true)
    expect(hasMoveWarning(result)).toBe(true)
  })
})
