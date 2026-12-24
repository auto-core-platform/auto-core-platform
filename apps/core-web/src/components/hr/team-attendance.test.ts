import { describe, expect, it } from 'vitest'

import type { AttendanceDayTotals, AttendanceEvent, LeaveRequest } from '@/api/hr'
import { formatMinutes } from './format-minutes'
import { absencesOn, buildTeamAttendanceRows } from './team-attendance'

const base = { source: 'SELF', createdAt: '2026-08-23T00:00:00Z', voided: false, needsReview: false } as const

function ev(id: string, employeeId: string, type: AttendanceEvent['type'], at: string, extra: Partial<AttendanceEvent> = {}) {
  return { ...base, id, employeeId, type, occurredAt: at, ...extra } as AttendanceEvent
}

const dayTotal = (employeeId: string, day: string, workMinutes: number, pauseMinutes = 0): AttendanceDayTotals => ({
  employeeId, day, workMinutes, pauseMinutes, doctorMinutes: 0, nightMinutes: 0, breakMissing: false, incomplete: false, shifts: [],
})

const people = [{ id: 'b', name: 'Bea' }, { id: 'a', name: 'Anna' }]

describe('buildTeamAttendanceRows', () => {
  it('sums work and break minutes, derives status and sorts by name', () => {
    const events = [
      ev('1', 'a', 'CLOCK_IN', '2026-08-23T06:00:00Z'),
      ev('2', 'a', 'PAUSE', '2026-08-23T10:00:00Z'),
      ev('3', 'a', 'CLOCK_IN', '2026-08-23T10:30:00Z'),
      ev('4', 'a', 'CLOCK_OUT', '2026-08-23T14:30:00Z'),
    ]
    const rows = buildTeamAttendanceRows(people, events, [], '2026-08-23', [dayTotal('a', '2026-08-23', 480, 30)])

    expect(rows.map((row) => row.name)).toEqual(['Anna', 'Bea'])
    expect(rows[0]).toMatchObject({
      status: 'CLOCKED_OUT', workedMinutes: 480, pauseMinutes: 30,
      firstIn: '2026-08-23T06:00:00Z', lastOut: '2026-08-23T14:30:00Z',
    })
    expect(rows[1]).toMatchObject({ status: 'NOT_PUNCHED', workedMinutes: 0, firstIn: null })
  })

  it('takes minutes from the server totals and ignores voided events for the status', () => {
    const events = [
      ev('1', 'a', 'CLOCK_IN', '2026-08-23T06:00:00Z'),
      ev('2', 'a', 'CLOCK_OUT', '2026-08-23T07:00:00Z', { voided: true }),
    ]

    expect(buildTeamAttendanceRows(people, events, [], '2026-08-23', [dayTotal('a', '2026-08-23', 120)])[0]).toMatchObject({
      status: 'CLOCKED_IN', workedMinutes: 120,
    })
    expect(buildTeamAttendanceRows(people, events, [], '2026-08-23', [])[0].workedMinutes).toBe(0)
  })

  it('shows the same minutes per day for a night shift over midnight as the month view (AUT-2997)', () => {
    const night = [
      ev('1', 'a', 'CLOCK_IN', '2026-12-08T21:00:00Z'),
      ev('2', 'a', 'CLOCK_OUT', '2026-12-09T05:00:00Z'),
    ]
    const totals = [dayTotal('a', '2026-12-08', 120), dayTotal('a', '2026-12-09', 360)]

    expect(buildTeamAttendanceRows(people, night.slice(0, 1), [], '2026-12-08', totals)[0].workedMinutes).toBe(120)
    expect(buildTeamAttendanceRows(people, night.slice(1), [], '2026-12-09', totals)[0].workedMinutes).toBe(360)
  })

  it('flags auto-closed shifts and leave', () => {
    const events = [ev('1', 'a', 'CLOCK_OUT', '2026-08-23T21:59:00Z', { needsReview: true, source: 'AUTO_SHIFT_CLOSE' })]
    const leave = [{ employeeId: 'b', status: 'BOOKED', startOn: '2026-08-23', endOn: '2026-08-23' }] as LeaveRequest[]
    const rows = buildTeamAttendanceRows(people, events, leave, '2026-08-23', [])

    expect(rows[0].review).toMatchObject({ reason: 'AUTO' })
    expect(rows[1]).toMatchObject({ status: 'ON_LEAVE', absences: leave })
  })
})

describe('review reason (AUT-3011)', () => {
  it('calls a self-ended long shift long, not auto-closed', () => {
    const events = [
      ev('1', 'a', 'CLOCK_IN', '2026-08-23T04:00:00Z', { needsReview: true }),
      ev('2', 'a', 'CLOCK_OUT', '2026-08-23T19:00:00Z', { needsReview: true }),
    ]

    expect(buildTeamAttendanceRows(people, events, [], '2026-08-23', [])[0].review).toMatchObject({ reason: 'LONG', minutes: 900 })
  })
})

describe('Gehen', () => {
  it('is empty after a later clock-in', () => {
    const events = [
      ev('1', 'a', 'CLOCK_IN', '2026-08-23T06:00:00Z'),
      ev('2', 'a', 'CLOCK_OUT', '2026-08-23T10:00:00Z'),
      ev('3', 'a', 'CLOCK_IN', '2026-08-23T11:00:00Z'),
    ]

    expect(buildTeamAttendanceRows(people, events, [], '2026-08-23', [])[0]).toMatchObject({ status: 'CLOCKED_IN', lastOut: null })
  })
})

describe('leave status', () => {
  it.each([
    ['BOOKED', 'ON_LEAVE'],
    ['CANCELLED', 'NOT_PUNCHED'],
  ] as const)('shows %s leave as %s', (leaveStatus, expected) => {
    const leave = [{ employeeId: 'b', status: leaveStatus, startOn: '2026-08-20', endOn: '2026-08-25' }] as LeaveRequest[]

    expect(buildTeamAttendanceRows(people, [], leave, '2026-08-23', [])[1].status).toBe(expected)
  })
})

describe('helpers', () => {
  it('checks the leave range inclusively and formats minutes', () => {
    const leave = [{ employeeId: 'a', status: 'BOOKED', startOn: '2026-08-20', endOn: '2026-08-22' }] as LeaveRequest[]
    expect(absencesOn(leave, 'a', '2026-08-22')).toHaveLength(1)
    expect(absencesOn(leave, 'a', '2026-08-23')).toEqual([])
    expect(formatMinutes(485)).toBe('8:05')
  })
})
