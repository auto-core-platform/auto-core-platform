import { describe, expect, it } from 'vitest'
import { computeBoardLoad, mechanicLoadOrders } from './workshop-board-load'

describe('computeBoardLoad', () => {
  it('sums planned hours and compares them with the target', () => {
    const load = computeBoardLoad([{ plannedLaborHoursOnDay: 3 }, { plannedLaborHoursOnDay: 2.5 }], 7.7)
    expect(load).toMatchObject({ plannedHours: 5.5, targetHours: 7.7, isOverloaded: false, overloadHours: 0 })
    expect(load.fillPercent).toBeCloseTo(71.4, 1)
  })

  it('flags overload with the excess hours and caps the bar at 100', () => {
    const load = computeBoardLoad([{ plannedLaborHoursOnDay: 9 }], 7.7)
    expect(load).toMatchObject({ isOverloaded: true, overloadHours: 1.3, fillPercent: 100 })
  })

  it('treats planned work on a day off as overload', () => {
    expect(computeBoardLoad([{ plannedLaborHoursOnDay: 1 }], 0)).toMatchObject({ isOverloaded: true, fillPercent: 100 })
  })

  it('shows an empty column as 0 hours without overload', () => {
    expect(computeBoardLoad([], 7.7)).toMatchObject({ plannedHours: 0, isOverloaded: false, fillPercent: 0 })
  })

  it('has no overload without a known target', () => {
    expect(computeBoardLoad([{ plannedLaborHoursOnDay: 4 }], null)).toMatchObject({ targetHours: null, isOverloaded: false })
  })
})

describe('mechanicLoadOrders (AUT-3748)', () => {
  const orders = [
    {
      mechanicId: 'lukas',
      plannedLaborHoursOnDay: 7,
      mechanicHoursOnDay: [
        { mechanicId: null, hours: 3 },
        { mechanicId: 'florian', hours: 4 },
      ],
    },
    // Without the split (older API) the whole order counts for its mechanic.
    { mechanicId: 'lukas', plannedLaborHoursOnDay: 1 },
  ]
  const hoursOf = (mechanicId: string) => computeBoardLoad(mechanicLoadOrders(orders, mechanicId), 7.7).plannedHours

  it('counts a task for its own mechanic and the rest for the order mechanic', () => {
    expect(hoursOf('lukas')).toBe(4)
    expect(hoursOf('florian')).toBe(4)
  })

  it('counts nothing for a mechanic without hours', () => {
    expect(hoursOf('anna')).toBe(0)
  })
})
