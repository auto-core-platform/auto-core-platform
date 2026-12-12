import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import HrEmployeesPage from '@/pages/hr/HrEmployeesPage'
import { registerGermanUiForTests } from '@/test/german-ui'
import deHr from '../../../../../locales/de/hr.json'
import { EntityActionConfirmHost } from './action-confirm-host'
import { executeEntityAction, filterEntityActions } from './entity-action'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import {
  createHrEmployeeActions,
  createHrEmployeeDeactivateAction,
  createHrLeaveCancelAction,
  createHrLeavePageActions,
} from './hr-actions'
import baseline from './registry-parity.baseline.json'

registerGermanUiForTests()

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: 'ADMIN' }, isLoading: false }),
}))

vi.mock('@/components/hr/EmployeeTable', () => ({
  EmployeeTable: ({ createOpen }: { createOpen: boolean }) => (
    <div data-testid="employee-table" data-create-open={String(createOpen)} />
  ),
}))

const hrT = ((key: string) => key) as TFunction<'hr'>

describe('HR registry actions (AUT-708)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('has no grandfathered buttons on HrEmployeesPage or HrLeavePage', () => {
    expect(
      baseline.filter((entry) => /^pages\/hr\/Hr(Employees|Leave)Page\.tsx/.test(entry)),
    ).toEqual([])
  })

  it.each([
    { role: 'OWNER', expected: ['hrEmployee.create', 'hrLeave.book', 'hrLeave.previousMonth', 'hrLeave.nextMonth', 'hrLeave.currentMonth', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: 'ADMIN', expected: ['hrEmployee.create', 'hrLeave.book', 'hrLeave.previousMonth', 'hrLeave.nextMonth', 'hrLeave.currentMonth', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: 'SALES', expected: ['hrEmployee.create', 'hrLeave.book', 'hrLeave.previousMonth', 'hrLeave.nextMonth', 'hrLeave.currentMonth', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: 'TECH', expected: ['hrLeave.book', 'hrLeave.previousYear', 'hrLeave.nextYear'] },
    { role: null, expected: [] },
  ] as { role: FixtureRole | null; expected: string[] }[])('gates HR actions by role ($role)', ({ role, expected }) => {
    const actions = [
      createHrEmployeeActions(hrT).create,
      ...Object.values(createHrLeavePageActions(hrT)),
    ]
    expect(filterEntityActions(actions, accessForRole(role), {}).map((action) => action.id)).toEqual(expected)
  })

  it('opens the create employee dialog via ?action=hrEmployee.create from Cmd+K', () => {
    const navigate = vi.fn()
    executeEntityAction(createHrEmployeeActions(hrT).create, {}, { navigate })
    expect(navigate).toHaveBeenCalledWith('/hr/employees?action=hrEmployee.create', {
      replace: false,
    })

    render(
      <MemoryRouter initialEntries={['/hr/employees?action=hrEmployee.create']}>
        <Routes>
          <Route path="/hr/employees" element={<HrEmployeesPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('employee-table')).toHaveAttribute('data-create-open', 'true')
  })

  it('navigates to ?action=hrLeave.book when booking leave from Cmd+K', () => {
    const navigate = vi.fn()
    executeEntityAction(createHrLeavePageActions(hrT).book, {}, { navigate })
    expect(navigate).toHaveBeenCalledWith('/hr/leave?action=hrLeave.book', {
      replace: false,
    })
  })

  it('shows the registry confirm dialog before cancelling leave', () => {
    const onCancel = vi.fn()
    const cancelAction = createHrLeaveCancelAction(((key: string) => {
      if (key === 'leave.cancel') return deHr.leave.cancel
      if (key === 'leave.cancelConfirmTitle') return deHr.leave.cancelConfirmTitle
      if (key === 'leave.cancelConfirmDescription') return deHr.leave.cancelConfirmDescription
      return key
    }) as TFunction<'hr'>)

    render(<EntityActionConfirmHost />)

    act(() => {
      executeEntityAction(cancelAction, { id: 'leave-1', canCancel: true, canEdit: true }, { onCancel, onEdit: vi.fn() })
    })

    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent(deHr.leave.cancelConfirmTitle)
    expect(screen.getByRole('alertdialog')).toHaveTextContent(deHr.leave.cancelConfirmDescription)

    fireEvent.click(screen.getByRole('button', { name: deHr.leave.cancel }))
    expect(onCancel).toHaveBeenCalledWith('leave-1')
  })
})

describe('HR employee deactivate action (AUT-2263)', () => {
  it('offers Deaktivieren to active employees for roles that may update employees', () => {
    const action = createHrEmployeeDeactivateAction(hrT)
    const onDeactivate = vi.fn()
    expect(action.label).toBe('employees.deactivate')
    expect(action.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(action.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(action.isAllowed(accessForRole(null))).toBe(false)
    expect(action.isEnabled({ id: 'e1', isActive: true })).toBe(true)
    expect(action.isEnabled({ id: 'e1', isActive: false })).toBe(false)
    action.run({ id: 'e1', isActive: true }, { onDeactivate })
    expect(onDeactivate).toHaveBeenCalledWith('e1')
  })

  it('is listed in the Cmd+K context of the focused employee row', () => {
    const items = mapRegistryActionsToPalette(
      [createHrEmployeeDeactivateAction(hrT)],
      accessForRole('ADMIN'),
      { id: 'e1', isActive: true },
      { onDeactivate: vi.fn() },
      () => 'desc',
    )
    expect(items.map((item) => item.id)).toEqual(['hrEmployee.deactivate'])
  })
})
