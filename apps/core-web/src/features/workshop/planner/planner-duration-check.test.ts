import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { planDurationChange, type DurationCheckData } from './planner-duration-check'

// Friday 2026-08-21, Vienna = UTC+2: open 07:30–17:00 local is 05:30Z–15:00Z.
const data: DurationCheckData = {
  bookings: [],
  employeesAway: [],
  openings: [{ weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' }],
  holidays: [],
}
const now = new Date('2026-08-21T05:00:00.000Z')
const booking = plannerBooking('0010', '06:00', '08:00', { mechanicId: 'm1', mechanicName: 'Lukas' })
const following = plannerBooking('0011', '08:15', '09:00', { mechanicId: 'm1', bayId: 'bay-1' })
const plan = (end: string, extra: Partial<DurationCheckData> = {}) =>
  planDurationChange(booking, `2026-08-21T${end}:00.000Z`, { ...data, ...extra }, 'Europe/Vienna', now)

describe('planDurationChange (AUT-4140)', () => {
  it('saves a window inside the hours without questions', () => {
    expect(plan('08:30')).toEqual({
      kind: 'move',
      request: { orderId: '0010', bayId: 'bay-2', startIso: booking.scheduledStartAt, durationMs: 150 * 60_000 },
    })
  })

  it('asks when the mechanic has the next order in the added time', () => {
    const outcome = plan('08:30', { bookings: [booking, following] })
    expect(outcome).toMatchObject({
      kind: 'conflict',
      conflict: { overlapOrderNumber: 'WO-2026-0011', durationChange: true, date: '2026-08-21' },
    })
  })

  it('asks when the mechanic is absent in the added time', () => {
    const away = { employeeId: 'm1', name: 'Lukas', startOn: '2026-08-21', endOn: '2026-08-21', dayPart: 'FULL' }
    expect(plan('08:30', { employeesAway: [away as never] })).toMatchObject({ kind: 'conflict' })
  })

  it('asks past closing time and keeps the mechanic question for afterwards', () => {
    const late = plannerBooking('0012', '15:00', '16:00', { mechanicId: 'm1' })
    expect(plan('15:30', { bookings: [booking, late] })).toMatchObject({
      kind: 'outsideHours',
      pending: { hours: { closeTime: '17:00' }, conflict: { overlapOrderNumber: 'WO-2026-0012' } },
    })
  })

  it('never asks for a shorter window, even with an existing overlap', () => {
    expect(plan('07:30', { bookings: [booking, { ...following, scheduledStartAt: '2026-08-21T07:00:00.000Z' }] }))
      .toMatchObject({ kind: 'move' })
  })
})
