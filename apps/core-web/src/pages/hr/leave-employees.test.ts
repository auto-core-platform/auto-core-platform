import { describe, expect, it } from 'vitest'

import { toLeaveEmployees } from './leave-employees'

const listed = { id: 'e2', name: 'Berta', role: 'MECHANIC' as const, leaveBalanceYear: 2026 }

describe('toLeaveEmployees', () => {
  it('AUT-3057: carries no leave figures for a colleague whose leave is hidden', () => {
    const [row] = toLeaveEmployees([{ ...listed, averageWorkdayMinutes: null, remainingLeaveMinutes: null }], undefined)

    expect(row).toMatchObject({ name: 'Berta', remainingLeave: undefined, averageWorkdayMinutes: 0 })
  })

  it('keeps the remaining leave when the list carries it', () => {
    const [row] = toLeaveEmployees([{ ...listed, averageWorkdayMinutes: 480, remainingLeaveMinutes: 960 }], undefined)

    expect(row).toMatchObject({ remainingLeave: { minutes: 960, year: 2026 }, averageWorkdayMinutes: 480 })
  })
})
