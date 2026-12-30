import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useHrLeaveRegistryActions } from './hr-actions'

registerGermanUiForTests()

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
const employeesMock = vi.hoisted(() =>
  vi.fn(() => ({ data: { data: [{ id: 'me', name: 'Anna Beispiel', role: 'MECHANIC', averageWorkdayMinutes: 480 }] } })),
)
vi.mock('@/api/employees', () => ({ useEmployees: employeesMock }))
vi.mock('@/api/hr', () => ({ useHrMe: () => ({ data: undefined }) }))

const TODAY = '2026-08-24'
const t = ((key: string) => key) as never
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

function booking(overrides: Partial<{ status: string; employeeId: string; startOn: string; leaveType: 'SICK' }>) {
  return {
    id: 'leave-1',
    status: 'BOOKED',
    employeeId: 'me',
    startOn: '2026-09-01',
    endOn: '2026-09-02',
    minutesCharged: 960,
    leaveType: undefined as 'SICK' | undefined,
    ...overrides,
  }
}

function sheetCancelFor(selected: ReturnType<typeof booking>, isManager: boolean) {
  const { result } = renderHook(
    () =>
      useHrLeaveRegistryActions({
        t,
        isMissingEmployee: false,
        showsTeamLeave: true,
        openCreateSheet: vi.fn(),
        shiftMonthBy: vi.fn(),
        goToCurrentMonth: vi.fn(),
        editMonthParams: vi.fn(),
        shiftYearBy: vi.fn(),
        access: accessForRole(isManager ? 'ADMIN' : 'SALES'),
        bookings: [],
        selectedBooking: selected,
        isManager,
        employeeId: 'me',
        today: TODAY,
        cancelLeave: vi.fn(),
        onCancelled: vi.fn(),
      }),
    { wrapper },
  )
  return result.current
}

describe('sheet cancel and edit for the open booking', () => {
  it('AUT-3026: names booking owners from every employee page', () => {
    sheetCancelFor(booking({}), true)
    expect(employeesMock).toHaveBeenCalledWith(expect.objectContaining({ fetchAll: true }))
  })

  it.each([
    ['manager, foreign booking', booking({ employeeId: 'other' }), true, true],
    ['manager, past booking', booking({ employeeId: 'other', startOn: '2026-08-01' }), true, true],
    ['own future booking', booking({}), false, true],
    ['AUT-4223: own future sick leave', booking({ leaveType: 'SICK' }), false, false],
    ['AUT-4223: own sick leave as manager', booking({ leaveType: 'SICK' }), true, true],
    ['own past booking', booking({ startOn: '2026-08-01' }), false, false],
    ['foreign booking without manager right', booking({ employeeId: 'other' }), false, false],
    ['already cancelled booking', booking({ status: 'CANCELLED' }), true, false],
  ])('%s', (_name, selected, isManager, canCancel) => {
    expect(sheetCancelFor(selected, isManager).sheetCancel?.record).toEqual({
      id: 'leave-1',
      summary: {
        employeeName: selected.employeeId === 'me' ? 'Anna Beispiel' : 'leave.bookingSheet.employeeFallback',
        startOn: selected.startOn,
        endOn: '2026-09-02',
        minutesCharged: 960,
        avgMinutesPerWorkday: selected.employeeId === 'me' ? 480 : 0,
        leaveType: selected.leaveType,
      },
      canCancel,
      canEdit: selected.status === 'BOOKED',
    })
    expect(sheetCancelFor(selected, isManager).sheetCancel?.edit?.action.id).toBe('hrLeave.edit')
  })
})
