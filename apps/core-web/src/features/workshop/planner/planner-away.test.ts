import { describe, expect, it } from 'vitest'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { buildAwayDays, findAffectedOrderDays, findAffectedOrderIds, type PlannerEmployeeAway } from './planner-away'

const away: PlannerEmployeeAway[] = [
  { employeeId: 'emp-1', name: 'Florian Brandl', startOn: '2026-08-21', endOn: '2026-08-22', leaveId: 'l1', dayPart: 'FULL' },
]

describe('planner-away', () => {
  it('lists distinct away names only for dates inside the absence', () => {
    expect(buildAwayDays(['2026-08-20', '2026-08-21', '2026-08-23'], [...away, { ...away[0], leaveId: 'l2' }]))
      .toEqual([{ date: '2026-08-21', names: ['Florian Brandl'], entries: [{ name: 'Florian Brandl', dayPart: 'FULL' }] }])
  })

  it('returns no days for an empty absence list', () => {
    expect(buildAwayDays(['2026-08-21'], [])).toEqual([])
  })

  it('flags only orders of the away mechanic that touch an away day', () => {
    const hit = { ...plannerBooking('0001', '08:00', '09:00'), mechanicId: 'emp-1' }
    const other = { ...plannerBooking('0002', '08:00', '09:00'), mechanicId: 'emp-2' }
    const unassigned = plannerBooking('0003', '08:00', '09:00')
    expect([...findAffectedOrderIds([hit, other, unassigned], ['2026-08-21'], away, 'Europe/Vienna')]).toEqual(['0001'])
    expect(findAffectedOrderIds([hit], ['2026-08-24'], away, 'Europe/Vienna').size).toBe(0)
  })

  it('does not flag an afternoon order when the mechanic is only on morning leave (AUT-3083)', () => {
    const morningLeave: PlannerEmployeeAway[] = [
      { employeeId: 'emp-1', name: 'Lukas Hofer', startOn: '2026-12-21', endOn: '2026-12-21', leaveId: 'l1', dayPart: 'MORNING' },
    ]
    const afternoonOrder = {
      ...plannerBooking('0062', '14:00', '16:00'),
      mechanicId: 'emp-1',
      scheduledStartAt: '2026-12-21T13:00:00Z',
      scheduledEndAt: '2026-12-21T15:00:00Z',
    }
    const morningOrder = {
      ...plannerBooking('0063', '09:00', '11:00'),
      mechanicId: 'emp-1',
      scheduledStartAt: '2026-12-21T08:00:00Z',
      scheduledEndAt: '2026-12-21T10:00:00Z',
    }
    expect([...findAffectedOrderIds([afternoonOrder, morningOrder], ['2026-12-21'], morningLeave, 'Europe/Vienna')]).toEqual(['0063'])
    expect(buildAwayDays(['2026-12-21'], morningLeave)).toEqual([
      { date: '2026-12-21', names: ['Lukas Hofer'], entries: [{ name: 'Lukas Hofer', dayPart: 'MORNING' }] },
    ])
  })

  it('marks a multi-day order only on the days the mechanic is away (AUT-2411)', () => {
    const order = {
      ...plannerBooking('0001', '08:00', '09:00'),
      mechanicId: 'emp-1',
      scheduledStartAt: '2026-08-21T09:00:00Z',
      scheduledEndAt: '2026-08-23T09:00:00Z',
    }
    const days = ['2026-08-21', '2026-08-22', '2026-08-23']
    expect([...findAffectedOrderDays([order], days, away, 'Europe/Vienna')].sort()).toEqual(['0001__2026-08-21', '0001__2026-08-22'])
  })
})
