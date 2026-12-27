import { describe, expect, it } from 'vitest'

import type { LeaveRequest } from '@/api/hr'
import { creditByDefault, vacationUnderSickDays } from './sick-interruption-plan'

const row = (over: Partial<LeaveRequest>) =>
  ({ employeeId: 'e1', startOn: '2026-12-28', endOn: '2026-12-31', status: 'BOOKED', leaveType: 'VACATION', ...over }) as LeaveRequest

describe('sick interruption plan', () => {
  it('credits by default only from the fourth calendar day', () => {
    expect(creditByDefault('2026-12-28', '2026-12-30')).toBe(false)
    expect(creditByDefault('2026-12-28', '2026-12-31')).toBe(true)
  })

  it('returns the sick days that fall into booked vacation', () => {
    expect(vacationUnderSickDays([row({})], 'e1', '2026-12-30', '2027-01-03')).toEqual({ startOn: '2026-12-30', endOn: '2026-12-31' })
  })

  it('offers nothing for another absence, an open request or a colleague', () => {
    const range = ['e1', '2026-12-29', '2026-12-30'] as const
    expect(vacationUnderSickDays([row({}), row({ leaveType: 'SPECIAL' })], ...range)).toBeNull()
    expect(vacationUnderSickDays([row({ status: 'REQUESTED' })], ...range)).toBeNull()
    expect(vacationUnderSickDays([row({ employeeId: 'e2' })], ...range)).toBeNull()
  })
})
