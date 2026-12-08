import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useHrLeaveRegistryActions } from './hr-actions'

registerGermanUiForTests()

const TODAY = '2026-08-24'
const t = ((key: string) => key) as never
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

function booking(overrides: Partial<{ status: string; employeeId: string; startOn: string }>) {
  return { id: 'leave-1', status: 'BOOKED', employeeId: 'me', startOn: '2026-09-01', ...overrides }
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
  it.each([
    ['manager, foreign booking', booking({ employeeId: 'other' }), true, true],
    ['manager, past booking', booking({ employeeId: 'other', startOn: '2026-08-01' }), true, true],
    ['own future booking', booking({}), false, true],
    ['own past booking', booking({ startOn: '2026-08-01' }), false, false],
    ['foreign booking without manager right', booking({ employeeId: 'other' }), false, false],
    ['already cancelled booking', booking({ status: 'CANCELLED' }), true, false],
  ])('%s', (_name, selected, isManager, canCancel) => {
    expect(sheetCancelFor(selected, isManager).sheetCancel?.record).toEqual({
      id: 'leave-1',
      canCancel,
      canEdit: selected.status === 'BOOKED',
    })
  })
})

describe('sheet edit for the open booking', () => {
  it('is the registry edit action, enabled for a booked leave only', () => {
    expect(sheetCancelFor(booking({}), true).sheetCancel?.edit?.action.id).toBe('hrLeave.edit')
    expect(sheetCancelFor(booking({}), true).sheetCancel?.edit?.record.canEdit).toBe(true)
    expect(sheetCancelFor(booking({ status: 'CANCELLED' }), true).sheetCancel?.edit?.record.canEdit).toBe(false)
  })
})
