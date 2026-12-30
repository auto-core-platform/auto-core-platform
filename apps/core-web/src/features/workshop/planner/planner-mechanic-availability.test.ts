import { describe, expect, it } from 'vitest'
import { buildPlannerMechanicOptions } from './planner-mechanic-availability'

const mechanics = [
  { id: 'm-away', name: 'Florian' },
  { id: 'm-busy', name: 'Lukas' },
]
// Vienna is UTC+1 in January; noon there is 11:00Z.
const base = {
  mechanics,
  mechanicDays: [
    { mechanicId: 'm-away', date: '2027-01-11', freeMinutes: 0, orderCount: 0 },
    { mechanicId: 'm-busy', date: '2027-01-11', freeMinutes: 330, orderCount: 2 },
    { mechanicId: 'm-busy', date: '2027-01-12', freeMinutes: 60, orderCount: 1 },
  ],
  employeesAway: [],
  timezone: 'Europe/Vienna',
  date: '2027-01-11',
  slot: { startAt: '2027-01-11T13:00:00Z', endAt: '2027-01-11T15:00:00Z' },
}
const leave = (dayPart: 'FULL' | 'MORNING') => [
  { employeeId: 'm-away', name: 'Florian', startOn: '2027-01-11', endOn: '2027-01-11', leaveId: 'l1', dayPart },
]

describe('buildPlannerMechanicOptions', () => {
  it("shows the server's free minutes and order count of the day", () => {
    const options = buildPlannerMechanicOptions(base)

    expect(options[1]).toMatchObject({ away: false, orderCount: 2, remainingMinutes: 330 })
  })

  it.each([
    ['FULL', true],
    ['MORNING', false],
  ] as const)('marks a %s leave as away for an afternoon slot: %s', (dayPart, away) => {
    const options = buildPlannerMechanicOptions({ ...base, employeesAway: leave(dayPart) })

    expect(options[0].away).toBe(away)
  })

  it('reads the first loaded day for a booking that began before the range', () => {
    const options = buildPlannerMechanicOptions({ ...base, date: '2027-01-10' })

    expect(options[1]).toMatchObject({ remainingMinutes: 330, orderCount: 2 })
  })

  it('has no remaining time without a server figure for the mechanic or day', () => {
    expect(buildPlannerMechanicOptions({ ...base, mechanicDays: [] })[1]).toMatchObject({
      remainingMinutes: null,
      orderCount: 0,
    })
    expect(buildPlannerMechanicOptions({ ...base, date: '2027-01-20' })[1].remainingMinutes).toBeNull()
  })
})
